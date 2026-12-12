"""Unclear marks: 'ask' keeps them for review; 'wrong' decides them as no
answer without asking, and switching back reopens them."""

import base64
import json

import cv2

from uniomr.paths import DataDirs
from uniomr.rpc.server import Dispatcher
from uniomr.services.app import Services
from uniomr.testing.synth import make_scan, random_spec


def call(svc, method, **params):
    r = Dispatcher(svc).handle({"id": 1, "method": method, "params": params})
    assert "error" not in r, r["error"]
    return r["result"]


def test_unclear_policy_roundtrip(tmp_path):
    svc = Services(DataDirs(tmp_path))
    tpl = call(svc, "templates.create", name="Q10", question_count=10, options=4)
    exam = call(svc, "exams.create", name="E", template_id=tpl["id"], marks_per_question=1)
    call(svc, "exams.grade", id=exam["id"], include_review=False)  # grade as sheets are read (old flow)
    call(svc, "exams.set_key", id=exam["id"], answers={str(i + 1): "A" for i in range(10)})
    design = json.loads(svc.db.scalar("SELECT design_json FROM sheet_layouts WHERE layout_id = ?", (exam["layout_id"],)))
    from uniomr.pdf.renderer import render_pdf
    _, lay = render_pdf(design, {})
    call(svc, "students.save", student={"student_number": "20230001", "full_name": "Test Student"})
    spec = random_spec(lay, seed=1, blank_rate=0.0, student_id="20230001")
    spec.answers = {q: "A" for q in range(1, 11)}
    img, _ = make_scan(design, spec, dpi=200, serial=1)
    ok, buf = cv2.imencode(".png", img)
    pid = call(svc, "scan.import", exam_id=exam["id"], files=[{"name": "s.png", "data_base64": base64.b64encode(buf.tobytes()).decode()}])["added"][0]
    call(svc, "scan.process", paper_id=pid)
    # Make question 3 unclear, as the reader would for a light / X mark.
    svc.db.execute("UPDATE recognized_answers SET flag = 'ambiguous', detected = '', final_answer = NULL WHERE paper_id = ? AND question_no = 3", (pid,))
    svc.db.execute("UPDATE scanned_papers SET status = 'needs_review' WHERE id = ?", (pid,))

    p = call(svc, "omr.params_get")["params"]
    assert p["unclear_policy"] == "ask"  # default: unclear marks go to review, never decided silently
    call(svc, "omr.params_set", params={**p, "unclear_policy": "wrong"})
    assert call(svc, "scan.apply_unclear", exam_id=exam["id"])["papers_changed"] == 1
    row = call(svc, "scan.grid", exam_id=exam["id"])["rows"][0]
    assert row["status"] == "processed", row["flags"]
    assert row["cells"][2] == {"v": "", "k": "blank", "u": 1, "c": "A"}
    assert row["score"] == 9  # question 3 counts as no answer

    call(svc, "omr.params_set", params={**p, "unclear_policy": "ask"})
    call(svc, "scan.apply_unclear", exam_id=exam["id"])
    row = call(svc, "scan.grid", exam_id=exam["id"])["rows"][0]
    assert row["status"] == "needs_review" and row["cells"][2]["k"] == "unclear"

    # A manual choice is kept whatever the policy.
    call(svc, "scan.set_cells", paper_id=pid, answers={"3": "A"})
    call(svc, "omr.params_set", params={**p, "unclear_policy": "wrong"})
    call(svc, "scan.apply_unclear", exam_id=exam["id"])
    assert call(svc, "scan.grid", exam_id=exam["id"])["rows"][0]["cells"][2]["v"] == "A"


def test_bad_policy_rejected(tmp_path):
    svc = Services(DataDirs(tmp_path))
    p = call(svc, "omr.params_get")["params"]
    r = Dispatcher(svc).handle({"id": 1, "method": "omr.params_set", "params": {"params": {**p, "unclear_policy": "maybe"}}})
    assert "error" in r


def test_background_job_grades_everything(tmp_path):
    """scan.job_start grades all pending papers in the background; progress
    is readable meanwhile and the counts add up."""
    import time

    svc = Services(DataDirs(tmp_path))
    tpl = call(svc, "templates.create", name="Q10", question_count=10, options=4)
    exam = call(svc, "exams.create", name="E", template_id=tpl["id"], marks_per_question=1)
    call(svc, "exams.set_key", id=exam["id"], answers={str(i + 1): "A" for i in range(10)})
    design = json.loads(svc.db.scalar("SELECT design_json FROM sheet_layouts WHERE layout_id = ?", (exam["layout_id"],)))
    from uniomr.pdf.renderer import render_pdf
    _, lay = render_pdf(design, {})
    files = []
    for k in range(5):
        spec = random_spec(lay, seed=k, blank_rate=0.0)
        img, _ = make_scan(design, spec, dpi=200, serial=k + 1, seed=k)
        files.append({"name": f"s{k}.png", "data_base64": base64.b64encode(cv2.imencode(".png", img)[1].tobytes()).decode()})
    call(svc, "scan.import", exam_id=exam["id"], files=files)
    st = call(svc, "scan.job_start", exam_id=exam["id"])
    assert st["total"] == 5
    for _ in range(600):
        st = call(svc, "scan.job_status")
        if not st["running"]:
            break
        time.sleep(0.05)
    assert not st["running"] and st["done"] == 5 and st["ok"] + st["review"] + st["failed"] == 5 and st["failed"] == 0
    assert all(p["status"] != "pending" for p in call(svc, "scan.list", exam_id=exam["id"]))
    from uniomr.services import parallel
    parallel.shutdown()


