"""Old sheets without corner markers or QR under hard scanning conditions:
every answer is read correctly or sent to review, never silently wrong."""

import cv2
import pytest

from uniomr.design.imported import compile_imported, normalize_imported
from uniomr.omr.reader import read_sheet
from uniomr.omr.snap import snap_design
from uniomr.testing.synth import foreign_truth_layout, make_foreign_scan, make_foreign_sheet, random_spec

CONDITIONS = {
    "rot90": dict(rotate_deg=90),
    "skew7": dict(rotate_deg=7),
    "black_border": dict(border=120, rotate_deg=1.5),
    "crop_top": dict(crop=(0.08, 0, 0, 0)),
    "100dpi_rot180_crop": dict(dpi_scale=0.5, rotate_deg=180, crop=(0.05, 0, 0, 0)),
    "photocopy_jpeg": dict(photocopy=True, noise=8, jpeg_quality=50, rotate_deg=-2),
    "feed_stretch": dict(stretch_y=1.025, rotate_deg=1.5),
    "75dpi": dict(dpi_scale=0.375, jpeg_quality=40, rotate_deg=1),
}


@pytest.fixture(scope="module", params=[False, True], ids=["normal", "sparse"])
def sheet(request, tmp_path_factory):
    blank, exact = make_foreign_sheet(200, uneven=True, sparse=request.param)
    path = str(tmp_path_factory.mktemp("hard") / "blank.png")
    cv2.imwrite(path, blank)
    truth = foreign_truth_layout(exact, uneven=True)
    _, drawn = make_foreign_sheet(200, uneven=True, sloppy=2.0, sparse=request.param)
    d, _ = snap_design(normalize_imported({**drawn, "image": "x.png"}), path)
    layout, issues = compile_imported(d)
    layout["registration"]["image_path"] = path
    return blank, truth, layout


@pytest.mark.parametrize("cond", list(CONDITIONS))
def test_hard_scan(sheet, cond):
    blank, truth, layout = sheet
    spec = random_spec(truth, seed=3, blank_rate=0.0)
    spec.style = "pencil"
    r = read_sheet(make_foreign_scan(blank, truth, spec, 200, seed=3, **CONDITIONS[cond]), layout)
    silent = [a["question"] for a in r["answers"] if not a["needs_review"] and a["detected"] != spec.answers[a["question"]]]
    assert not silent
    assert r["ids"]["student_id"]["value"] == spec.ids["student_id"]
    assert sum(a["needs_review"] for a in r["answers"]) <= 4
