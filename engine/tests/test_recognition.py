"""End-to-end recognition tests on synthetic scans with known answers.

These validate that sheets produced by the designer are machine-readable by
the classical CV engine under realistic scanning conditions. They are not a
claim of real-world accuracy; real scanned test sheets are still required.
"""

import cv2
import numpy as np
import pytest

from uniomr.design.arrange import default_design
from uniomr.omr.reader import SheetReadError, read_sheet
from uniomr.pdf.renderer import render_pdf
from uniomr.testing.synth import MarkSpec, make_scan, random_spec


@pytest.fixture(scope="module")
def sheet50():
    d = default_design(50, 4)
    _, layout = render_pdf(d, {})
    return d, layout


def _check(result, spec):
    wrong = []
    for a in result["answers"]:
        expected = spec.answers.get(a["question"], "")
        if a["needs_review"]:
            continue  # review is acceptable; silent errors are not
        if a["detected"] != expected:
            wrong.append((a["question"], expected, a))
    return wrong


def test_empty_sheet(sheet50):
    d, _ = sheet50
    img, layout = make_scan(d, MarkSpec(), dpi=200)
    r = read_sheet(img, layout)
    assert all(a["flag"] == "blank" and a["detected"] == "" for a in r["answers"])
    assert r["ids"]["student_id"]["complete"] is False


def test_fully_answered_sheet(sheet50):
    d, layout = sheet50
    spec = random_spec(layout, seed=3, blank_rate=0.0, student_id="20231234")
    img, layout = make_scan(d, spec, dpi=200, serial=12)
    r = read_sheet(img, layout)
    assert _check(r, spec) == []
    assert sum(a["needs_review"] for a in r["answers"]) == 0
    assert r["ids"]["student_id"]["value"] == "20231234"
    assert r["qr"] == {"layout_id": layout["layout_id"], "serial": 12}
    assert not r["needs_review"]


def test_multiple_answers_are_flagged(sheet50):
    d, _ = sheet50
    spec = MarkSpec(answers={1: "AB", 2: "C", 3: "ABCD"})
    img, layout = make_scan(d, spec, dpi=200)
    r = {a["question"]: a for a in read_sheet(img, layout)["answers"]}
    assert r[1]["flag"] == "multiple" and r[1]["detected"] == "AB"
    assert r[2]["flag"] == "ok" and r[2]["detected"] == "C"
    assert r[3]["flag"] == "multiple" and r[3]["detected"] == "ABCD"


def test_erasures_never_produce_silent_errors(sheet50):
    d, _ = sheet50
    spec = MarkSpec(answers={q: "B" for q in range(1, 11)}, erased={q: "D" for q in range(1, 11)})
    spec.erased.update({q: "A" for q in range(11, 21)})  # erased with no new answer
    img, layout = make_scan(d, spec, dpi=200, seed=5)
    r = read_sheet(img, layout)
    assert _check(r, spec) == []
    by_q = {a["question"]: a for a in r["answers"]}
    for q in range(11, 21):
        assert by_q[q]["detected"] == "" or by_q[q]["needs_review"]


def test_partial_fill_goes_to_review_or_is_correct(sheet50):
    d, _ = sheet50
    spec = MarkSpec(partial={q: "C" for q in range(1, 11)})
    img, layout = make_scan(d, spec, dpi=200, seed=9)
    r = read_sheet(img, layout)
    for a in r["answers"][:10]:
        assert a["needs_review"] or a["detected"] == "C"


@pytest.mark.parametrize("dpi", [150, 200, 300])
@pytest.mark.parametrize("rotate", [-3.0, -1.0, 0.0, 1.5, 3.0, 90, 180, 270])
def test_rotation_and_resolution(sheet50, dpi, rotate):
    d, layout = sheet50
    spec = random_spec(layout, seed=int(dpi + rotate * 10) % 1000, student_id="11223344")
    img, layout = make_scan(d, spec, dpi=dpi, seed=1, rotate_deg=rotate, pad=40)
    r = read_sheet(img, layout)
    assert r["rotation"] == (rotate if rotate in (90, 180, 270) else 0)
    assert _check(r, spec) == []
    assert sum(a["needs_review"] for a in r["answers"]) == 0
    assert r["ids"]["student_id"]["value"] == "11223344"


