"""Print-ready PDF rendering of answer sheets.

Every OMR-relevant mark (registration markers, bubbles, QR code) is drawn from
the compiled *layout*, never recomputed here, so the printed geometry is
exactly what the recognition engine expects. Decorative content (header text,
labels, instructions) comes from the design and the university profile.

Ink rules that protect recognition accuracy:

* bubble outlines are thin and sit exactly on the bubble radius; the reader
  only samples inside ``inner_radius_ratio * r``;
* option letters/digits inside bubbles are printed in light grey so that an
  unfilled bubble stays far below the "filled" darkness threshold;
* nothing else is printed within a bubble's footprint.
"""

from __future__ import annotations

import io
import re
from pathlib import Path
from typing import Any

from reportlab.graphics import renderPDF
from reportlab.graphics.barcode.qr import QrCodeWidget
from reportlab.graphics.shapes import Drawing
from reportlab.lib.colors import Color, black, white
from reportlab.lib.units import mm
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas as rl_canvas

from ..design.compiler import FOOTER_H, QR_SERIAL_H, compile_layout, has_errors, zones
from ..design.model import FONT_SCALES, FRAME_WIDTHS, SHEET_COLORS, id_grid_title, info_label, normalize_design, stamp_label, version_title
from .text import FONT_BOLD, FONT_REGULAR, FONT_SEMIBOLD, draw, has_arabic, register_fonts, width, wrap

INK = Color(0.10, 0.10, 0.12)
OUTLINE = Color(0.20, 0.20, 0.22)
LABEL_GREY = Color(0.66, 0.66, 0.68)
FRAME = Color(0.55, 0.57, 0.60)
MUTED = Color(0.35, 0.36, 0.40)

QR_PREFIX = "UOMR"


class SheetRenderError(ValueError):
    pass


def qr_payload(layout_id: str, serial: int) -> str:
    """QR content: ``UOMR|1|<layout_id>|<serial>``; serial 0 = master copy."""
    return f"{QR_PREFIX}|1|{layout_id}|{serial}"


def parse_qr_payload(text: str) -> dict | None:
    parts = (text or "").strip().split("|")
    if len(parts) != 4 or parts[0] != QR_PREFIX or parts[1] != "1":
        return None
    try:
        return {"layout_id": parts[2], "serial": int(parts[3])}
    except ValueError:
        return None


class _Page:
    """Millimetre, top-left-origin drawing helpers over a ReportLab canvas."""

    def __init__(self, c: rl_canvas.Canvas, page_h_mm: float) -> None:
        self.c = c
        self.H = page_h_mm

    def X(self, x: float) -> float:
        return x * mm

    def Y(self, y: float) -> float:
        return (self.H - y) * mm

    def rect(self, x, y, w, h, stroke=1, fill=0, radius=0.0):
        if radius:
            self.c.roundRect(self.X(x), self.Y(y + h), w * mm, h * mm, radius * mm, stroke=stroke, fill=fill)
        else:
            self.c.rect(self.X(x), self.Y(y + h), w * mm, h * mm, stroke=stroke, fill=fill)

    def text(self, s, x, y_baseline, font, size, align="left"):
        draw(self.c, s, self.X(x), self.Y(y_baseline), font, size, align)

    def text_mid(self, s, x, y_center, font, size, align="left"):
        """Draw text vertically centred on ``y_center`` (approximate cap-height centring)."""
        self.text(s, x, y_center + size * 0.352778 * 0.34, font, size, align)


# --------------------------------------------------------------------- parts
def _fiducials(p: _Page, layout: dict) -> None:
    s = layout["fiducials"]["size"]
    c = p.c
    for m in layout["fiducials"]["markers"]:
        x, y = m["cx"] - s / 2, m["cy"] - s / 2
        c.setFillColor(black)
        p.rect(x, y, s, s, stroke=0, fill=1)
        if m["kind"] == "bullseye":
            c.setFillColor(white)
            p.rect(m["cx"] - s * 0.3, m["cy"] - s * 0.3, s * 0.6, s * 0.6, stroke=0, fill=1)
            c.setFillColor(black)
            p.rect(m["cx"] - s * 0.15, m["cy"] - s * 0.15, s * 0.3, s * 0.3, stroke=0, fill=1)


