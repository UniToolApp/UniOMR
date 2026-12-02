"""End-to-end workflow: students -> exam -> key -> print -> scan -> review -> grade -> reports."""

import base64
import io
import json

import cv2
import numpy as np
import pytest
from openpyxl import Workbook

from uniomr.paths import DataDirs
from uniomr.rpc.server import Dispatcher
from uniomr.services.grading import score_answer
from uniomr.services.app import Services
from uniomr.testing.synth import MarkSpec, make_scan


def call(svc, method, **params):
    r = Dispatcher(svc).handle({"id": 1, "method": method, "params": params})
    assert "error" not in r, r["error"]
    return r["result"]


def err(svc, method, **params):
    r = Dispatcher(svc).handle({"id": 1, "method": method, "params": params})
    assert "error" in r, r
    return r["error"]


def png_b64(img):
    ok, buf = cv2.imencode(".png", img)
    return base64.b64encode(buf.tobytes()).decode()


STUDENTS = [("20230001", "أحمد علي", "Computer"), ("20230002", "Sara Hassan", "Computer"),
            ("20230003", "زينب كريم", "Civil"), ("20230004", "Omar Khalid", "Civil")]


@pytest.fixture(scope="module")
def env(tmp_path_factory):
    svc = Services(DataDirs(tmp_path_factory.mktemp("wf")))
    call(svc, "profile.save", profile={"university_name": "جامعة الاختبار", "college_name": "كلية الهندسة"})
    # This workflow exercises manual review of unclear marks ("ask me").
    call(svc, "omr.params_set", params={**call(svc, "omr.params_get")["params"], "unclear_policy": "ask"})
    tpl = call(svc, "templates.create", name="Quiz 20", question_count=20, options=4)

    wb = Workbook()
    ws = wb.active
    ws.append(["الرقم الجامعي", "الاسم", "القسم", "المرحلة"])
    for n, name, dept in STUDENTS:
        ws.append([int(n), name, dept, "3"])
    ws.append([20230001, "Duplicate row", "X", "1"])
    ws.append(["abc", "Bad id", "", ""])
    buf = io.BytesIO()
    wb.save(buf)
    data = base64.b64encode(buf.getvalue()).decode()
    preview = call(svc, "students.import", filename="s.xlsx", data_base64=data)
    assert preview["new"] == 4 and preview["invalid"] == 2 and "committed" not in preview
    assert call(svc, "students.facets")["total"] == 0
    done = call(svc, "students.import", filename="s.xlsx", data_base64=data, mode="commit")
    assert done["committed"] and call(svc, "students.facets")["total"] == 4

    exam = call(svc, "exams.create", name="Midterm", template_id=tpl["id"], marks_per_question=1, negative_marking=0.25,
                exam_date="2026-12-01")
    call(svc, "exams.grade", id=exam["id"], include_review=False)  # grade as sheets are read (old flow)
    assert exam["question_count"] == 20 and exam["layout_id"] == tpl["layout_id"]
    key = "ABCDABCDABCDABCDABCD"
    call(svc, "exams.set_key", id=exam["id"], answers={str(i + 1): key[i] for i in range(20)})
    added = call(svc, "exams.enrol", id=exam["id"], all_students=True)
    assert added["enrolled"] == 4
    sheets = call(svc, "exams.export_sheets", id=exam["id"], copies=5, numbered=True)
    assert sheets["layout_id"] == exam["layout_id"] and sheets["serial_start"] == 1
    design = json.loads(svc.db.scalar("SELECT design_json FROM sheet_layouts WHERE layout_id = ?", (exam["layout_id"],)))
    return {"svc": svc, "exam": exam, "key": key, "design": design}


def test_grading_rules():
    exam = {"negative_marking": 0.5, "unanswered_policy": "zero", "multi_mark_policy": "wrong"}
    assert score_answer("B", "B", 2, exam) == ("correct", 2)
    assert score_answer("B", "AB", 2, exam) == ("correct", 2)
    assert score_answer("C", "B", 2, exam) == ("incorrect", -0.5)
    assert score_answer("", "B", 2, exam) == ("blank", 0.0)
    assert score_answer("AB", "B", 2, exam) == ("multiple", -0.5)
    assert score_answer("", "B", 2, {**exam, "unanswered_policy": "negative"}) == ("blank", -0.5)
    assert score_answer("AB", "B", 2, {**exam, "multi_mark_policy": "zero"}) == ("multiple", 0.0)


def test_key_validation(env):
    e = err(env["svc"], "exams.set_key", id=env["exam"]["id"], answers={"1": "E"})  # 4-option sheet
    assert e["code"] == "validation"