def test_offset_page_scaled_and_degraded(sheet50):
    """Paper placed off-centre on the glass, scanned slightly scaled, with
    uneven lighting, sensor noise, blur and JPEG artefacts."""
    d, layout = sheet50
    spec = random_spec(layout, seed=77)
    img, layout = make_scan(
        d, spec, dpi=200, seed=2, pad=120, scale=0.93, shift=(-60, 45), rotate_deg=2.0,
        gradient=0.3, noise=8, blur=3, jpeg_quality=60,
    )
    r = read_sheet(img, layout)
    assert _check(r, spec) == []


def test_perspective_skew(sheet50):
    d, layout = sheet50
    spec = random_spec(layout, seed=8)
    img, layout = make_scan(d, spec, dpi=200, perspective=0.012)
    assert _check(read_sheet(img, layout), spec) == []


def test_dense_200_question_sheet():
    d = default_design(200, 5)
    _, layout = render_pdf(d, {})
    spec = random_spec(layout, seed=4)
    img, layout = make_scan(d, spec, dpi=200, rotate_deg=1.2, noise=5, seed=4)
    r = read_sheet(img, layout)
    assert _check(r, spec) == []
    assert sum(a["needs_review"] for a in r["answers"]) <= 2


def test_pen_marks(sheet50):
    d, layout = sheet50
    spec = random_spec(layout, seed=10)
    spec.style = "pen"
    img, layout = make_scan(d, spec, dpi=200)
    assert _check(read_sheet(img, layout), spec) == []


def test_missing_marker_is_reported(sheet50):
    d, _ = sheet50
    img, layout = make_scan(d, MarkSpec(), dpi=150)
    h, w = img.shape
    img[int(h * 0.88) :, : int(w * 0.12)] = 255  # cut off bottom-left corner
    with pytest.raises(SheetReadError) as e:
        read_sheet(img, layout)
    assert e.value.code == "markers_missing"
    assert "BL" in str(e.value)


def test_reads_pdf_and_png_files(sheet50, tmp_path):
    d, layout = sheet50
    spec = random_spec(layout, seed=21)
    img, layout = make_scan(d, spec, dpi=200)
    ok, png = cv2.imencode(".png", img)
    p = tmp_path / "scan.png"
    p.write_bytes(png.tobytes())
    assert _check(read_sheet(p, layout), spec) == []
    ok, tif = cv2.imencode(".tiff", img)
    assert _check(read_sheet(tif.tobytes(), layout), spec) == []


def test_arabic_labels_rtl_sheet():
    d = default_design(30, 5)
    next(b for b in d["blocks"] if b["type"] == "answers")["label_set"] = "arabic"
    _, layout = render_pdf(d, {})
    spec = random_spec(layout, seed=31)
    img, layout = make_scan(d, spec, dpi=200, rotate_deg=-1)
    assert _check(read_sheet(img, layout), spec) == []


def test_qr_decodes_for_many_layouts():
    """Every layout has a different QR payload; decoding must not depend on luck
    (regression: ~2% of payloads failed with a single decode attempt)."""
    from uniomr.omr.reader import align, decode_qr

    # Layouts are random (block ids), so the exact QR patterns differ every
    # run. Decoding is not guaranteed for 100% of patterns on every CPU (it
    # failed once in ~1000 on CI); a miss is never silent (the paper goes to
    # review), so require at least 29 of 30 and never a wrong value.
    ok = 0
    for i in range(30):
        d = default_design(50, 4)
        img, layout = make_scan(d, MarkSpec(), dpi=(150, 200, 300)[i % 3], serial=i + 1, seed=i, rotate_deg=(i % 5) - 2)
        al = align(img, layout)
        got = decode_qr(al.warped, layout, gray=img, homography=al.homography)
        assert got in (None, {"layout_id": layout["layout_id"], "serial": i + 1})
        ok += got is not None
    assert ok >= 29