def _header(p: _Page, design: dict, profile: dict, logo_path: Path | None) -> None:
    hd = design["header"]
    if not hd["enabled"]:
        return
    x, y, w, h = zones(design)["header"]
    rtl = hd["direction"] == "rtl"
    c = p.c
    theme = _theme(design)
    if theme in ("modern", "bold"):
        # A very light band behind the header (far lighter than any mark).
        c.setFillColor(_tint(_accent(design), 0.93 if theme == "modern" else 0.88))
        p.rect(x, y, w, h, stroke=0, fill=1, radius=2.5 if design["style"]["rounded"] else 0.0)
    logo_w = 0.0
    if hd["show_logo"] and logo_path and Path(logo_path).exists():
        size = h - 2
        try:
            img = ImageReader(str(logo_path))
            iw, ih = img.getSize()
            lw = min(size * iw / ih, size * 1.6)
            lh = lw * ih / iw
            sides = {"start": ["start"], "end": ["end"], "both": ["start", "end"]}[hd["logo_side"]]
            for side in sides:
                at_right = (side == "start") == rtl
                lx = x + w - lw if at_right else x
                c.drawImage(img, p.X(lx), p.Y(y + 1 + (size + lh) / 2), lw * mm, lh * mm, mask="auto", preserveAspectRatio=True)
            logo_w = lw + 3
        except Exception as exc:  # unreadable image should not block printing
            raise SheetRenderError(f"Logo image could not be read: {exc}") from exc

    lang = design["language"]
    lines: list[tuple[str, str, float]] = []
    if hd["show_university"] and profile.get("university_name"):
        lines.append((profile["university_name"], FONT_BOLD, 13))
    if hd["show_university_alt"] and profile.get("university_name_alt"):
        lines.append((profile["university_name_alt"], FONT_SEMIBOLD, 10))
    org = " — ".join(
        v for v in (
            profile.get("college_name") if hd["show_college"] else "",
            profile.get("department_name") if hd["show_department"] else "",
        ) if v
    )
    if org:
        lines.append((org, FONT_REGULAR, 9.5))
    if hd["show_faculty"] and profile.get("faculty_info"):
        lines.append((profile["faculty_info"], FONT_REGULAR, 8.5))
    if hd["show_exam_header"] and profile.get("exam_header"):
        lines.append((profile["exam_header"], FONT_SEMIBOLD, 9))
    if hd["exam_title"]:
        lines.append((hd["exam_title"], FONT_BOLD, 11.5))
    meta = []
    if hd["academic_year"]:
        meta.append(_bi(lang, "Academic Year", "العام الدراسي") + ": " + hd["academic_year"])
    if hd["exam_date"]:
        meta.append(_bi(lang, "Date", "التاريخ") + ": " + hd["exam_date"])
    if meta:
        lines.append(("     ".join(meta), FONT_REGULAR, 8.5))

    if lines:
        avail_w = (w - 2 * logo_w if hd["logo_side"] == "both" else w - logo_w) * mm
        # Scale fonts down uniformly if the block is too tall or a line too wide.
        lines = [(t_, f_, sz_ * _fs(design)) for t_, f_, sz_ in lines]
        total = sum(sz * 1.25 for _, _, sz in lines) * 0.352778
        scale = min(1.0, (h - 2) / total) if total else 1.0
        for s, f, sz in lines:
            wpt = width(s, f, sz * scale)
            if wpt > avail_w:
                scale = min(scale, scale * avail_w / wpt)
        if hd["logo_side"] == "both" or not logo_w:
            cx = x + w / 2
        else:
            cx = x + (w - logo_w) / 2 if rtl else x + logo_w + (w - logo_w) / 2
        total = sum(sz * scale * 1.25 for _, _, sz in lines) * 0.352778
        cy = y + (h - total) / 2
        # Text block alignment: centre, or the start/end side of the reading direction.
        align = hd["text_align"]
        left_side = logo_w if (hd["show_logo"] and logo_w and (hd["logo_side"] == "both" or ((hd["logo_side"] == "start") != rtl))) else 0.0
        right_side = logo_w if (hd["show_logo"] and logo_w and (hd["logo_side"] == "both" or ((hd["logo_side"] == "start") == rtl))) else 0.0
        if align == "center":
            ax, anchor = cx, "center"
        elif (align == "start") == rtl:  # right side
            ax, anchor = x + w - right_side, "right"
        else:
            ax, anchor = x + left_side, "left"
        for i, (s, f, sz) in enumerate(lines):
            # The first line (the university) takes the look's colour.
            c.setFillColor(_title_ink(design) if i == 0 else INK)
            sz *= scale
            cy += sz * 1.25 * 0.352778
            p.text(s, ax, cy - sz * 0.3 * 0.352778, f, sz, anchor)
    ry = y + h + 1
    if theme == "classic":
        c.setStrokeColor(FRAME)
        c.setLineWidth(0.6)
        c.line(p.X(x), p.Y(ry), p.X(x + w), p.Y(ry))
    elif theme == "elegant":
        c.setStrokeColor(_accent(design))
        c.setLineWidth(0.8)
        c.line(p.X(x), p.Y(ry - 0.4), p.X(x + w), p.Y(ry - 0.4))
        c.setLineWidth(0.3)
        c.line(p.X(x), p.Y(ry + 0.4), p.X(x + w), p.Y(ry + 0.4))
    elif theme == "bold":
        c.setStrokeColor(_accent(design))
        c.setLineWidth(2.2)
        c.line(p.X(x), p.Y(ry), p.X(x + w), p.Y(ry))
    elif theme == "minimal":
        c.setStrokeColor(_accent(design))
        c.setLineWidth(1.4)
        c.line(p.X(x + w / 2 - 12), p.Y(ry), p.X(x + w / 2 + 12), p.Y(ry))
    else:  # modern
        c.setStrokeColor(_accent(design))
        c.setLineWidth(0.9)
        c.line(p.X(x), p.Y(ry), p.X(x + w), p.Y(ry))