def test_full_scan_workflow(env):
    svc, exam, key, design = env["svc"], env["exam"], env["key"], env["design"]
    # Student 1: all correct; student 2: 10 correct, 5 wrong, 5 blank; student 3: one ambiguous (half-filled);
    # student 4: an unknown ID; and a second copy of student 1 (duplicate student).
    s1 = MarkSpec(answers={i + 1: key[i] for i in range(20)}, ids={"student_id": "20230001"})
    wrong = {"A": "B", "B": "C", "C": "D", "D": "A"}
    s2 = MarkSpec(answers={**{i + 1: key[i] for i in range(10)}, **{i + 1: wrong[key[i]] for i in range(10, 15)}},
                  ids={"student_id": "20230002"})
    s3 = MarkSpec(answers={i + 1: key[i] for i in range(1, 20)}, faint={1: "A"}, ids={"student_id": "20230003"})
    s4 = MarkSpec(answers={1: "A"}, ids={"student_id": "99999999"})
    imgs = [make_scan(design, s, dpi=200, serial=i + 1, seed=i, rotate_deg=(-1.5 + i))[0] for i, s in enumerate([s1, s2, s3, s4])]
    dup = make_scan(design, s1, dpi=200, serial=5, seed=9)[0]

    files = [{"name": f"p{i}.png", "data_base64": png_b64(im)} for i, im in enumerate(imgs + [dup])]
    files.append({"name": "p0-again.png", "data_base64": files[0]["data_base64"]})  # identical image
    files.append({"name": "notes.txt", "data_base64": base64.b64encode(b"x").decode()})
    imp = call(svc, "scan.import", exam_id=exam["id"], files=files)
    assert len(imp["added"]) == 5 and len(imp["duplicates"]) == 1 and len(imp["errors"]) == 1
    papers = [call(svc, "scan.process", paper_id=p) for p in imp["added"]]
    st = {p["paper"]["id"]: p["paper"] for p in papers}
    p1, p2, p3, p4, p5 = imp["added"]

    assert st[p1]["status"] == "processed" and st[p1]["sheet_serial"] == 1
    assert st[p2]["status"] == "processed"
    assert st[p3]["status"] == "needs_review"
    assert st[p4]["status"] == "needs_review" and "student_unknown" in st[p4]["flags"]
    assert st[p5]["status"] == "needs_review" and "duplicate_student" in st[p5]["flags"]

    res = {r["paper_id"]: r for r in call(svc, "results.list", exam_id=exam["id"])}
    assert res[p1]["score"] == 20 and res[p1]["grade"].startswith("امتياز") and res[p1]["rank"] == 1
    assert (res[p2]["correct"], res[p2]["incorrect"], res[p2]["unanswered"]) == (10, 5, 5)
    assert res[p2]["score"] == pytest.approx(10 - 5 * 0.25)
    assert p3 not in res  # not graded until reviewed

    # Review paper 3: resolve the ambiguous question and approve.
    detail = call(svc, "scan.paper", paper_id=p3)
    assert detail["image"] and detail["aligned"] and len(detail["bubbles"]) == 20
    assert err(svc, "scan.review", paper_id=p3, answers={})["code"] == "unresolved"
    call(svc, "scan.review", paper_id=p3, answers={"1": "A"})
    res = {r["paper_id"]: r for r in call(svc, "results.list", exam_id=exam["id"])}
    assert res[p3]["score"] == 20

    # Paper 4: operator assigns the right student.
    call(svc, "scan.review", paper_id=p4, student_number="20230004")
    assert call(svc, "scan.paper", paper_id=p4, include_image=False)["paper"]["student_id"] is not None

    # Answer key change regrades everything.
    call(svc, "exams.set_key", id=exam["id"], answers={"1": "B"})
    res = {r["paper_id"]: r for r in call(svc, "results.list", exam_id=exam["id"])}
    assert res[p1]["score"] == pytest.approx(19 - 0.25)

    summary = call(svc, "results.summary", exam_id=exam["id"])
    assert summary["graded"] == 4 and summary["highest"] >= summary["lowest"]
    qs = call(svc, "results.questions", exam_id=exam["id"])
    assert len(qs) == 20 and qs[0]["key"] == "B" and qs[0]["p"] is not None
    assert sum(o["count"] for o in qs[0]["options"]) <= qs[0]["responses"]

    # Retry a failed paper path: wrong layout sheet fails cleanly.
    blank = np.full((2339, 1654), 255, np.uint8)
    bad = call(svc, "scan.import", exam_id=exam["id"], files=[{"name": "blank.png", "data_base64": png_b64(blank)}])
    r = call(svc, "scan.process", paper_id=bad["added"][0])
    assert r["paper"]["status"] == "failed" and "markers_missing" in r["paper"]["flags"]

    # Debug overlay & calibration.
    dbg = call(svc, "scan.debug_overlay", paper_id=p1)
    assert dbg["image"] and dbg["rotation"] == 0
    cal = call(svc, "omr.calibrate", exam_id=exam["id"])
    assert cal["separation"] > 0.2 and cal["suggestion"]

    # Reports.
    x = call(svc, "reports.excel", exam_id=exam["id"], lang="ar", return_data=True, layout="classic")
    from openpyxl import load_workbook

    wb = load_workbook(io.BytesIO(base64.b64decode(x["data_base64"])))
    assert [w.title for w in wb.worksheets] == ["درجات الطلاب", "إجابات الطلاب", "تحليل الأسئلة", "إحصاءات الاختبار", "توزيع التقديرات", "حسب القسم والشعبة", "تحليل تشابه الإجابات"]
    grades, resp = wb.worksheets[0], wb.worksheets[1]
    assert grades.max_row == 4 + 4 + 1  # title, info, blank, header, 4 students, class average
    assert resp.cell(5, 1).value == "مفتاح الإجابة" and resp.cell(5, 6).value
    en = load_workbook(io.BytesIO(base64.b64decode(call(svc, "reports.excel", exam_id=exam["id"], lang="en", return_data=True, layout="classic")["data_base64"])))
    stats = {en["Test Statistics"].cell(r, 1).value: en["Test Statistics"].cell(r, 2).value for r in range(5, 24)}
    assert stats["Number of graded papers"] == 4 and stats["Kuder-Richardson 20 (reliability)"] is not None
    for kind in ("results", "students", "questions", "statistics"):
        for lang in ("ar", "en"):
            p = call(svc, "reports.pdf", exam_id=exam["id"], kind=kind, lang=lang)
            assert open(p["path"], "rb").read(5) == b"%PDF-"

    stats = call(svc, "dashboard.stats")
    assert stats["exams"] == 1 and stats["scanned_papers"] == 6 and stats["average_percentage"] is not None