def _mostly_blank_flagged(result) -> bool:
    return any(w["code"] == "mostly_blank" for w in result["warnings"])


def test_very_light_marks_flag_the_sheet_instead_of_reading_it_blank(sheet50):
    """Pencil so light that nearly every bubble reads blank must not pass
    silently: the paper is flagged for review."""
    import numpy as np

    from uniomr.testing import synth

    d, layout = sheet50
    spec = random_spec(layout, seed=5, blank_rate=0.0, student_id="20231234")
    img = synth.rasterise(render_pdf(d, {})[0], 200)
    rng = np.random.default_rng(1)
    s = 200 / 25.4
    for q in layout["answers"]:
        o = q["options"]["ABCDE".index(spec.answers[q["question"]])]
        synth._blob(img, o["cx"] * s, o["cy"] * s, o["r"] * s, 163, 0.95, rng)
    r = read_sheet(img, layout)
    assert _mostly_blank_flagged(r)
    assert r["needs_review"]


def test_normal_sheets_are_not_flagged_mostly_blank(sheet50):
    d, layout = sheet50
    spec = random_spec(layout, seed=3, blank_rate=0.1, student_id="20231234")
    img, layout = make_scan(d, spec, dpi=200)
    assert not _mostly_blank_flagged(read_sheet(img, layout))


# --- Hough-based alignment check -------------------------------------------
SKEW_CASES = {
    "clean": {},
    "rot1.5": dict(rotate_deg=1.5),
    "noisy_jpeg": dict(rotate_deg=3, noise=8, blur=3, jpeg_quality=60),
    "perspective": dict(perspective=0.05),
    "gradient": dict(gradient=0.3, rotate_deg=2),
    "photocopy": dict(photocopy=True, noise=8, jpeg_quality=50),
    "low_dpi": dict(dpi_scale=0.5, jpeg_quality=40),
    "feed_stretch": dict(stretch_y=1.03, rotate_deg=1),
}


@pytest.mark.parametrize("cond", list(SKEW_CASES))
def test_hough_reports_well_aligned_pages_as_straight(sheet50, cond):
    d, layout = sheet50
    spec = random_spec(layout, seed=3, blank_rate=0.0, student_id="20231234")
    img, layout = make_scan(d, spec, dpi=200, seed=3, **SKEW_CASES[cond])
    r = read_sheet(img, layout)
    assert r["hough_skew_deg"] is not None and abs(r["hough_skew_deg"]) <= 0.5, r["hough_skew_deg"]
    assert not any(w["code"] == "skew_high" for w in r["warnings"])


def test_hough_detects_a_page_that_is_still_rotated(sheet50):
    from uniomr.omr.reader import align, hough_skew_deg, normalise_illumination

    d, layout = sheet50
    img, layout = make_scan(d, random_spec(layout, seed=3), dpi=200, seed=3)
    norm = normalise_illumination(align(img, layout).warped)
    for angle in (2.0, -1.5):
        m = cv2.getRotationMatrix2D((norm.shape[1] / 2, norm.shape[0] / 2), angle, 1.0)
        tilted = cv2.warpAffine(norm, m, norm.shape[::-1], borderValue=255)
        deg, n = hough_skew_deg(tilted)
        assert deg is not None and abs(abs(deg) - abs(angle)) <= 0.35, (angle, deg, n)


def test_hough_gives_no_verdict_on_a_page_without_lines():
    from uniomr.omr.reader import hough_skew_deg

    assert hough_skew_deg(np.full((1654, 1170), 250, np.uint8))[0] is None