def _bi(lang: str, en: str, ar: str) -> str:
    return en if lang == "en" else ar if lang == "ar" else f"{ar} / {en}"


def _fs(design: dict) -> float:
    return FONT_SCALES[design["style"]["font_size"]]


def _accent(design: dict) -> Color:
    """The look's colour; the classic look keeps the original greys."""
    return Color(*SHEET_COLORS[design["style"]["color"]])


def _tint(c: Color, k: float) -> Color:
    """``c`` mixed with white (k = share of white): light fills stay far below
    the darkness the reader treats as a mark."""
    return Color(c.red + (1 - c.red) * k, c.green + (1 - c.green) * k, c.blue + (1 - c.blue) * k)


def _theme(design: dict) -> str:
    return design["style"]["theme"]


def _title_ink(design: dict) -> Color:
    return INK if _theme(design) == "classic" else _accent(design)


def _frame(p: _Page, design: dict, x: float, y: float, w: float, h: float, radius: float = 1.5, force: bool = False) -> None:
    """Block frame honouring the sheet style (look, colour, on/off, thickness, rounded)."""
    st = design["style"]
    if not st["frames"] and not force:
        return
    theme = st["theme"]
    lw = FRAME_WIDTHS[st["frame_width"]] * (0.8 if force else 1.0)
    rad = radius if st["rounded"] else 0.0
    c = p.c
    if theme == "classic":
        c.setStrokeColor(FRAME)
        c.setLineWidth(lw)
        p.rect(x, y, w, h, radius=rad)
    elif theme == "modern":
        c.setStrokeColor(_tint(_accent(design), 0.35))
        c.setLineWidth(lw)
        p.rect(x, y, w, h, radius=rad * 1.6)
    elif theme == "elegant":
        c.setStrokeColor(_accent(design))
        c.setLineWidth(lw)
        p.rect(x, y, w, h, radius=rad)
        if w > 4 and h > 4:  # a fine second line just inside
            c.setLineWidth(max(0.2, lw * 0.45))
            p.rect(x + 0.7, y + 0.7, w - 1.4, h - 1.4, radius=max(0.0, rad - 0.5))
    elif theme == "minimal":
        # No boxes: a rule under each block (writing boxes keep a base line).
        c.setStrokeColor(_accent(design) if not force else FRAME)
        c.setLineWidth(lw)
        c.line(p.X(x), p.Y(y + h), p.X(x + w), p.Y(y + h))
        if not force:
            c.setLineWidth(lw * 2.2)
            c.line(p.X(x), p.Y(y), p.X(x + min(w, 14)), p.Y(y))
    else:  # bold
        c.setStrokeColor(_accent(design))
        c.setLineWidth(lw * 1.8)
        p.rect(x, y, w, h, radius=rad)