def test_db_reads_are_thread_safe(tmp_path):
    """RPC threads and the grading thread share one connection: a read must
    never get another thread's rows (regression: 'no sheet layout')."""
    import threading

    svc = Services(DataDirs(tmp_path))
    tpl = call(svc, "templates.create", name="T", question_count=5, options=4)
    bad = []

    def reader():
        for _ in range(400):
            r = svc.db.one("SELECT id, name FROM templates WHERE id = ?", (tpl["id"],))
            if not r or r["name"] != "T":
                bad.append(r)

    def writer():
        for i in range(400):
            svc.db.log("info", "t", f"m{i}")
            svc.db.all("SELECT * FROM event_log ORDER BY id DESC LIMIT 20")

    ts = [threading.Thread(target=reader) for _ in range(4)] + [threading.Thread(target=writer) for _ in range(2)]
    for t in ts:
        t.start()
    for t in ts:
        t.join()
    assert not bad


def test_exam_student_list_is_temporary_and_rematches(tmp_path):
    """Upload the list after grading: sheets get their names. Remove it: the
    students go, the graded sheets keep their results."""
    import io

    from openpyxl import Workbook

    svc = Services(DataDirs(tmp_path))
    tpl = call(svc, "templates.create", name="Q10", question_count=10, options=4)
    exam = call(svc, "exams.create", name="E", template_id=tpl["id"], marks_per_question=1)
    call(svc, "exams.set_key", id=exam["id"], answers={str(i + 1): "A" for i in range(10)})
    design = json.loads(svc.db.scalar("SELECT design_json FROM sheet_layouts WHERE layout_id = ?", (exam["layout_id"],)))
    from uniomr.pdf.renderer import render_pdf
    _, lay = render_pdf(design, {})
    spec = random_spec(lay, seed=1, blank_rate=0.0, student_id="20230007")
    img, _ = make_scan(design, spec, dpi=200, serial=1)
    pid = call(svc, "scan.import", exam_id=exam["id"], files=[{"name": "s.png", "data_base64": base64.b64encode(cv2.imencode(".png", img)[1].tobytes()).decode()}])["added"][0]
    call(svc, "scan.process", paper_id=pid)
    row = call(svc, "scan.grid", exam_id=exam["id"])["rows"][0]
    assert row["id_problem"] == "student_unknown" and row["full_name"] is None

    wb = Workbook(); ws = wb.active
    ws.append(["الرقم الجامعي", "الاسم"]); ws.append(["20230007", "زينب علي"]); ws.append(["20230008", "حسن كريم"])
    buf = io.BytesIO(); wb.save(buf)
    call(svc, "students.import", filename="s.xlsx", data_base64=base64.b64encode(buf.getvalue()).decode(), mode="commit",
         update_existing=True, enrol_exam_id=exam["id"])
    assert call(svc, "scan.rematch", exam_id=exam["id"])["matched"] == 1
    row = call(svc, "scan.grid", exam_id=exam["id"])["rows"][0]
    assert row["full_name"] == "زينب علي" and row["id_problem"] is None and row["status"] == "processed"

    out = call(svc, "exams.clear_students", id=exam["id"])
    assert out["enrolled"] == 0 and out["deleted"] == 1  # the student with no sheet is gone
    assert call(svc, "scan.grid", exam_id=exam["id"])["rows"][0]["full_name"] == "زينب علي"


