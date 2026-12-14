"""Reading accuracy on phone photos and other hard captures, for UniOMR's own
sheets and for imported (foreign) sheets: every answer is read correctly or
sent to review, never silently wrong; faint marks are always reviewed."""

import cv2
import numpy as np
import pytest

from uniomr.design.arrange import default_design
from uniomr.design.imported import compile_imported, normalize_imported
from uniomr.omr.reader import photo_check, read_sheet
from uniomr.omr.snap import snap_design
from uniomr.testing.synth import (MarkSpec, apply_marks, degrade, foreign_truth_layout, make_foreign_sheet, random_spec,
                                  rasterise, render_pdf)

PHONE = dict(pad=100, perspective=0.035, gradient=0.35, blur=3, jpeg_quality=70, rotate_deg=3)
PHONE_HARD = dict(pad=160, perspective=0.06, gradient=0.5, blur=5, noise=5, jpeg_quality=60, rotate_deg=-5, dpi_scale=0.8)
LOWRES = dict(dpi_scale=0.5, jpeg_quality=55, rotate_deg=0.8)


def shadow(img, seed):
    rng = np.random.default_rng(seed)
    h, w = img.shape
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    d = np.hypot(xx - rng.uniform(0, w), yy - rng.uniform(0, h)) / max(h, w)
    return np.clip(img.astype(np.float32) * (0.62 + 0.38 * np.clip(d * 1.6, 0, 1)), 0, 255).astype(np.uint8)


@pytest.fixture(scope="module")
def own():
    pdf, layout = render_pdf(default_design(40, 4), {}, None, copies=1, serial_start=1)
    return rasterise(pdf, 200), layout, layout


@pytest.fixture(scope="module")
def foreign(tmp_path_factory):
    blank, exact = make_foreign_sheet(200, uneven=True)
    path = str(tmp_path_factory.mktemp("f") / "blank.png")
    cv2.imwrite(path, blank)
    _, drawn = make_foreign_sheet(200, uneven=True, sloppy=2.0)
    d, _ = snap_design(normalize_imported({**drawn, "image": "x.png"}), path)
    layout, _ = compile_imported(d)
    layout["registration"]["image_path"] = path
    return blank, foreign_truth_layout(exact, uneven=True), layout


def _check(sheet, kw, seed, style="pencil", faint=False):
    base, truth_layout, layout = sheet
    spec = random_spec(truth_layout, seed=seed, blank_rate=0.1)
    spec.style = style
    faint_q = set()
    if faint:
        for q in list(spec.answers)[:4]:
            spec.faint[q] = spec.answers.pop(q)
            faint_q.add(q)
    img = apply_marks(base, truth_layout, spec, 200, seed)
    if "perspective" in kw:
        img = shadow(img, seed)
    r = read_sheet(degrade(img, seed=seed, **kw), layout)
    assert not [w for w in r["warnings"] if w["code"] == "alignment_poor"]
    silent = [a["question"] for a in r["answers"] if not a["needs_review"] and a["question"] not in faint_q
              and a["detected"] != spec.answers.get(a["question"], "")]
    assert silent == []
    assert all(a["needs_review"] for a in r["answers"] if a["question"] in faint_q)
    sid = r["ids"]["student_id"]
    assert sid["value"] == spec.ids["student_id"] or not sid["complete"]
    return r


@pytest.mark.parametrize("kind", ["own", "foreign"])
@pytest.mark.parametrize("cond", ["phone", "phone_hard"])
@pytest.mark.parametrize("seed", [0, 1, 2])
def test_phone_photos_never_silently_wrong(kind, cond, seed, request):
    r = _check(request.getfixturevalue(kind), PHONE if cond == "phone" else PHONE_HARD, seed, style=["pencil", "pen", "light"][seed])
    assert sum(a["needs_review"] for a in r["answers"]) <= 3


@pytest.mark.parametrize("kind", ["own", "foreign"])
def test_faint_marks_are_reviewed_even_at_low_resolution(kind, request):
    for seed in range(2):
        _check(request.getfixturevalue(kind), LOWRES, seed, faint=True)


def test_photo_check_turns_back_bad_photos(own, foreign):
    for base, _, layout in (own, foreign):
        assert photo_check(degrade(shadow(base, 0), seed=0, **PHONE), layout)["ok"]
        assert photo_check((base * 0.25).astype(np.uint8), layout)["issue"] == "dark"
        assert photo_check(np.full((2000, 1500), 200, np.uint8), layout)["issue"] == "no_sheet"
