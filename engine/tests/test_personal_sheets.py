"""Personal sheets: students from Excel -> one sheet each with the name and
the number pre-shaded -> scanned sheets match their students by themselves."""

import base64
import io

import cv2
import numpy as np
from openpyxl import Workbook

from uniomr.paths import DataDirs
from uniomr.pdf.raster import render_page
from uniomr.rpc.server import Dispatcher
from uniomr.services.app import Services


def call(svc, method, **params):
    r = Dispatcher(svc).handle({"id": 1, "method": method, "params": params})
    assert "error" not in r, r["error"]
    return r["result"]


def err(svc, method, **params):
    r = Dispatcher(svc).handle({"id": 1, "method": method, "params": params})
    assert "error" in r, r
    return r["error"]


def test_personal_sheets_from_excel_match_their_students(tmp_path):
    svc = Services(DataDirs(tmp_path))
    tpl = call(svc, "templates.create", name="Quiz", question_count=10, options=4)
    exam = call(svc, "exams.create", name="Quiz 1", template_id=tpl["id"])
    assert err(svc, "exams.export_sheets", id=exam["id"], personal=True)["code"] == "no_students"

    wb = Workbook()
    ws = wb.active
    ws.append(["الرقم الجامعي", "الاسم", "القسم"])
    students = [("20230011", "زهراء حسين"), ("20230012", "Ali Kareem"), ("531", "مصطفى")]
    for n, name in students:
        ws.append([n, name, "Computer"])
    buf = io.BytesIO()
    wb.save(buf)
    call(svc, "students.import", filename="s.xlsx", data_base64=base64.b64encode(buf.getvalue()).decode(), mode="commit", enrol_exam_id=exam["id"])
    assert call(svc, "exams.get", id=exam["id"])["enrolled"] == 3

    out = call(svc, "exams.export_sheets", id=exam["id"], personal=True, numbered=False, return_data=True)
    assert out["pages"] == 3
    pdf = base64.b64decode(out["pdf_base64"])
    files = []
    for i in range(3):
        img = cv2.cvtColor(np.array(render_page(pdf, i, 200).convert("RGB")), cv2.COLOR_RGB2BGR)
        ok, png = cv2.imencode(".png", img)
        files.append({"name": f"p{i}.png", "data_base64": base64.b64encode(png.tobytes()).decode()})
    imp = call(svc, "scan.import", exam_id=exam["id"], files=files)
    got = set()
    for pid in imp["added"]:
        paper = call(svc, "scan.process", paper_id=pid)["paper"]
        detail = call(svc, "scan.paper", paper_id=pid, include_image=False)
        got.add(detail.get("student_number") or paper.get("student_number"))
    assert got == {n for n, _ in students}