def test_background_import_then_grade(tmp_path):
    """scan.job_import copies and counts the files in the background, then
    grades them; a large multi-page PDF is handled from disk."""
    import time

    from PIL import Image

    svc = Services(DataDirs(tmp_path / "d"))
    tpl = call(svc, "templates.create", name="Q10", question_count=10, options=4)
    exam = call(svc, "exams.create", name="E", template_id=tpl["id"], marks_per_question=1)
    call(svc, "exams.set_key", id=exam["id"], answers={str(i + 1): "A" for i in range(10)})
    design = json.loads(svc.db.scalar("SELECT design_json FROM sheet_layouts WHERE layout_id = ?", (exam["layout_id"],)))
    from uniomr.pdf.renderer import render_pdf
    _, lay = render_pdf(design, {})
    pages = [Image.fromarray(make_scan(design, random_spec(lay, seed=k, blank_rate=0.0), dpi=150, serial=k + 1, seed=k)[0]) for k in range(3)]
    pdf = tmp_path / "scans.pdf"
    pages[0].save(pdf, save_all=True, append_images=pages[1:], resolution=150)
    st = call(svc, "scan.job_import", exam_id=exam["id"], files=[{"path": str(pdf)}])
    assert st["phase"] == "import"
    for _ in range(600):
        st = call(svc, "scan.job_status")
        if not st["running"]:
            break
        time.sleep(0.05)
    assert st["imported"]["added"] == 3 and st["done"] == 3 and st["failed"] == 0, st
    again = call(svc, "scan.import", exam_id=exam["id"], files=[{"path": str(pdf)}])
    assert len(again["duplicates"]) == 3 and not again["added"]
    from uniomr.services import parallel
    parallel.shutdown()


def test_scores_only_after_grade_button(tmp_path):
    """Reading sheets gives answers but no scores; "Grade" computes them all.
    Sheets still needing review are included only when asked."""
    svc = Services(DataDirs(tmp_path))
    tpl = call(svc, "templates.create", name="Q10", question_count=10, options=4)
    exam = call(svc, "exams.create", name="E", template_id=tpl["id"], marks_per_question=1)
    call(svc, "exams.set_key", id=exam["id"], answers={str(i + 1): "A" for i in range(10)})
    call(svc, "students.save", student={"student_number": "20230001", "full_name": "Known"})
    design = json.loads(svc.db.scalar("SELECT design_json FROM sheet_layouts WHERE layout_id = ?", (exam["layout_id"],)))
    from uniomr.pdf.renderer import render_pdf
    _, lay = render_pdf(design, {})
    files = []
    for k, sid in enumerate(["20230001", "20239999"]):  # the second student is unknown -> review
        spec = random_spec(lay, seed=k, blank_rate=0.0, student_id=sid)
        files.append({"name": f"s{k}.png", "data_base64": base64.b64encode(cv2.imencode(".png", make_scan(design, spec, dpi=200, serial=k + 1, seed=k)[0])[1].tobytes()).decode()})
    ids = call(svc, "scan.import", exam_id=exam["id"], files=files)["added"]
    for p in ids:
        call(svc, "scan.process", paper_id=p)
    assert call(svc, "results.list", exam_id=exam["id"]) == []
    assert all(r["score"] is None for r in call(svc, "scan.grid", exam_id=exam["id"])["rows"])
    g = call(svc, "exams.grade", id=exam["id"], include_review=False)
    assert g["graded"] == 1 and g["review_left"] == 1
    g = call(svc, "exams.grade", id=exam["id"], include_review=True)
    assert g["graded"] == 2
    assert call(svc, "exams.get", id=exam["id"])["graded_at"]


def test_arabic_paths_everywhere(tmp_path):
    """Data folder and scan files under Arabic names (a Windows user folder
    named in Arabic): import, page count, reading and images all work."""
    import time

    from PIL import Image

    from uniomr.omr.reader import imread_gray

    root = tmp_path / "المستخدم علي"
    svc = Services(DataDirs(root / "بيانات"))
    tpl = call(svc, "templates.create", name="Q10", question_count=10, options=4)
    exam = call(svc, "exams.create", name="E", template_id=tpl["id"], marks_per_question=1)
    call(svc, "exams.set_key", id=exam["id"], answers={str(i + 1): "A" for i in range(10)})
    design = json.loads(svc.db.scalar("SELECT design_json FROM sheet_layouts WHERE layout_id = ?", (exam["layout_id"],)))
    from uniomr.pdf.renderer import render_pdf
    _, lay = render_pdf(design, {})
    pages = [Image.fromarray(make_scan(design, random_spec(lay, seed=k, blank_rate=0.0), dpi=150, serial=k + 1, seed=k)[0]) for k in range(2)]
    folder = root / "أوراق الطلاب"
    folder.mkdir(parents=True)
    pdf = folder / "مسح المرحلة الأولى.pdf"
    pages[0].save(pdf, save_all=True, append_images=pages[1:], resolution=150)
    png = folder / "ورقة.png"
    pages[0].save(png)
    assert imread_gray(png) is not None and imread_gray(folder / "غير موجود.png") is None
    call(svc, "scan.job_import", exam_id=exam["id"], files=[{"path": str(pdf)}])
    for _ in range(600):
        st = call(svc, "scan.job_status")
        if not st["running"]:
            break
        time.sleep(0.05)
    assert st["imported"]["added"] == 2 and st["done"] == 2 and st["failed"] == 0 and st["bytes_done"] == st["bytes_total"] > 0, st
    from uniomr.services import parallel
    parallel.shutdown()