def test_multipage_pdf_import(env, tmp_path):
    svc, exam, design = env["svc"], env["exam"], env["design"]
    from PIL import Image

    pages = [make_scan(design, MarkSpec(answers={1: "A"}, ids={"student_id": "20230002"}), dpi=150, serial=0, seed=k)[0] for k in range(2)]
    pdf = io.BytesIO()
    Image.fromarray(pages[0]).save(pdf, "PDF", save_all=True, append_images=[Image.fromarray(pages[1])], resolution=150)
    path = tmp_path / "batch.pdf"
    path.write_bytes(pdf.getvalue())
    imp = call(svc, "scan.import", exam_id=exam["id"], files=[{"path": str(path)}])
    assert len(imp["added"]) == 2
    out = [call(svc, "scan.process", paper_id=p)["paper"] for p in imp["added"]]
    assert all(p["status"] != "failed" for p in out)


def test_exam_duplicate_copies_key_and_enrolment(env):
    svc, exam = env["svc"], env["exam"]
    dup = call(svc, "exams.duplicate", id=exam["id"])
    assert dup["keyed_questions"] == 20 and dup["enrolled"] == 4 and dup["papers"] == 0


def test_omr_params_validation(env):
    svc = env["svc"]
    assert err(svc, "omr.params_set", params={"empty_threshold": 0.5, "filled_threshold": 0.4})["code"] == "validation"
    p = call(svc, "omr.params_set", params={"filled_threshold": 0.45})
    assert p["params"]["filled_threshold"] == 0.45
    call(svc, "omr.params_set", params=p["defaults"])


def test_parallel_processing_matches_sequential(env, monkeypatch):
    """Batch recognition in worker processes must give exactly the same
    answers as one-by-one processing."""
    monkeypatch.setenv("UNIOMR_WORKERS", "2")
    from uniomr.services import parallel

    parallel.shutdown()
    svc, exam, design = env["svc"], env["exam"], env["design"]
    layout = svc._exam_layout(svc._exam_row(exam["id"]))
    from uniomr.testing.synth import random_spec

    files = [{"name": f"par{i}.png", "data_base64": png_b64(make_scan(design, random_spec(layout, seed=100 + i), dpi=150, seed=i, serial=0)[0])}
             for i in range(5)]
    ids = call(svc, "scan.import", exam_id=exam["id"], files=files)["added"]
    seq = {p: [(a["question_no"], a["detected"], a["flag"]) for a in call(svc, "scan.process", paper_id=p)["answers"]] for p in ids}
    out = call(svc, "scan.process_many", paper_ids=ids)
    assert [p["id"] for p in out] == ids
    for p in ids:
        par = [(a["question_no"], a["detected"], a["flag"]) for a in call(svc, "scan.paper", paper_id=p, include_image=False)["answers"]]
        assert par == seq[p]
    parallel.shutdown()
