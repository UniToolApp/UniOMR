"""Existing sheets with hand-drawn regions: snapping to the printed bubbles,
light pencil, erasures, and robust alignment. The rule throughout: a bubble is
read correctly or sent to review, never silently misread."""

import random

import cv2
import pytest

from uniomr.design.imported import active_snap, compile_imported, normalize_imported, region_bubbles
from uniomr.omr.reader import read_sheet
from uniomr.omr.snap import snap_design
from uniomr.testing.synth import foreign_truth_layout, make_foreign_scan, make_foreign_sheet, random_spec

from test_imported_sheet import call, png


@pytest.fixture(scope="module")
def sheet(tmp_path_factory):
    blank, exact = make_foreign_sheet(200, uneven=True)
    path = str(tmp_path_factory.mktemp("ref") / "blank.png")
    cv2.imwrite(path, blank)
    truth = foreign_truth_layout(exact, uneven=True)
    _, drawn = make_foreign_sheet(200, uneven=True, sloppy=2.5)
    design, report = snap_design(normalize_imported({**drawn, "image": "blank.png"}), path)
    layout, issues = compile_imported(design)
    layout["registration"]["image_path"] = path
    return blank, truth, design, report, layout


def silent_errors(r, spec):
    out = [a["question"] for a in r["answers"] if not a["needs_review"] and a["detected"] != spec.answers.get(a["question"], "")
           and a["question"] not in spec.partial]
    out += [a["question"] for a in r["answers"] if a["question"] in spec.partial and not a["needs_review"] and a["detected"] not in ("", "B")]
    return out


def test_snap_finds_the_printed_grid(sheet):
    _, truth, design, report, layout = sheet
    assert all(x["snapped"] and x["quality"] >= 0.9 for x in report), report
    # Every snapped bubble lies within 0.3 mm of the true printed centre,
    # although the rectangles were drawn up to 2.5 mm off and the rows are
    # unevenly spaced.
    true_q = {(q["question"], o["index"]): (o["cx"], o["cy"]) for q in truth["answers"] for o in q["options"]}
    for q in layout["answers"]:
        for o in q["options"]:
            tx, ty = true_q[(q["question"], o["index"])]
            assert abs(o["cx"] - tx) < 0.3 and abs(o["cy"] - ty) < 0.3
    true_id = {(c["position"], o["value"]): (o["cx"], o["cy"]) for c in truth["id_fields"][0]["columns"] for o in c["options"]}
    for c in layout["id_fields"][0]["columns"]:
        for o in c["options"]:
            tx, ty = true_id[(c["position"], o["value"])]
            assert abs(o["cx"] - tx) < 0.3 and abs(o["cy"] - ty) < 0.3


def test_snap_is_dropped_when_the_region_changes(sheet):
    design = sheet[2]
    r = dict(design["regions"][0])
    assert active_snap(r)
    moved = {**r, "x": r["x"] + 1}
    assert active_snap(moved) is None
    assert region_bubbles(moved)["questions"][0]["options"][0]["cx"] != region_bubbles(r)["questions"][0]["options"][0]["cx"]


@pytest.mark.parametrize("style", ["pencil", "light", "pen"])
@pytest.mark.parametrize("deg", [dict(rotate_deg=1.0), dict(rotate_deg=2.5, noise=6, gradient=0.25, jpeg_quality=60), dict(rotate_deg=180)])
def test_no_silent_errors_with_snapped_regions(sheet, style, deg):
    blank, truth, _, _, layout = sheet
    for seed in (7, 13):
        rng = random.Random(seed)
        spec = random_spec(truth, seed=seed, blank_rate=0.1)
        spec.style = style
        for q in rng.sample(range(1, 41), 3):
            spec.answers.pop(q, None)
            spec.partial[q] = "B"
        r = read_sheet(make_foreign_scan(blank, truth, spec, 200, seed=seed, **deg), layout)
        assert not silent_errors(r, spec)
        assert r["ids"]["student_id"]["value"] == spec.ids["student_id"]
        assert sum(a["needs_review"] for a in r["answers"]) <= 4


@pytest.mark.parametrize("style", ["pencil", "light"])
def test_erasures_are_never_read_as_answers(sheet, style):
    blank, truth, _, _, layout = sheet
    for seed in (1, 25):
        rng = random.Random(seed)
        spec = random_spec(truth, seed=seed, blank_rate=0.1)
        spec.style = style
        for q in rng.sample(range(1, 41), 4):
            old = spec.answers.get(q, "A")
            spec.erased[q] = "ABCD"[("ABCD".index(old) + 1) % 4]
        r = read_sheet(make_foreign_scan(blank, truth, spec, 200, seed=seed, rotate_deg=2.5, noise=6, gradient=0.25, jpeg_quality=60), layout)
        assert not silent_errors(r, spec)


def test_service_snaps_regions_on_save(tmp_path):
    from uniomr.paths import DataDirs
    from uniomr.services.app import Services

    svc = Services(DataDirs(tmp_path / "d"))
    blank, _ = make_foreign_sheet(200, uneven=True)
    _, drawn = make_foreign_sheet(200, uneven=True, sloppy=2.0)
    tpl = call(svc, "templates.import_sheet", name="Old uneven form", file=png(blank, "blank.png"))
    d = tpl["design"]
    d["regions"] = drawn["regions"]
    tpl = call(svc, "templates.update", id=tpl["id"], design=d)
    assert tpl["error_count"] == 0
    assert all(r["snap"] and r["snap"]["quality"] == 1.0 for r in tpl["design"]["regions"])
    res = call(svc, "designer.snap", design=tpl["design"], force=True)
    assert [x["snapped"] for x in res["regions"]] == [True, True, True]
    st = call(svc, "designer.self_test", design=tpl["design"])
    assert st["passed"], st