# Info fields filled in on a personal sheet, and the student's key for each.
PERSONAL_FIELDS = {"student_name": "full_name", "department": "department", "stage": "stage", "section": "section"}


def _info_field(p: _Page, block: dict, design: dict, student: dict | None = None) -> None:
    rtl = design["header"]["direction"] == "rtl"
    c = p.c
    # The writing box is always drawn (students need it), only styled.
    _frame(p, design, block["x"], block["y"], block["w"], block["h"], 1.2, force=True)
    label = info_label(block, design["language"])
    size = min(6.8 * _fs(design), block["h"] * 0.75)
    c.setFillColor(MUTED)
    if rtl or (has_arabic(label) and design["language"] == "ar"):
        p.text(label, block["x"] + block["w"] - 1.5, block["y"] + 1.2 + size * 0.352778, FONT_SEMIBOLD, size, "right")
    else:
        p.text(label, block["x"] + 1.5, block["y"] + 1.2 + size * 0.352778, FONT_SEMIBOLD, size, "left")
    value = str((student or {}).get(PERSONAL_FIELDS.get(block.get("key", ""), ""), "") or "").strip()
    if value:
        # Printed where the student would write, under the label.
        top = block["y"] + 1.2 + size * 0.352778 + 0.6
        room = block["y"] + block["h"] - top
        vs = min(10.0, max(5.0, room / 0.352778 * 0.72))
        while vs > 5.0 and width(value, FONT_BOLD, vs) > (block["w"] - 4) * mm:
            vs -= 0.25
        c.setFillColor(INK)
        p.text_mid(value, block["x"] + block["w"] / 2, top + room / 2, FONT_BOLD, vs, "center")


def personal_id(student: dict, digits: int) -> str:
    """The student's number as the ID grid's digits (leading zeros added;
    the reader matches numbers with or without them)."""
    num = re.sub(r"\s+", "", str(student.get("student_number", "")))
    if not num.isdigit():
        raise SheetRenderError(f"Student number '{num}' is not only digits")
    if len(num) > digits:
        raise SheetRenderError(f"Student number '{num}' is longer than the sheet's {digits}-digit ID grid")
    return num.zfill(digits)


def _bubble(p: _Page, cx: float, cy: float, r: float, label: str) -> None:
    c = p.c
    c.setStrokeColor(OUTLINE)
    c.setLineWidth(max(0.35, min(0.6, r * 0.25)))
    c.circle(p.X(cx), p.Y(cy), r * mm, stroke=1, fill=0)
    if label:
        c.setFillColor(LABEL_GREY)
        size = r * 2 * 1.45
        p.text_mid(label, cx, cy, FONT_REGULAR, size, "center")


def _answers(p: _Page, layout: dict, block: dict, design: dict) -> None:
    c = p.c
    rect = next(r for r in layout["blocks"] if r["id"] == block["id"])
    _frame(p, design, rect["x"], rect["y"], rect["w"], rect["h"])
    meta = next(a for a in layout["answer_blocks"] if a["id"] == block["id"])
    inside = meta["label_style"] == "inside"
    if meta.get("title"):
        c.setFillColor(_title_ink(design))
        tx, ty = meta["title_anchor"]
        size = 8.5 * _fs(design)
        while size > 5.5 and width(meta["title"], FONT_BOLD, size) > (rect["w"] - 4) * mm:
            size -= 0.25
        p.text_mid(meta["title"], tx, ty, FONT_BOLD, size, "center")
    for q in layout["answers"]:
        if q["block"] != block["id"]:
            continue
        r = q["options"][0]["r"]
        num_size = max(5.5, min(8.5, r * 2 * 1.75)) * _fs(design)
        c.setFillColor(INK)
        ax, ay = q["number_anchor"]
        p.text_mid(str(q["question"]), ax, ay, FONT_BOLD, num_size, q["number_align"])
        for o in q["options"]:
            _bubble(p, o["cx"], o["cy"], o["r"], o["label"] if inside else "")
    if not inside:
        c.setFillColor(INK)
        for hl in meta["header_labels"]:
            p.text_mid(hl["label"], hl["x"], hl["y"], FONT_BOLD, 7.5, "center")


