"""Answer-similarity (copying) analysis: a copied pair in a simulated class is
flagged; honest classes produce (almost) no flags."""

import numpy as np
import pytest

from uniomr.db.database import utcnow
from uniomr.paths import DataDirs
from uniomr.services.app import Services
from uniomr.services.similarity import pair_statistics

from test_workflow import call

Q = 50


def simulate(n=80, q=Q, seed=0, copy_frac=0.8):
    rng = np.random.default_rng(seed)
    key = rng.integers(1, 5, q)
    diff = rng.uniform(-1.5, 1.5, q)
    ability = rng.normal(0, 1, n)
    distr = rng.dirichlet([1.0, 1.0, 1.0], q)
    A = np.zeros((n, q), np.int8)
    for i in range(n):
        for j in range(q):
            if rng.random() < 0.03:
                continue
            if rng.random() < 1 / (1 + np.exp(-(ability[i] - diff[j]) * 1.7)):
                A[i, j] = key[j]
            else:
                wrongs = [k for k in range(1, 5) if k != key[j]]
                A[i, j] = wrongs[rng.choice(3, p=distr[j])]
    order = np.argsort(ability)
    src, cp = int(order[6]), int(order[45])
    if copy_frac:
        m = rng.random(q) < copy_frac
        A[cp, m] = A[src, m]
    return A, key, src, cp


def test_pair_statistics_counts():
    A = np.array([[1, 2, 3, 0], [1, 2, 4, 0], [2, 2, 3, 1]], np.int8)
    key = np.array([2, 1, 1, 1])
    st = pair_statistics(A, (A > 0) & (A != key))
    assert st["eeic"][0, 1] == 2  # Q1 'A' and Q2 'B' wrong and identical
    assert st["both_wrong"][0, 1] == 3
    assert st["differences"][0, 1] == 1  # only Q3 differs (blank Q4 matches)
    assert st["differences"][0, 2] == 2  # Q1 and Q4


@pytest.fixture(scope="module")
def svc(tmp_path_factory):
    return Services(DataDirs(tmp_path_factory.mktemp("sim")))


def load_class(svc, A, key, name):
    tpl = call(svc, "templates.create", name=name, question_count=Q, options=4)
    exam = call(svc, "exams.create", name=name, template_id=tpl["id"])
    call(svc, "exams.grade", id=exam["id"], include_review=False)  # grade as sheets are read (old flow)
    call(svc, "exams.set_key", id=exam["id"], answers={str(j + 1): "ABCD"[key[j] - 1] for j in range(Q)})
    for i, row in enumerate(A):
        sid = svc.db.execute("INSERT INTO students(student_number, full_name, created_at, updated_at) VALUES (?,?,?,?)",
                             (f"{name}-{i:03d}", f"Student {i}", utcnow(), utcnow())).lastrowid
        pid = svc.db.execute("INSERT INTO scanned_papers(exam_id, source_file, image_sha256, status, student_id, sheet_serial, created_at) "
                             "VALUES (?,?,?,?,?,?,?)", (exam["id"], "x", f"{name}{i}", "processed", sid, i + 1, utcnow())).lastrowid
        for j, v in enumerate(row):
            ans = "ABCD"[v - 1] if v else ""
            svc.db.execute("INSERT INTO recognized_answers(paper_id, question_no, detected, fill_ratios_json, confidence, flag) VALUES (?,?,?,?,?,?)",
                           (pid, j + 1, ans, "[]", 1.0, "ok" if ans else "blank"))
        svc.grade_paper(pid)
    return exam


def test_copied_pair_is_flagged_first(svc):
    A, key, src, cp = simulate(seed=4)
    exam = load_class(svc, A, key, "copy")
    r = call(svc, "results.similarity", exam_id=exam["id"])
    assert r["papers"] == 80 and r["pairs_compared"] == 80 * 79 // 2
    top = r["pairs"][0]
    assert {top["a"]["name"], top["b"]["name"]} == {f"Student {src}", f"Student {cp}"}
    assert top["level"] == "high" and top["identical_wrong"] >= 8 and top["harpp_hogan"] >= 1
    assert len(top["questions"]) == top["identical_wrong"] and top["a"]["serial"]
    assert r["flagged"] <= 3


def test_honest_class_has_few_flags(svc):
    flags = 0
    for seed in range(3):
        A, key, _, _ = simulate(seed=100 + seed, copy_frac=0)
        exam = load_class(svc, A, key, f"honest{seed}")
        flags += call(svc, "results.similarity", exam_id=exam["id"])["high"]
    assert flags <= 1


def test_reports_groups_similarity_and_export(svc):
    import base64
    import csv
    import io

    exam = next(e for e in call(svc, "exams.list") if e["name"] == "copy")
    g = call(svc, "results.groups", exam_id=exam["id"], by="department")
    assert g["groups"][0]["count"] == 80
    for kind in ("groups", "similarity"):
        for lang in ("ar", "en"):
            p = call(svc, "reports.pdf", exam_id=exam["id"], kind=kind, lang=lang)
            assert open(p["path"], "rb").read(5) == b"%PDF-"
    cols = call(svc, "reports.export_columns")
    assert "student_number" in [c["key"] for c in cols["columns"]]
    x = call(svc, "reports.export", exam_id=exam["id"], columns=["student_number", "score", "grade", "attendance"], fmt="csv",
             lang="en", return_data=True)
    text = base64.b64decode(x["data_base64"]).decode("utf-8-sig")
    rows = list(csv.reader(io.StringIO(text)))
    assert rows[0] == ["Student number", "Score", "Grade", "Attendance"] and len(rows) == 81
    x = call(svc, "reports.export", exam_id=exam["id"], fmt="xlsx", return_data=True)
    from openpyxl import load_workbook
    wb = load_workbook(io.BytesIO(base64.b64decode(x["data_base64"])))
    assert wb.active.cell(1, 1).value == "الرقم الجامعي" and wb.active.max_row == 81
    wb = load_workbook(io.BytesIO(base64.b64decode(call(svc, "reports.excel", exam_id=exam["id"], lang="en", return_data=True, layout="classic")["data_base64"])))
    sim = wb["Answer Similarity"]
    assert sim.cell(5, 1).value == "Strong"
