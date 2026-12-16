"""Answer grid (Remark-style review), model-answer sheet, element toggles and sheet styles."""

import base64
import json

import cv2
import pytest

from uniomr.design.arrange import default_design, element_state, toggle_element
from uniomr.design.compiler import compile_layout, has_errors
from uniomr.paths import DataDirs
from uniomr.pdf.renderer import render_pdf
from uniomr.rpc.server import Dispatcher
from uniomr.services.app import Services
from uniomr.testing.synth import MarkSpec, make_scan, rasterise


def call(svc, method, **params):
    r = Dispatcher(svc).handle({"id": 1, "method": method, "params": params})
    assert "error" not in r, r["error"]
    return r["result"]


def png(img):
    return {"name": "x.png", "data_base64": base64.b64encode(cv2.imencode(".png", img)[1].tobytes()).decode()}


@pytest.fixture(scope="module")
def env(tmp_path_factory):
    svc = Services(DataDirs(tmp_path_factory.mktemp("grid")))
    tpl = call(svc, "templates.create", name="G", question_count=10, options=4)
    call(svc, "students.save", student={"student_number": "11110001", "full_name": "طالب واحد"})
    exam = call(svc, "exams.create", name="E", template_id=tpl["id"])
    call(svc, "exams.grade", id=exam["id"], include_review=False)  # grade as sheets are read (old flow)
    design = json.loads(svc.db.scalar("SELECT design_json FROM sheet_layouts WHERE layout_id = ?", (exam["layout_id"],)))
    return svc, exam, design


def test_model_answer_sheet_sets_key(env):
    svc, exam, design = env
    key = "ABCDABCDAB"
    img, _ = make_scan(design, MarkSpec(answers={i + 1: key[i] for i in range(10)}), dpi=200)
    r = call(svc, "scan.read_key", exam_id=exam["id"], file=png(img))
    assert r["unresolved"] == 0 and "".join(a["answer"] for a in r["answers"]) == key
    call(svc, "exams.set_key", id=exam["id"], answers={str(a["question"]): a["answer"] for a in r["answers"]})
    assert call(svc, "exams.get", id=exam["id"])["keyed_questions"] == 10


def test_grid_kinds_edit_and_approve(env):
    svc, exam, design = env
    spec = MarkSpec(answers={1: "A", 2: "AB", 4: "D"}, faint={3: "C"}, ids={"student_id": "11110001"})
    nobody = MarkSpec(answers={1: "B"}, ids={"student_id": "99990000"})
    files = [png(make_scan(design, s, dpi=200, seed=k, serial=k + 1)[0]) for k, s in enumerate([spec, nobody])]
    ids = call(svc, "scan.import", exam_id=exam["id"], files=files)["added"]
    params = call(svc, "omr.params_get")["params"]
    call(svc, "omr.params_set", params={**params, "unclear_policy": "ask"})  # this test covers the "ask me" flow
    for p in ids:
        call(svc, "scan.process", paper_id=p)
    grid = call(svc, "scan.grid", exam_id=exam["id"])
    assert len(grid["questions"]) == 10 and grid["questions"][0]["key"] == "A"
    row = next(r for r in grid["rows"] if r["id"] == ids[0])
    kinds = [c["k"] for c in row["cells"][:5]]
    assert kinds == ["ok", "multiple", "unclear", "ok", "blank"]
    assert row["cells"][2]["c"] == "C" and row["cells"][2]["v"] is None
    other = next(r for r in grid["rows"] if r["id"] == ids[1])
    assert other["id_problem"] == "student_unknown"

    # Bulk approve skips both: one has an unclear cell, the other no student.
    r = call(svc, "scan.approve", exam_id=exam["id"])
    assert r["approved"] == [] and {s["reason"] for s in r["skipped"]} == {"unresolved", "no_student"}

    # Grader fixes the cells, then approves.
    row = call(svc, "scan.set_cells", paper_id=ids[0], answers={"3": "C", "2": "B"})
    assert [c["k"] for c in row["cells"][1:3]] == ["edited", "edited"] and row["cells"][2]["v"] == "C"
    row2 = call(svc, "scan.set_cells", paper_id=ids[1], student_number="11110001")
    assert row2["student_id"] is not None
    r = call(svc, "scan.approve", exam_id=exam["id"], paper_ids=[ids[0]])
    assert r["approved"] == [ids[0]]
    res = {x["paper_id"]: x for x in call(svc, "results.list", exam_id=exam["id"])}
    assert res[ids[0]]["correct"] == 4  # A, B(edited), C(edited), D


def test_element_toggles_keep_layout_valid():
    d = default_design(50, 4)
    st = element_state(d)
    assert st["qr"] and st["student_id"] and not st["exam_code"]
    for el, on in [("qr", False), ("student_id", False), ("exam_code", True), ("instructions", False),
                   ("field:date", True), ("field:signature", False), ("logo", False), ("footer", False), ("qr", True), ("student_id", True)]:
        d, _ = toggle_element(d, el, on)
        assert element_state(d)[el] == on
        assert not has_errors(compile_layout(d)[1]), el
    with pytest.raises(ValueError):
        toggle_element(d, "nonsense", True)


def test_style_options_do_not_change_geometry_and_render():
    d = default_design(20, 4)
    base_id = compile_layout(d)[0]["layout_id"]
    d["style"] = {"frames": False, "frame_width": "thick", "rounded": False, "font_size": "large"}
    d["header"]["text_align"] = "start"
    assert compile_layout(d)[0]["layout_id"] == base_id
    pdf, _ = render_pdf(d, {"university_name": "جامعة"})
    assert rasterise(pdf, 60).mean() > 200


def test_frames_off_removes_block_frames():
    d = default_design(20, 4)
    on = rasterise(render_pdf(d, {})[0], 100)
    d["style"] = {"frames": False}
    off = rasterise(render_pdf(d, {})[0], 100)
    assert (off < 200).sum() < (on < 200).sum() * 0.97


@pytest.mark.parametrize("theme,color", [("modern", "navy"), ("elegant", "maroon"), ("minimal", "teal"), ("bold", "green")])
def test_sheet_looks_keep_geometry_and_read_correctly(theme, color):
    from uniomr.design.model import normalize_design
    from uniomr.omr.reader import read_sheet
    from uniomr.testing.synth import random_spec

    d = default_design(40, 4)
    _, plain = render_pdf(json.loads(json.dumps(d)))
    d["style"].update({"theme": theme, "color": color})
    assert normalize_design(d)["style"]["theme"] == theme
    _, styled = render_pdf(d)
    assert styled["layout_id"] == plain["layout_id"]
    spec = random_spec(styled, seed=3, blank_rate=0.0, student_id="20231234")
    img, layout = make_scan(d, spec, dpi=200, profile={"university_name": "University"}, serial=7, seed=3)
    r = read_sheet(img, layout)
    got = {a["question"]: a["detected"] for a in r["answers"]}
    assert got == spec.answers
    assert r["ids"]["student_id"]["value"] == "20231234"


def test_unknown_look_falls_back_to_classic():
    from uniomr.design.model import normalize_design

    d = default_design(20, 4)
    d["style"].update({"theme": "neon", "color": "pink"})
    st = normalize_design(d)["style"]
    assert (st["theme"], st["color"]) == ("classic", "ink")