def _id_grid(p: _Page, layout: dict, block: dict, design: dict, student: dict | None = None) -> None:
    c = p.c
    field = next(f for f in layout["id_fields"] if f["block"] == block["id"])
    rect = next(r for r in layout["blocks"] if r["id"] == block["id"])
    _frame(p, design, rect["x"], rect["y"], rect["w"], rect["h"])
    title = id_grid_title(block, design["language"])
    tsize = 7.0
    while tsize > 4.5 and width(title, FONT_SEMIBOLD, tsize) > (rect["w"] - 2) * mm:
        tsize -= 0.25
    c.setFillColor(_title_ink(design))
    tx, ty = field["title_anchor"]
    p.text_mid(title, tx, ty, FONT_SEMIBOLD, tsize, "center")
    filled = personal_id(student, len(field["columns"])) if student and field["kind"] == "student_id" else ""
    for j, col in enumerate(field["columns"]):
        if "write_box" in col:
            bx, by, bw, bh = col["write_box"]
            c.setStrokeColor(FRAME)
            c.setLineWidth(0.5)
            p.rect(bx, by, bw, bh, radius=0.8 if design["style"]["rounded"] else 0.0)
            if filled:
                c.setFillColor(INK)
                p.text_mid(filled[j], bx + bw / 2, by + bh / 2, FONT_BOLD, min(9.0, bh / 0.352778 * 0.7), "center")
        for o in col["options"]:
            _bubble(p, o["cx"], o["cy"], o["r"], o["value"])
            if filled and o["value"] == filled[j]:
                # Shaded like a student's mark, so the reader identifies the sheet.
                c.setFillColor(INK)
                c.circle(p.X(o["cx"]), p.Y(o["cy"]), o["r"] * mm, stroke=0, fill=1)


def _qr(p: _Page, layout: dict, block: dict, payload: str, serial: int) -> None:
    q = layout["qr"]
    size = q["size"]
    widget = QrCodeWidget(payload, barLevel="M", barBorder=1)
    bx0, by0, bx1, by1 = widget.getBounds()
    bw, bh = bx1 - bx0, by1 - by0
    d = Drawing(size * mm, size * mm, transform=[size * mm / bw, 0, 0, size * mm / bh, 0, 0])
    d.add(widget)
    renderPDF.draw(d, p.c, p.X(q["x"]), p.Y(q["y"] + size))
    if block["show_serial"]:
        p.c.setFillColor(MUTED)
        label = f"#{serial:06d}" if serial else "MASTER"
        p.text_mid(f"{label} · {layout['layout_id']}", q["x"] + size / 2, q["y"] + size + QR_SERIAL_H / 2, FONT_REGULAR, 6, "center")


def _version_grid(p: _Page, layout: dict, block: dict, design: dict, version: str = "") -> None:
    """Version bubbles; with ``version`` printed already shaded (read like a
    student's mark) and named in the title, e.g. "النموذج: B"."""
    vf = layout["version_field"]
    rect = next(r for r in layout["blocks"] if r["id"] == block["id"])
    _frame(p, design, rect["x"], rect["y"], rect["w"], rect["h"])
    p.c.setFillColor(_title_ink(design))
    tx, ty = vf["title_anchor"]
    title = version_title(design["language"]) + (f": {version}" if version else "")
    p.text_mid(title, tx, ty, FONT_BOLD if version else FONT_SEMIBOLD, 7.5 if version else 7.0, "center")
    for o in vf["options"]:
        _bubble(p, o["cx"], o["cy"], o["r"], o["value"])
        if o["value"] == version:
            p.c.setFillColor(INK)
            p.c.circle(p.X(o["cx"]), p.Y(o["cy"]), o["r"] * mm, stroke=0, fill=1)


