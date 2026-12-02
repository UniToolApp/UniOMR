"""Exam versions (forms A/B), question corrections (full marks for everyone,
cancelled questions, several accepted answers), bonus marks, stamps and the
v2 -> v3 database upgrade."""

import json

import pytest

from uniomr.db import database
from uniomr.paths import DataDirs
from uniomr.services.app import Services
from uniomr.testing.synth import MarkSpec, make_scan

from test_workflow import call, err, png_b64

KEY_A = "ABCDABCDAB"
KEY_B = "DCBADCBADC"


@pytest.fixture(scope="module")
def env(tmp_path_factory):
    svc = Services(DataDirs(tmp_path_factory.mktemp("ver")))
    tpl = call(svc, "templates.create", name="Two forms", question_count=10, options=4)
    d = tpl["design"]
    for el in ("version", "stamp_committee", "stamp_department"):
        d = call(svc, "designer.toggle", design=d, element=el, on=True)["design"]
    tpl = call(svc, "templates.update", id=tpl["id"], design=d)
    assert tpl["error_count"] == 0
    for n, name in (("1001", "Ali"), ("1002", "Mona"), ("1003", "Zaid")):
        call(svc, "students.save", student={"student_number": n, "full_name": name})
    exam = call(svc, "exams.create", name="Final", template_id=tpl["id"], marks_per_question=1)
    call(svc, "exams.grade", id=exam["id"], include_review=False)  # grade as sheets are read (old flow)
    assert exam["versions"] == 2 and exam["version_letters"] == ["A", "B"]
    call(svc, "exams.set_key", id=exam["id"], answers={str(i + 1): KEY_A[i] for i in range(10)})
    call(svc, "exams.set_key", id=exam["id"], version="B", answers={str(i + 1): KEY_B[i] for i in range(10)})
    design = json.loads(svc.db.scalar("SELECT design_json FROM sheet_layouts WHERE id = ?", (svc._exam_row(exam["id"])["layout_ref"],)))
    return svc, exam, design


def scan(svc, exam, design, answers, sid, version, seed):
    ids = {"student_id": sid.rjust(8, "0")}
    img, _ = make_scan(design, MarkSpec(answers=answers, ids=ids, version=version), dpi=150, seed=seed, rotate_deg=0.8)
    pid = call(svc, "scan.import", exam_id=exam["id"], files=[{"name": f"p{seed}.png", "data_base64": png_b64(img)}])["added"][0]
    return call(svc, "scan.process", paper_id=pid)["paper"]


def test_layout_has_version_field_and_stamps(env):
    svc, exam, design = env
    layout = svc._exam_layout(svc._exam_row(exam["id"]))
    assert [o["value"] for o in layout["version_field"]["options"]] == ["A", "B"]
    kinds = sorted(b["kind"] for b in design["blocks"] if b["type"] == "stamp")
    assert kinds == ["committee", "department"]


def test_each_paper_is_graded_with_its_version_key(env):
    svc, exam, design = env
    a = scan(svc, exam, design, {i + 1: KEY_A[i] for i in range(10)}, "1001", "A", 1)
    b = scan(svc, exam, design, {i + 1: KEY_B[i] for i in range(10)}, "1002", "B", 2)
    assert a["exam_version"] == "A" and b["exam_version"] == "B"
    res = {r["full_name"]: r for r in call(svc, "results.list", exam_id=exam["id"])}
    assert res["Ali"]["correct"] == 10 and res["Mona"]["correct"] == 10
    assert res["Mona"]["exam_version"] == "B"


def test_missing_version_needs_review_then_manual_choice(env):
    svc, exam, design = env
    p = scan(svc, exam, design, {i + 1: KEY_B[i] for i in range(10)}, "1003", "", 3)
    assert p["status"] == "needs_review" and "version_missing" in p["flags"] and p["exam_version"] is None
    assert not any(r["paper_id"] == p["id"] for r in call(svc, "results.list", exam_id=exam["id"]))
    assert err(svc, "scan.review", paper_id=p["id"], approve=True)["code"] == "no_version"
    row = call(svc, "scan.set_cells", paper_id=p["id"], version="B")
    assert row["exam_version"] == "B" and "version_missing" not in row["flags"]
    call(svc, "scan.review", paper_id=p["id"], approve=True)
    r = next(r for r in call(svc, "results.list", exam_id=exam["id"]) if r["paper_id"] == p["id"])
    assert r["correct"] == 10
    grid = call(svc, "scan.grid", exam_id=exam["id"])
    assert grid["versions"] == ["A", "B"] and grid["keys"]["B"]["1"] == "D"


