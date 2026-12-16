"""PDF output tests: printed geometry must match the layout definition."""

import numpy as np
import pytest

from uniomr.design.arrange import default_design
from uniomr.pdf.renderer import SheetRenderError, parse_qr_payload, qr_payload, render_pdf
from uniomr.testing.synth import rasterise

PROFILE = {
    "university_name": "جامعة بغداد",
    "university_name_alt": "University of Baghdad",
    "college_name": "كلية الهندسة",
    "department_name": "Computer Engineering",
    "exam_header": "الامتحانات النهائية",
}


def test_pdf_pages_and_metadata():
    pdf, layout = render_pdf(default_design(50, 4), PROFILE, copies=3, serial_start=100)
    assert pdf.startswith(b"%PDF-")
    import pypdfium2 as pdfium

    doc = pdfium.PdfDocument(pdf)
    assert len(doc) == 3
    w, h = doc[0].get_size()
    assert abs(w / 72 * 25.4 - 210) < 0.1 and abs(h / 72 * 25.4 - 297) < 0.1
    doc.close()


def test_printed_markers_and_bubbles_are_where_layout_says():
    dpi = 300
    pdf, layout = render_pdf(default_design(30, 5), PROFILE)
    img = rasterise(pdf, dpi)
    s = dpi / 25.4
    size = layout["fiducials"]["size"]
    for m in layout["fiducials"]["markers"]:
        # Corner of each marker square is solid black just inside its edge.
        x0, y0 = int((m["cx"] - size / 2 + 0.4) * s), int((m["cy"] - size / 2 + 0.4) * s)
        assert img[y0, x0] < 60
        # ...and white just outside it.
        assert img[int((m["cy"] - size / 2 - 0.8) * s), int((m["cx"] - size / 2 - 0.8) * s)] > 200
    tl = layout["fiducials"]["markers"][0]
    assert img[int(tl["cy"] * s), int(tl["cx"] * s)] < 60  # bullseye centre dot
    assert img[int((tl["cy"] - size * 0.22) * s), int(tl["cx"] * s)] > 200  # white ring
    for q in layout["answers"][:10]:
        for o in q["options"]:
            cx, cy, r = o["cx"] * s, o["cy"] * s, o["r"] * s
            ring = [img[int(round(cy + r * np.sin(a))), int(round(cx + r * np.cos(a)))] for a in np.linspace(0, 6.28, 16)]
            assert np.mean(ring) < 170, "bubble outline must be printed on the layout radius"
            yy, xx = np.mgrid[-int(r * 0.7) : int(r * 0.7) + 1, -int(r * 0.7) : int(r * 0.7) + 1]
            inside = img[(int(cy) + yy)[(xx**2 + yy**2) <= (r * 0.7) ** 2], (int(cx) + xx)[(xx**2 + yy**2) <= (r * 0.7) ** 2]]
            assert np.count_nonzero(inside < 150) / inside.size < 0.08, "unfilled bubble interior must stay light"


def test_qr_payload_roundtrip():
    assert parse_qr_payload(qr_payload("abcdef123456", 42)) == {"layout_id": "abcdef123456", "serial": 42}
    assert parse_qr_payload("hello") is None


def test_render_refuses_designs_with_errors():
    d = default_design(20, 4)
    next(b for b in d["blocks"] if b["type"] == "answers")["x"] = -10
    with pytest.raises(SheetRenderError):
        render_pdf(d, PROFILE)


def test_logo_is_embedded(tmp_path):
    from PIL import Image

    logo = tmp_path / "logo.png"
    Image.new("RGB", (200, 120), (10, 60, 120)).save(logo)
    pdf, _ = render_pdf(default_design(20, 4), PROFILE, logo)
    img = rasterise(pdf, 100)
    assert (img < 100).sum() > 2000


def test_personal_sheets_print_name_and_read_back_the_student_number():
    from uniomr.design.arrange import default_design
    from uniomr.omr.reader import read_sheet
    from uniomr.pdf.raster import render_page
    from uniomr.pdf.renderer import SheetRenderError, render_pdf
    import numpy as np
    import pytest

    d = default_design(20, 4)
    students = [{"student_number": "20231234", "full_name": "علي أحمد"}, {"student_number": "77", "full_name": "Sara"}]
    pdf, layout = render_pdf(d, {}, None, students=students)
    digits = len(layout["id_fields"][0]["columns"])
    for i, st in enumerate(students):
        img = np.array(render_page(pdf, i, 200).convert("L"))
        r = read_sheet(img, layout)
        assert r["ids"]["student_id"]["value"] == st["student_number"].zfill(digits)
        assert all(a["detected"] == "" for a in r["answers"])  # answers still blank
    with pytest.raises(SheetRenderError):
        render_pdf(d, {}, None, students=[{"student_number": "12ab", "full_name": "x"}])
    with pytest.raises(SheetRenderError):
        render_pdf(d, {}, None, students=[{"student_number": "1" * (digits + 1), "full_name": "x"}])