def _stamp(p: _Page, block: dict, design: dict) -> None:
    """Empty, dashed box with a caption: where the committee/department stamps."""
    c = p.c
    x, y, w, h = block["x"], block["y"], block["w"], block["h"]
    c.saveState()
    c.setStrokeColor(FRAME)
    c.setLineWidth(0.5)
    c.setDash(2.2, 1.6)
    p.rect(x, y, w, h, radius=2.0 if design["style"]["rounded"] else 0.0)
    c.restoreState()
    label = stamp_label(block, design["language"])
    size = 7.0
    while size > 4.5 and width(label, FONT_SEMIBOLD, size) > (w - 3) * mm:
        size -= 0.25
    c.setFillColor(MUTED)
    p.text_mid(label, x + w / 2, y + 3.2, FONT_SEMIBOLD, size, "center")


def _text_block(p: _Page, block: dict, design: dict) -> None:
    c = p.c
    x, y, w, h = block["x"], block["y"], block["w"], block["h"]
    _frame(p, design, x, y, w, h, 1.2)
    big = block["show_marking_example"] and h >= 22
    example_h = 10.5 if big else 6.0 if block["show_marking_example"] and h >= 14 else 0.0
    avail_h = h - 2 - example_h
    size = block["font_size"] * _fs(design)
    while True:
        lines = wrap(block["text"], FONT_REGULAR, size, (w - 3) * mm)
        if len(lines) * size * 1.3 * 0.352778 <= avail_h or size <= 4.5:
            break
        size -= 0.25
    c.setFillColor(INK)
    ly = y + 1 + size * 0.352778
    for line in lines:
        if ly > y + 1 + avail_h + 0.1:
            break
        if has_arabic(line):
            p.text(line, x + w - 1.5, ly, FONT_REGULAR, size, "right")
        else:
            p.text(line, x + 1.5, ly, FONT_REGULAR, size, "left")
        ly += size * 1.3 * 0.352778
    if big:
        _marking_guide(p, x + 1.5, y + h - example_h - 0.5, w - 3, example_h, design["language"])
    elif example_h:
        _marking_example(p, x + 1.5, y + h - example_h / 2 - 0.5, w - 3, design["language"])


def _mark_symbol(p: _Page, kind: str, cx: float, cy: float, r: float) -> None:
    c = p.c
    c.setStrokeColor(OUTLINE)
    c.setFillColor(INK)
    c.setLineWidth(0.45)
    c.circle(p.X(cx), p.Y(cy), r * mm, stroke=1, fill=1 if kind == "full" else 0)
    k = r / 1.7
    if kind == "tick":
        c.line(p.X(cx - 1.0 * k), p.Y(cy), p.X(cx - 0.3 * k), p.Y(cy + 0.8 * k))
        c.line(p.X(cx - 0.3 * k), p.Y(cy + 0.8 * k), p.X(cx + 1.1 * k), p.Y(cy - 1.0 * k))
    elif kind == "cross":
        c.line(p.X(cx - k), p.Y(cy - k), p.X(cx + k), p.Y(cy + k))
        c.line(p.X(cx - k), p.Y(cy + k), p.X(cx + k), p.Y(cy - k))
    elif kind == "half":
        path = c.beginPath()
        path.moveTo(p.X(cx), p.Y(cy - r))
        path.arcTo(p.X(cx - r), p.Y(cy + r), p.X(cx + r), p.Y(cy - r), startAng=90, extent=180)
        path.close()
        c.drawPath(path, stroke=0, fill=1)
    elif kind == "dot":
        c.circle(p.X(cx), p.Y(cy), 0.5 * k * mm, stroke=0, fill=1)
    elif kind == "over":  # scribble going outside the circle
        c.setLineWidth(0.9)
        c.ellipse(p.X(cx - r * 1.35), p.Y(cy - r * 0.8), p.X(cx + r * 1.35), p.Y(cy + r * 0.8), stroke=1, fill=0)


