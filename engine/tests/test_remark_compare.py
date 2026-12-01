"""Comparison with a Remark Office OMR export (CSV / Excel)."""

import base64
import io

import numpy as np
import pytest

from uniomr.paths import DataDirs
from uniomr.services.app import Services

from test_similarity import load_class
from test_workflow import call, err


@pytest.fixture(scope="module")
def setup(tmp_path_factory):
    svc = Services(DataDirs(tmp_path_factory.mktemp("rm")))
    rng = np.random.default_rng(1)
    A = rng.integers(0, 5, (30, 50)).astype(np.int8)  # 0 = blank
    key = rng.integers(1, 5, 50)
    exam = load_class(svc, A, key, "rm")
    return svc, exam, A


def remark_rows(svc, exam, A, change=()):
    results = {r["student_number"]: r for r in call(svc, "results.list", exam_id=exam["id"])}
    rows = [["Student ID", "Student Name"] + [f"Q{i + 1}" for i in range(50)] + ["Total Score"]]
    for i, row in enumerate(A):
        sid = f"rm-{i:03d}"
        ans = ["ABCD"[v - 1] if v else "" for v in row]
        score = results[sid]["score"]
        for (si, q, new) in change:
            if si == i:
                ans[q - 1] = new
        rows.append([sid, f"Student {i}"] + ans + [score + (1 if i == 5 else 0)])
    return rows


def test_csv_comparison(setup):
    svc, exam, A = setup
    rows = remark_rows(svc, exam, A, change=[(2, 7, "D" if A[2][6] != 4 else "A"), (9, 1, "AB"), (9, 2, "*")])
    csv_text = "\n".join(",".join(str(c) for c in r) for r in rows)
    r = call(svc, "compare.remark", exam_id=exam["id"], file={"name": "remark.csv", "data_base64": base64.b64encode(csv_text.encode()).decode()})
    assert r["matched"] == 30 and r["answers_compared"] == 1500
    assert r["answers_compared"] - r["answers_agree"] == 3
    assert r["answer_agreement"] == round(100 * 1497 / 1500, 2)
    assert r["students_identical"] == 28
    assert r["score_identical"] == 29 and r["mean_abs_score_diff"] > 0
    worst = r["students"][0]
    assert worst["student_number"] == "rm-009" and {d["question"] for d in worst["differences"]} == {1, 2}


def test_xlsx_and_column_override(setup):
    from openpyxl import Workbook

    svc, exam, A = setup
    rows = remark_rows(svc, exam, A)
    rows[0][0] = "Code"  # unrecognised ID header -> must be chosen by the user
    wb = Workbook()
    for r in [["Remark Office OMR export"], []] + rows:
        wb.active.append(r)
    buf = io.BytesIO()
    wb.save(buf)
    f = {"name": "remark.xlsx", "data_base64": base64.b64encode(buf.getvalue()).decode()}
    e = err(svc, "compare.remark", exam_id=exam["id"], file=f)
    assert e["code"] == "no_id" and e["data"]["detected"]["header_row"] == 2
    r = call(svc, "compare.remark", exam_id=exam["id"], file=f, id_col=0)
    assert r["matched"] == 30 and r["answer_agreement"] == 100.0
