"""The Remark-layout results workbook: structure, statistics and a real exam."""

import base64
import io
import math
import random
import re
import zipfile

from openpyxl import load_workbook

from uniomr.paths import DataDirs
from uniomr.rpc.server import Dispatcher
from uniomr.services import remark_xlsx as RX
from uniomr.services.app import Services

SHEETS = ["Student Statistics Report", "Class Frequency Distribution Re", "Test Statistics Report", "Student Response Report",
          "Condensed Test Report", "Class Learning Objective Report", "Student Achievement Report", "Detailed Item Analysis Report",
          "Item Analysis Graph Report", "Condensed Item Analysis Report", "Test Item Statistics Report"]


def _report(n=40, nq=12, seed=3):
    rnd = random.Random(seed)
    qs = [RX.Question(f"Q{i + 1}", "ABCD"[rnd.randrange(4)], 0.5 if i % 3 else 1.0, list("ABCD")) for i in range(nq)]
    studs = []
    for s in range(n):
        ab = rnd.random()
        resp, corr, tot = [], [], 0.0
        for q in qs:
            x = rnd.random()
            a = "" if x < 0.03 else ("(A,B)" if x < 0.05 else (q.key if rnd.random() < ab else rnd.choice("ABCD")))
            ok = a == q.key
            resp.append(a), corr.append(ok)
            tot += q.points if ok else 0
        studs.append(RX.Student(f"طالب {s:03d}", resp, corr, tot))
    return RX.Report("الاسم الثلاثي للطالب", qs, studs, [("A", 90, 100), ("B", 80, 89.99), ("C", 70, 79.99), ("D", 60, 69.99), ("F", 0, 59.99)])


def test_structure_and_statistics():
    rep = _report()
    data = RX.build(rep)
    z = zipfile.ZipFile(io.BytesIO(data))
    assert len([n for n in z.namelist() if n.startswith("xl/charts/")]) == 1 + 2 * 12
    assert "x14:dataBar" in z.read("xl/worksheets/sheet1.xml").decode()
    wb = load_workbook(io.BytesIO(data))
    assert wb.sheetnames == SHEETS
    st = RX.Stats(rep)
    tot = [s.total for s in rep.students]
    m = sum(tot) / len(tot)
    sd = math.sqrt(sum((t - m) ** 2 for t in tot) / len(tot))
    ts = wb["Test Statistics Report"]
    assert abs(ts["B13"].value - m) < 1e-9 and abs(ts["B17"].value - sd) < 1e-9
    assert ts["A30"].value == "Kuder-Richardson Formula 20" and abs(ts["B30"].value - st.kr20) < 1e-12
    sr = wb["Student Response Report"]
    assert sr["A7"].value == "Answer Key" and sr["E6"].value == "Q1"
    names = [sr.cell(r, 1).value for r in range(8, 8 + len(rep.students))]
    assert names == sorted(names, key=RX.sort_key)
    ti = wb["Test Item Statistics Report"]
    assert ti["A8"].value == "Q1" and ti["C8"].value == len(rep.students)


def test_sort_key_ignores_hamza_forms():
    names = ["مؤمل", "مهدي", "أحمد", "احمد علي", "ئاسو"]
    assert sorted(names, key=RX.sort_key)[:2] == ["أحمد", "احمد علي"]
    assert sorted(["مؤمل", "مهدي"], key=RX.sort_key) == ["مهدي", "مؤمل"]


def test_exam_workbook(tmp_path):
    d = Dispatcher(Services(DataDirs(tmp_path)))

    def call(m, **p):
        r = d.handle({"id": 1, "method": m, "params": p})
        assert "error" not in r, r["error"]
        return r["result"]

    demo = call("demo.create")
    call("scan.import", exam_id=demo["exam_id"], files=[{"path": f} for f in demo["files"]])
    for p in call("scan.list", exam_id=demo["exam_id"]):
        call("scan.process", paper_id=p["id"])
    assert call("nav.badges")["review"] == 2  # unknown student ID + the faint, unclear mark
    call("exams.grade", id=demo["exam_id"], include_review=True)
    x = call("reports.excel", exam_id=demo["exam_id"], lang="ar", return_data=True)
    wb = load_workbook(io.BytesIO(base64.b64decode(x["data_base64"])))
    assert wb.sheetnames[0] == "تقرير إحصاءات الطلاب" and len(wb.sheetnames) == 11
    ss = wb.worksheets[0]
    assert ss["A8"].value == "الاسم الثلاثي للطالب" and ss["A2"].value == "تقرير إحصاءات الطلاب"
    assert ss.cell(9 + 24, 1).value == "المتوسط" and ss.sheet_view.rightToLeft
    assert re.match(r"س\d+", wb.worksheets[3]["E6"].value)
    en = load_workbook(io.BytesIO(base64.b64decode(call("reports.excel", exam_id=demo["exam_id"], lang="en", return_data=True)["data_base64"])))
    assert en.sheetnames == SHEETS and en["Student Statistics Report"]["A8"].value == "Student Name"