def _marking_guide(p: _Page, x: float, y: float, w: float, h: float, lang: str) -> None:
    """How to shade: the correct mark and the common wrong ones, each with a
    caption underneath (Arabic, English or both)."""
    ar = lang != "en"
    items = [
        ("full", "صحيح", "Correct", True),
        ("tick", "علامة صح", "Tick", False),
        ("cross", "علامة ×", "Cross", False),
        ("half", "تظليل ناقص", "Half", False),
        ("dot", "نقطة", "Dot", False),
        ("over", "خارج الدائرة", "Outside", False),
    ]
    r = 1.8
    cap = 5.6
    slots = [max(2 * r, width(a if ar else e, FONT_SEMIBOLD, cap) / mm) + 2.6 for _, a, e, _ in items]
    total = sum(slots) + 4
    scale = min(1.0, w / total)
    c = p.c
    cy = y + 1.2 + r
    cap_y = cy + r + 2.4
    pos = x + w if ar else x  # Arabic: right to left
    for i, ((kind, a, e, good), sw) in enumerate(zip(items, slots)):
        sw *= scale
        if i == 1:
            pos += -4 * scale if ar else 4 * scale  # gap between correct and wrong groups
        cx = pos - sw / 2 if ar else pos + sw / 2
        _mark_symbol(p, kind, cx, cy, r)
        c.setFillColor(Color(0.13, 0.45, 0.25) if good else Color(0.65, 0.12, 0.12))
        p.text(a if ar else e, cx, cap_y, FONT_SEMIBOLD, cap, "center")
        pos += -sw if ar else sw


def _marking_example(p: _Page, x: float, cy: float, w: float, lang: str) -> None:
    """Correct vs. incorrect marking illustration."""
    c = p.c
    r = 1.7
    ok, bad = _bi(lang, "Correct", "صحيح"), _bi(lang, "Wrong", "خطأ")
    c.setFillColor(INK)
    c.setStrokeColor(OUTLINE)
    c.setLineWidth(0.4)
    cur = x
    p.text_mid(ok, cur, cy, FONT_SEMIBOLD, 6.5, "left")
    cur += width(ok, FONT_SEMIBOLD, 6.5) / mm + 2 + r
    c.circle(p.X(cur), p.Y(cy), r * mm, stroke=1, fill=1)
    cur += r + 5
    p.text_mid(bad, cur, cy, FONT_SEMIBOLD, 6.5, "left")
    cur += width(bad, FONT_SEMIBOLD, 6.5) / mm + 2 + r
    for kind in ("tick", "cross", "half", "dot"):
        c.circle(p.X(cur), p.Y(cy), r * mm, stroke=1, fill=0)
        if kind == "tick":
            c.line(p.X(cur - 1.0), p.Y(cy), p.X(cur - 0.3), p.Y(cy + 0.8))
            c.line(p.X(cur - 0.3), p.Y(cy + 0.8), p.X(cur + 1.1), p.Y(cy - 1.0))
        elif kind == "cross":
            c.line(p.X(cur - 1), p.Y(cy - 1), p.X(cur + 1), p.Y(cy + 1))
            c.line(p.X(cur - 1), p.Y(cy + 1), p.X(cur + 1), p.Y(cy - 1))
        elif kind == "half":
            path = c.beginPath()
            path.moveTo(p.X(cur), p.Y(cy - r))
            path.arcTo(p.X(cur - r), p.Y(cy + r), p.X(cur + r), p.Y(cy - r), startAng=90, extent=180)
            path.close()
            c.drawPath(path, stroke=0, fill=1)
        else:
            c.circle(p.X(cur), p.Y(cy), 0.5 * mm, stroke=0, fill=1)
        cur += 2 * r + 2
        if cur > x + w:
            break


def _footer(p: _Page, design: dict, layout: dict, profile: dict) -> None:
    ft = design["footer"]
    if not ft["enabled"]:
        return
    x, y, w, h = zones(design)["footer"]
    c = p.c
    c.setStrokeColor(FRAME if _theme(design) == "classic" else _tint(_accent(design), 0.3))
    c.setLineWidth(0.4)
    c.line(p.X(x), p.Y(y + 0.5), p.X(x + w), p.Y(y + 0.5))
    c.setFillColor(MUTED)
    parts = [v for v in (ft["text"], profile.get("contact_info") if ft["show_contact"] else "") if v]
    if parts:
        p.text_mid("  ·  ".join(parts), x + w / 2, y + h / 2 + 0.5, FONT_REGULAR, 6.5, "center")
    if ft["show_layout_id"]:
        p.text_mid(f"UniOMR · {layout['layout_id']}", x + w, y + h / 2 + 0.5, FONT_REGULAR, 5.5, "right")


