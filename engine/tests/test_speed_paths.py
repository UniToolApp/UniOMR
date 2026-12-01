"""The faster code paths give the same answers as the straightforward ones."""

import cv2
import numpy as np
import pytest

from uniomr.design.arrange import default_design
from uniomr.design.imported import compile_imported, normalize_imported
from uniomr.omr import reader as R
from uniomr.omr.snap import snap_design
from uniomr.pdf.renderer import render_pdf
from uniomr.services.base import ServiceError
from uniomr.services.scanning import _page_count
from uniomr.testing.synth import degrade, foreign_truth_layout, make_foreign_scan, make_foreign_sheet, make_scan, random_spec


def test_vectorised_sampling_matches_per_bubble():
    rng = np.random.default_rng(1)
    img = rng.integers(0, 256, (400, 300), dtype=np.uint8)
    base = rng.integers(150, 256, (400, 300), dtype=np.uint8)
    cx, cy = rng.uniform(2, 35, 50), rng.uniform(2, 48, 50)
    r = rng.choice([1.6, 2.0, 2.45], 50)
    dx, dy = rng.uniform(-1, 1, 50), rng.uniform(-1, 1, 50)
    fr = R.fill_ratios(img, cx + dx, cy + dy, r, 0.7, 120)
    md = R.mean_darknesses(img, base, cx, cy, r, 0.7, dx, dy)
    for i in range(50):
        assert fr[i] == R.fill_ratio(img, cx[i] + dx[i], cy[i] + dy[i], r[i], 0.7, 120)
        assert md[i] == pytest.approx(R.mean_darkness(img, base, cx[i], cy[i], r[i], 0.7, dx[i], dy[i]), abs=1e-6)


def test_page_count_from_headers():
    img = np.full((120, 80), 200, np.uint8)
    for ext in (".png", ".jpg", ".bmp", ".tif"):
        assert _page_count(cv2.imencode(ext, img)[1].tobytes(), ext) == 1
    if hasattr(cv2, "imencodemulti"):
        ok, buf = cv2.imencodemulti(".tif", [img, img, img])
        assert ok and _page_count(buf.tobytes(), ".tif") == 3
    with pytest.raises(ServiceError):
        _page_count(b"not an image", ".png")


@pytest.fixture(scope="module")
def foreign(tmp_path_factory):
    blank, exact = make_foreign_sheet(200, uneven=True)
    path = str(tmp_path_factory.mktemp("q") / "blank.png")
    cv2.imwrite(path, blank)
    truth = foreign_truth_layout(exact, uneven=True)
    _, drawn = make_foreign_sheet(200, uneven=True, sloppy=2.0)
    d, _ = snap_design(normalize_imported({**drawn, "image": "x.png"}), path)
    layout, _ = compile_imported(d)
    layout["registration"]["image_path"] = path
    return blank, truth, layout


@pytest.mark.parametrize("cond", [dict(rotate_deg=1.5), dict(rotate_deg=180), dict(dpi_scale=0.5, rotate_deg=-1)])
def test_quick_alignment_same_answers_as_full(foreign, cond, monkeypatch):
    blank, truth, layout = foreign
    spec = random_spec(truth, seed=4, blank_rate=0.1)
    scan = make_foreign_scan(blank, truth, spec, 200, seed=4, **cond)
    quick = R.read_sheet(scan, layout)
    monkeypatch.setattr(R, "QUICK_SCAN", 10**9)  # full matching only
    full = R.read_sheet(scan, layout)
    assert [a["detected"] for a in quick["answers"]] == [a["detected"] for a in full["answers"]]
    assert [a["detected"] for a in quick["answers"]] == [spec.answers.get(a["question"], "") for a in quick["answers"]]
    assert quick["ids"]["student_id"]["value"] == full["ids"]["student_id"]["value"] == spec.ids["student_id"]


@pytest.mark.parametrize("quarter,skew", [(1, -2.0), (2, 1.0), (3, 2.5), (0, -3.0)])
def test_own_sheet_any_orientation_with_skew(quarter, skew):
    """Markers are searched in the four corner windows only: a page turned
    sideways and skewed still has a marker in each window."""
    d = default_design(60, 4)
    _, lay = render_pdf(d, {})
    spec = random_spec(lay, seed=quarter, blank_rate=0.1, student_id="20241234")
    img, lay = make_scan(d, spec, dpi=200, serial=3, seed=quarter)
    img = degrade(np.ascontiguousarray(np.rot90(img, k=-quarter)), rotate_deg=skew, pad=120, noise=6, seed=quarter)
    r = R.read_sheet(img, lay)
    assert r["rotation"] == 90 * quarter
    assert r["ids"]["student_id"]["value"] == "20241234"
    assert all(a["detected"] == spec.answers.get(a["question"], "") or a["needs_review"] for a in r["answers"])
