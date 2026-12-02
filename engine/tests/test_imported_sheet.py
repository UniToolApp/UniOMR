"""Existing (non-UniOMR) answer sheets: import a blank copy, draw regions,
grade scans aligned by feature matching to the blank reference."""

import base64

import cv2
import pytest

from uniomr.design.imported import compile_imported, region_bubbles
from uniomr.paths import DataDirs
from uniomr.rpc.server import Dispatcher
from uniomr.services.app import Services
from uniomr.testing.synth import MarkSpec, make_foreign_scan, make_foreign_sheet, random_spec


def call(svc, method, **params):
    r = Dispatcher(svc).handle({"id": 1, "method": method, "params": params})
    assert "error" not in r, r["error"]
    return r["result"]


def err(svc, method, **params):
    r = Dispatcher(svc).handle({"id": 1, "method": method, "params": params})
    assert "error" in r, r
    return r["error"]


def png(img, name="x.png"):
    return {"name": name, "data_base64": base64.b64encode(cv2.imencode(".png", img)[1].tobytes()).decode()}


def test_region_geometry_orders():
    r = {"type": "answers", "x": 10, "y": 10, "w": 40, "h": 20, "count": 2, "options": 4, "first_question": 5,
         "orientation": "rows", "option_order": "rtl", "label_set": "latin", "radius": 0, "id": "a"}
    q = region_bubbles(r)["questions"]
    assert [x["question"] for x in q] == [5, 6]
    assert q[0]["options"][0]["cx"] > q[0]["options"][3]["cx"]  # A on the right
    g = region_bubbles({"type": "id_grid", "x": 0, "y": 0, "w": 20, "h": 50, "digits": 2, "value_order": "1-0",
                        "digit_order": "ltr", "kind": "student_id", "radius": 0, "id": "i"})
    col = g["columns"][0]["options"]
    assert col[1]["cy"] < col[0]["cy"]  # "1" printed above "0"


def test_compile_validation():
    _, issues = compile_imported({"kind": "imported", "image": "x.png", "regions": []})
    assert "no_answers" in {i["code"] for i in issues}
    _, issues = compile_imported({"kind": "imported", "image": "x.png", "regions": [
        {"type": "answers", "x": 10, "y": 10, "w": 30, "h": 30, "count": 5, "first_question": 1},
        {"type": "answers", "x": 100, "y": 10, "w": 30, "h": 30, "count": 5, "first_question": 3}]})
    assert "duplicate_question" in {i["code"] for i in issues}


@pytest.mark.parametrize("kw", [{}, {"rotate_deg": 2.5, "noise": 6, "gradient": 0.25, "jpeg_quality": 60}, {"rotate_deg": 180},
                                {"scale": 0.93, "rotate_deg": -1.5, "pad": 80, "shift": (-40, 30)}, {"perspective": 0.01}])
def test_reading_foreign_scans(tmp_path, kw):
    from uniomr.omr.reader import read_sheet

    blank, design = make_foreign_sheet(200)
    p = tmp_path / "blank.png"
    cv2.imwrite(str(p), blank)
    design["image"] = "blank.png"
    layout, issues = compile_imported(design)
    assert not [i for i in issues if i["level"] == "error"]
    layout["registration"]["image_path"] = str(p)
    for seed in range(3):
        spec = random_spec(layout, seed=seed)
        r = read_sheet(make_foreign_scan(blank, layout, spec, 200, seed=seed, **kw), layout)
        wrong = [a["question"] for a in r["answers"] if not a["needs_review"] and a["detected"] != spec.answers.get(a["question"], "")]
        assert wrong == [], (kw, seed)
        assert r["ids"]["student_id"]["value"] == spec.ids["student_id"]
        assert r["markers"]["match"] >= 0.3


def test_unrelated_page_is_rejected(tmp_path):
    from uniomr.design.arrange import default_design
    from uniomr.omr.reader import SheetReadError, read_sheet
    from uniomr.testing.synth import make_scan

    blank, design = make_foreign_sheet(200)
    p = tmp_path / "blank.png"
    cv2.imwrite(str(p), blank)
    design["image"] = "blank.png"
    layout, _ = compile_imported(design)
    layout["registration"]["image_path"] = str(p)
    other, _ = make_scan(default_design(20, 4), MarkSpec(), dpi=200)
    try:
        r = read_sheet(other, layout)
    except SheetReadError:
        return
    assert r["needs_review"] and any(w["code"] == "alignment_poor" for w in r["warnings"])


def test_full_workflow_with_imported_sheet(tmp_path):
    svc = Services(DataDirs(tmp_path / "d"))
    blank, design = make_foreign_sheet(200)
    tpl = call(svc, "templates.import_sheet", name="Old form", file=png(blank, "blank.png"))
    assert tpl["imported"] and tpl["design"]["regions"] == [] and tpl["error_count"] > 0
    d = tpl["design"]
    d["regions"] = design["regions"]
    tpl = call(svc, "templates.update", id=tpl["id"], design=d)
    assert tpl["error_count"] == 0 and tpl["question_count"] == 40
    assert call(svc, "templates.sheet_image", id=tpl["id"])["png_base64"]
    st = call(svc, "designer.self_test", design=tpl["design"])
    assert st["passed"], st
    assert err(svc, "sheets.export", template_id=tpl["id"])["code"] == "imported_sheet"

    exam = call(svc, "exams.create", name="Old exam", template_id=tpl["id"])
    call(svc, "exams.grade", id=exam["id"], include_review=False)  # grade as sheets are read (old flow)
    assert exam["question_count"] == 40
    layout = svc._exam_layout(svc._exam_row(exam["id"]))
    key = {i + 1: "ABCD"[i % 4] for i in range(40)}
    model = make_foreign_scan(blank, layout, MarkSpec(answers=key), 200, seed=5, rotate_deg=1)
    k = call(svc, "scan.read_key", exam_id=exam["id"], file=png(model))
    assert k["unresolved"] == 0 and {a["question"]: a["answer"] for a in k["answers"]} == key
    call(svc, "exams.set_key", id=exam["id"], answers={str(q): v for q, v in key.items()})
    call(svc, "students.save", student={"student_number": "12345678", "full_name": "Old Sheet Student"})
    paper = make_foreign_scan(blank, layout, MarkSpec(answers=key, ids={"student_id": "12345678"}), 200, seed=6, rotate_deg=-1.5, noise=4)
    pid = call(svc, "scan.import", exam_id=exam["id"], files=[png(paper)])["added"][0]
    r = call(svc, "scan.process", paper_id=pid)
    assert r["paper"]["status"] == "processed", r["paper"]
    res = call(svc, "results.list", exam_id=exam["id"])
    assert res[0]["correct"] == 40 and res[0]["full_name"] == "Old Sheet Student"
    assert err(svc, "exams.export_sheets", id=exam["id"])["code"] == "imported_sheet"