# --------------------------------------------------------------------- entry
def draw_sheet(c: rl_canvas.Canvas, design: dict, layout: dict, profile: dict, logo_path: Path | None, serial: int = 0,
               version: str = "", student: dict | None = None) -> None:
    W, H = layout["page"]["width"], layout["page"]["height"]
    c.setPageSize((W * mm, H * mm))
    p = _Page(c, H)
    _fiducials(p, layout)
    _header(p, design, profile, logo_path)
    for b in design["blocks"]:
        t = b["type"]
        if t == "info_field":
            _info_field(p, b, design, student)
        elif t == "answers":
            _answers(p, layout, b, design)
        elif t == "id_grid":
            _id_grid(p, layout, b, design, student)
        elif t == "qr":
            _qr(p, layout, b, qr_payload(layout["layout_id"], serial), serial)
        elif t == "text":
            _text_block(p, b, design)
        elif t == "version_grid":
            _version_grid(p, layout, b, design, version)
        elif t == "stamp":
            _stamp(p, b, design)
    _footer(p, design, layout, profile)


def render_pdf(
    design: dict,
    profile: dict | None = None,
    logo_path: Path | None = None,
    copies: int = 1,
    serial_start: int = 0,
    template: dict | None = None,
    allow_errors: bool = False,
    version: str = "",
    students: list[dict] | None = None,
) -> tuple[bytes, dict]:
    """Render ``copies`` pages and return ``(pdf_bytes, layout)``.

    ``serial_start`` 0 renders master copies (serial 0 on every page, suitable
    for photocopying); otherwise pages are numbered serial_start, +1, ...

    ``version`` (sheets with an exam-form field): "" leaves the bubbles for the
    student; "A".."D" prints that version already shaded and named; "alternate"
    prints A, B, A, B, ... (for neighbouring seats).

    ``students`` (personal sheets): one page per student instead of
    ``copies``, with the name and other details printed in the matching
    fields and the student number already shaded in the ID grid.
    """
    register_fonts()
    design = normalize_design(design)
    layout, issues = compile_layout(design, template)
    if has_errors(issues) and not allow_errors:
        msgs = "; ".join(i["message"] for i in issues if i["level"] == "error")
        raise SheetRenderError(f"Sheet design has errors: {msgs}")
    if students is not None:
        if not students:
            raise SheetRenderError("No students to print personal sheets for")
        if not any(f["kind"] == "student_id" for f in layout["id_fields"]):
            raise SheetRenderError("Personal sheets need a student ID grid on the sheet")
        digits = len(next(f for f in layout["id_fields"] if f["kind"] == "student_id")["columns"])
        for st in students:  # check every number before drawing anything
            personal_id(st, digits)
        copies = len(students)
    if copies < 1 or copies > 5000:
        raise SheetRenderError("Copies must be between 1 and 5000")
    buf = io.BytesIO()
    c = rl_canvas.Canvas(buf, pageCompression=1)
    title = design["header"]["exam_title"] or "UniOMR answer sheet"
    c.setTitle(title)
    c.setAuthor((profile or {}).get("university_name") or "UniOMR")
    c.setCreator("UniOMR")
    c.setSubject(f"layout {layout['layout_id']}")
    letters = [o["value"] for o in (layout.get("version_field") or {}).get("options", [])]
    if version and not letters:
        raise SheetRenderError("This sheet has no exam-form (version) field")
    if version and version != "alternate" and version not in letters:
        raise SheetRenderError(f"This sheet has no version {version}")
    for i in range(copies):
        serial = serial_start + i if serial_start else 0
        v = letters[i % len(letters)] if version == "alternate" else version
        draw_sheet(c, design, layout, profile or {}, logo_path, serial, v, students[i] if students else None)
        c.showPage()
    c.save()
    return buf.getvalue(), layout


def render_preview_png(design: dict, profile: dict | None, logo_path: Path | None, dpi: int = 110) -> tuple[bytes, dict, list[dict[str, Any]]]:
    """Render one page to PNG for the live designer preview (errors allowed)."""
    from .raster import render_page

    design = normalize_design(design)
    _, issues = compile_layout(design)
    pdf, layout = render_pdf(design, profile, logo_path, allow_errors=True)
    img = render_page(pdf, 0, dpi)
    out = io.BytesIO()
    img.save(out, format="PNG", optimize=False)
    return out.getvalue(), layout, issues