def test_question_corrections_and_bonus(env):
    svc, exam, design = env
    # Q1 faulty in version A: full marks for everyone. Q2 cancelled. Q3 accepts C or D.
    k = call(svc, "exams.set_key", id=exam["id"], version="A", answers={"1": {"policy": "everyone"}, "2": {"policy": "dropped"}, "3": "CD"})
    assert [q["policy"] for q in k["questions"][:3]] == ["everyone", "dropped", "normal"] and k["questions"][2]["correct"] == "CD"
    svc2 = scan(svc, exam, design, {1: "B", 2: "C", 3: "D", **{i: KEY_A[i - 1] for i in range(4, 11)}}, "1001", "A", 4)
    assert svc2["flags"] == ["duplicate_student"]  # Ali's second sheet
    call(svc, "scan.review", paper_id=svc2["id"], approve=True)
    r = next(r for r in call(svc, "results.list", exam_id=exam["id"]) if r["paper_id"] == svc2["id"])
    assert r["max_score"] == 9 and r["score"] == 9 and r["correct"] == 9  # Q1 everyone, Q2 out, Q3 D accepted
    stats = {q["question"]: q for q in call(svc, "results.questions", exam_id=exam["id"], version="A")}
    assert stats[2]["policy"] == "dropped" and stats[2]["p"] is None
    # Bonus: +2 for everyone, never above the maximum.
    call(svc, "exams.update", id=exam["id"], bonus_marks=2)
    res = {r["paper_id"]: r for r in call(svc, "results.list", exam_id=exam["id"])}
    assert res[svc2["id"]]["score"] == 9  # already full marks
    detail = call(svc, "results.student", paper_id=svc2["id"])
    assert detail["version"] == "A" and detail["answers"][1]["outcome"] == "dropped"
    ex = call(svc, "exams.get", id=exam["id"])
    assert ex["corrections"] == 2 and ex["keyed_by_version"] == {"A": 10, "B": 10}
    # Excel: version column, one key row per version, item analysis per version.
    from openpyxl import load_workbook
    import base64
    import io
    x = call(svc, "reports.excel", exam_id=exam["id"], lang="en", return_data=True, layout="classic")
    wb = load_workbook(io.BytesIO(base64.b64decode(x["data_base64"])))
    assert "Item Analysis - A" in wb.sheetnames and "Item Analysis - B" in wb.sheetnames
    resp = wb["Student Responses"]
    assert resp.cell(5, 1).value == "Answer Key — A" and resp.cell(6, 1).value == "Answer Key — B"
    assert resp.cell(5, 7).value == "★" and resp.cell(5, 8).value == "✕"


def test_upgrade_from_v2_keeps_answer_keys(tmp_path, monkeypatch):
    db_file = tmp_path / "old.sqlite3"
    old = [m for m in database._migrations() if m[0] <= 2]
    monkeypatch.setattr(database, "_migrations", lambda: old)
    db = database.Database(db_file)
    db.execute("INSERT INTO exams(id, name, question_count, created_at, updated_at) VALUES (1, 'x', 3, 'now', 'now')")
    db.execute("INSERT INTO answer_keys(exam_id, question_no, correct_options, marks) VALUES (1, 1, 'B', NULL), (1, 2, 'AC', 2)")
    db.close() if hasattr(db, "close") else db._conn.close()
    monkeypatch.undo()
    db = database.Database(db_file)
    assert db.schema_version >= 3
    rows = db.all("SELECT version, question_no, correct_options, marks, policy FROM answer_keys ORDER BY question_no")
    assert rows == [{"version": "A", "question_no": 1, "correct_options": "B", "marks": None, "policy": "normal"},
                    {"version": "A", "question_no": 2, "correct_options": "AC", "marks": 2.0, "policy": "normal"}]
    assert db.scalar("SELECT versions FROM exams WHERE id = 1") == 1


def test_backup_before_upgrade_and_daily_backup(tmp_path, monkeypatch):
    dirs = DataDirs(tmp_path / "d").ensure()
    old = [m for m in database._migrations() if m[0] <= 2]
    monkeypatch.setattr(database, "_migrations", lambda: old)
    db = database.Database(dirs.db_file)
    db.execute("INSERT INTO students(student_number, full_name, created_at, updated_at) VALUES ('1', 'A', 'now', 'now')")
    db._conn.close()
    monkeypatch.undo()
    svc = Services(dirs)
    names = [p.name for p in dirs.backups.iterdir()]
    assert any(n.startswith("uniomr-before-upgrade-v2-") for n in names)
    assert svc.backup_auto()["created"]
    assert svc.backup_auto()["created"] is None  # once a day
    Services(dirs)  # already upgraded: no second upgrade backup
    assert sum(p.name.startswith("uniomr-before-upgrade") for p in dirs.backups.iterdir()) == 1


def test_printed_version_is_read_without_student_marking(env):
    from uniomr.omr.reader import read_sheet
    from uniomr.pdf.renderer import render_pdf
    from uniomr.testing.synth import apply_marks, rasterise

    svc, exam, design = env
    assert call(svc, "exams.get", id=exam["id"])["sheet_versions"] == ["A", "B"]
    pdf, layout = render_pdf(design, {}, None, copies=3, version="alternate")
    read = []
    for page in range(3):
        img = apply_marks(rasterise(pdf, 150, page), layout, MarkSpec(answers={1: "A"}), 150, 0)
        read.append(read_sheet(img, layout)["version"]["value"])
    assert read == ["A", "B", "A"]
    # Through the exam: a printed-B sheet is graded with the B key, no review needed.
    pdf, layout = render_pdf(design, {}, None, copies=1, version="B")
    img = apply_marks(rasterise(pdf, 150, 0), layout, MarkSpec(answers={i + 1: KEY_B[i] for i in range(10)}, ids={"student_id": "00001003"}), 150, 1)
    pid = call(svc, "scan.import", exam_id=exam["id"], files=[{"name": "printedB.png", "data_base64": png_b64(img)}])["added"][0]
    p = call(svc, "scan.process", paper_id=pid)["paper"]
    assert p["exam_version"] == "B" and "version_missing" not in p["flags"]
    x = call(svc, "exams.export_sheets", id=exam["id"], copies=2, numbered=False, version="alternate")
    assert x["pages"] == 2
    assert err(svc, "exams.export_sheets", id=exam["id"], copies=1, version="D")["code"] == "render"
