"""Synthetic scanned-sheet generator for validating the recognition engine.

Renders a real sheet PDF, rasterises it, draws pencil/pen marks at exact
layout coordinates, then applies scanner-like degradations: rotation, scale
(resolution), translation, perspective skew, lighting gradient, noise, blur
and JPEG compression. Ground truth is returned with the image.
"""

from __future__ import annotations

from dataclasses import dataclass, field

import cv2
import numpy as np

from ..pdf.renderer import render_pdf


@dataclass
class MarkSpec:
    answers: dict[int, str] = field(default_factory=dict)  # question -> canonical letters, e.g. "B" or "AC"
    erased: dict[int, str] = field(default_factory=dict)  # question -> labels with erasure residue
    partial: dict[int, str] = field(default_factory=dict)  # question -> labels filled ~55%
    faint: dict[int, str] = field(default_factory=dict)  # question -> very light pencil (ambiguous darkness)
    ids: dict[str, str] = field(default_factory=dict)  # kind -> digits
    version: str = ""  # exam form letter (A-D) bubbled in the version field
    style: str = "pencil"  # pencil | pen


def rasterise(pdf: bytes, dpi: int, page: int = 0) -> np.ndarray:
    from ..pdf.raster import render_gray

    return render_gray(pdf, page, dpi)


def _blob(img: np.ndarray, cx: float, cy: float, r: float, level: int, coverage: float, rng: np.random.Generator) -> None:
    """Hand-drawn-ish filled mark: jittered ellipse with texture."""
    rx = r * coverage * rng.uniform(0.92, 1.05)
    ry = r * coverage * rng.uniform(0.88, 1.02)
    ox, oy = rng.normal(0, r * 0.06, 2)
    pad = int(r * 1.5) + 2
    x0, y0 = max(0, int(cx) - pad), max(0, int(cy) - pad)
    roi = img[y0 : int(cy) + pad, x0 : int(cx) + pad]
    mask = np.zeros(roi.shape, np.uint8)
    cv2.ellipse(mask, (int(round(cx + ox)) - x0, int(round(cy + oy)) - y0), (max(1, int(rx)), max(1, int(ry))), rng.uniform(0, 180), 0, 360, 255, -1)
    sel = mask > 0
    texture = rng.normal(level, 18, int(sel.sum()))
    roi[sel] = np.minimum(roi[sel], np.clip(texture, 0, 255)).astype(np.uint8)


def _partial(img, cx, cy, r, level, rng):
    """Half-filled bubble (a lazy or interrupted mark)."""
    mask = np.zeros(img.shape, np.uint8)
    cv2.ellipse(mask, (int(cx), int(cy)), (int(r * 0.85), int(r * 0.85)), 0, 90, 270, 255, -1)
    sel = mask > 0
    img[sel] = np.minimum(img[sel], np.clip(rng.normal(level, 15, int(sel.sum())), 0, 255)).astype(np.uint8)


def apply_marks(img: np.ndarray, layout: dict, spec: MarkSpec, dpi: int, seed: int = 0) -> np.ndarray:
    rng = np.random.default_rng(seed)
    out = img.copy()
    s = dpi / 25.4
    # pencil ~70, pen ~25, light (a faint HB pencil or a weak scanner) ~165
    level = {"pencil": 70, "pen": 25, "light": 165}.get(spec.style, 70)
    q_by_no = {q["question"]: q for q in layout["answers"]}

    def opt(q, letter):
        # Specs use canonical letters A-E (option index), like answer keys.
        return q_by_no[q]["options"]["ABCDE".index(letter)]

    for q, labels in spec.answers.items():
        for lab in labels:
            o = opt(q, lab)
            _blob(out, o["cx"] * s, o["cy"] * s, o["r"] * s, level, rng.uniform(0.85, 1.0), rng)
    for q, labels in spec.erased.items():
        for lab in labels:
            o = opt(q, lab)
            # Erasure residue: faint, patchy graphite.
            _blob(out, o["cx"] * s, o["cy"] * s, o["r"] * s, 200, 0.9, rng)
    for q, labels in spec.partial.items():
        for lab in labels:
            o = opt(q, lab)
            _partial(out, o["cx"] * s, o["cy"] * s, o["r"] * s, level, rng)
    for q, labels in spec.faint.items():
        for lab in labels:
            o = opt(q, lab)
            _blob(out, o["cx"] * s, o["cy"] * s, o["r"] * s, 156, 0.95, rng)
    for f in layout["id_fields"]:
        digits = spec.ids.get(f["kind"], "")
        for col, ch in zip(f["columns"], digits):
            o = next(o for o in col["options"] if o["value"] == ch)
            _blob(out, o["cx"] * s, o["cy"] * s, o["r"] * s, level, rng.uniform(0.85, 1.0), rng)
    vf = layout.get("version_field")
    if vf and spec.version:
        for o in vf["options"]:
            if o["value"] in spec.version:
                _blob(out, o["cx"] * s, o["cy"] * s, o["r"] * s, level, rng.uniform(0.85, 1.0), rng)
    return out


def degrade(
    img: np.ndarray,
    rotate_deg: float = 0.0,
    scale: float = 1.0,
    shift: tuple[float, float] = (0, 0),
    pad: int = 0,
    perspective: float = 0.0,
    gradient: float = 0.0,
    noise: float = 0.0,
    blur: int = 0,
    jpeg_quality: int = 0,
    seed: int = 0,
    border: int = 0,
    crop: tuple[float, float, float, float] = (0, 0, 0, 0),
    photocopy: bool = False,
    dpi_scale: float = 1.0,
    stretch_y: float = 1.0,
) -> np.ndarray:
    """``border``: dark scanner-lid frame (px) around the page; ``crop``:
    fraction cut from (top, right, bottom, left); ``photocopy``: grey,
    contrasty copy with toner speckle; ``dpi_scale``: resample (e.g. 0.5)."""
    rng = np.random.default_rng(seed)
    out = img
    if dpi_scale != 1.0:
        out = cv2.resize(out, None, fx=dpi_scale, fy=dpi_scale, interpolation=cv2.INTER_AREA)
    if stretch_y != 1.0:  # uneven paper feed in a sheet-fed scanner
        out = cv2.resize(out, (out.shape[1], int(round(out.shape[0] * stretch_y))), interpolation=cv2.INTER_LINEAR)
    if photocopy:
        f = out.astype(np.float32)
        f = np.clip((f - 128) * 1.35 + 118, 0, 255) * 0.93
        speck = rng.random(f.shape) < 0.0015
        f[speck] = rng.uniform(0, 90, int(speck.sum()))
        out = cv2.GaussianBlur(f.astype(np.uint8), (3, 3), 0)
    if pad:
        out = cv2.copyMakeBorder(out, pad, pad, pad, pad, cv2.BORDER_CONSTANT, value=250)
    h, w = out.shape
    if rotate_deg in (90, 180, 270):
        out = np.ascontiguousarray(np.rot90(out, k=-int(rotate_deg) // 90))
        h, w = out.shape
    elif rotate_deg or scale != 1.0 or shift != (0, 0):
        M = cv2.getRotationMatrix2D((w / 2, h / 2), rotate_deg, scale)
        M[:, 2] += shift
        out = cv2.warpAffine(out, M, (w, h), flags=cv2.INTER_LINEAR, borderValue=245)
    if perspective:
        d = perspective * min(w, h)
        src = np.float32([[0, 0], [w, 0], [w, h], [0, h]])
        dst = np.float32([[d, 0], [w - d * 0.3, d * 0.5], [w, h], [0, h - d * 0.4]])
        out = cv2.warpPerspective(out, cv2.getPerspectiveTransform(src, dst), (w, h), borderValue=245)
    if gradient:
        g = np.linspace(1.0 - gradient, 1.0, w, dtype=np.float32)[None, :] * np.linspace(1.0, 1.0 - gradient / 2, h, dtype=np.float32)[:, None]
        out = np.clip(out.astype(np.float32) * g, 0, 255).astype(np.uint8)
    if noise:
        out = np.clip(out.astype(np.float32) + rng.normal(0, noise, out.shape), 0, 255).astype(np.uint8)
    if blur:
        out = cv2.GaussianBlur(out, (blur | 1, blur | 1), 0)
    if any(crop):
        h, w = out.shape
        t, r, b, left = crop
        out = np.ascontiguousarray(out[int(h * t): h - int(h * b), int(w * left): w - int(w * r)])
    if border:
        out = cv2.copyMakeBorder(out, border, border, border, border, cv2.BORDER_CONSTANT, value=25)
    if jpeg_quality:
        ok, buf = cv2.imencode(".jpg", out, [cv2.IMWRITE_JPEG_QUALITY, jpeg_quality])
        out = cv2.imdecode(buf, cv2.IMREAD_GRAYSCALE)
    return out


def random_spec(layout: dict, seed: int = 0, blank_rate: float = 0.1, student_id: str | None = None) -> MarkSpec:
    rng = np.random.default_rng(seed)
    spec = MarkSpec()
    for q in layout["answers"]:
        if rng.random() < blank_rate:
            continue
        spec.answers[q["question"]] = "ABCDE"[int(rng.integers(len(q["options"])))]
    for f in layout["id_fields"]:
        spec.ids[f["kind"]] = student_id if (student_id and f["kind"] == "student_id") else "".join(str(int(rng.integers(10))) for _ in range(f["digits"]))
    return spec


def make_scan(design: dict, spec: MarkSpec, dpi: int = 200, profile: dict | None = None, serial: int = 0, seed: int = 0, **degrade_kw):
    pdf, layout = render_pdf(design, profile or {}, None, copies=1, serial_start=serial)
    img = rasterise(pdf, dpi)
    img = apply_marks(img, layout, spec, dpi, seed)
    img = degrade(img, seed=seed, **degrade_kw)
    return img, layout


# ---------------------------------------------------------------------------
# "Foreign" sheets (not made by UniOMR) for testing imported layouts.
def make_foreign_sheet(dpi: int = 200, seed: int = 0, uneven: bool = False, sloppy: float = 0.0, sparse: bool = False) -> tuple[np.ndarray, dict]:
    """Draw a vendor-style answer sheet without UniOMR markers: text header,
    ruled boxes, 2 answer columns of 20 questions x 4 options with *dark*
    letters inside the bubbles, and an 8-digit ID grid. Returns the blank
    image and an imported design whose regions match it."""
    from PIL import Image, ImageDraw, ImageFont

    from ..paths import FONTS_DIR

    s = dpi / 25.4
    W, H = 210, 297
    img = Image.new("L", (int(W * s), int(H * s)), 255)
    dr = ImageDraw.Draw(img)
    f_big = ImageFont.truetype(str(FONTS_DIR / "IBMPlexSansArabic-Bold.ttf"), int(5 * s))
    f_txt = ImageFont.truetype(str(FONTS_DIR / "IBMPlexSansArabic-Regular.ttf"), int(2.6 * s))
    f_bub = ImageFont.truetype(str(FONTS_DIR / "IBMPlexSansArabic-Regular.ttf"), int(2.2 * s))
    rng = np.random.default_rng(seed)
    if sparse:
        # A minimal old form: one short title line, nothing else but bubbles.
        dr.text((70 * s, 20 * s), "ANSWER SHEET", font=f_big, fill=60)
    else:
        dr.text((20 * s, 12 * s), "GENERAL ANSWER SHEET  —  FORM 882-E", font=f_big, fill=0)
        for i, line in enumerate(["Name: ______________________________", "Course: ____________   Date: __________", "Use No. 2 pencil only. Erase cleanly."]):
            dr.text((20 * s, (26 + i * 6) * s), line, font=f_txt, fill=30)
        dr.rectangle([15 * s, 8 * s, 195 * s, 46 * s], outline=0, width=int(0.5 * s))
        # decorative texture lines that give the matcher distinctive structure
        for k in range(12):
            x = (150 + rng.integers(0, 40)) * s
            dr.line([x, (12 + k * 2.5) * s, x + 8 * s, (12 + k * 2.5) * s], fill=60, width=2)

    # uneven: an extra 2.6 mm gap after every 5 rows, as on many printed forms.
    def row_y(y0, i, pitch_y, gaps=True):
        return y0 + i * pitch_y + ((i // 5) * 2.6 if uneven and gaps else 0.0)

    def bubble_grid(x0, y0, rows, cols, pitch_x, pitch_y, labels, first=None):
        gaps = first is not None  # ID grids stay evenly spaced
        for i in range(rows):
            if first is not None:
                dr.text(((x0 - 9) * s, (row_y(y0, i, pitch_y, gaps) - 1.8) * s), f"{first + i:>2}", font=f_txt, fill=0)
            for j in range(cols):
                cx, cy = (x0 + j * pitch_x) * s, row_y(y0, i, pitch_y, gaps) * s
                r = 2.0 * s
                dr.ellipse([cx - r, cy - r, cx + r, cy + r], outline=40, width=max(1, int(0.25 * s)))
                lab = labels[j] if first is not None else str(i)
                tw = dr.textlength(lab, font=f_bub)
                dr.text((cx - tw / 2, cy - 1.6 * s), lab, font=f_bub, fill=90)  # darkish printed letters

    # answers: two columns of 20, bubble pitch 6 mm x 6.5 mm
    bubble_grid(30, 60, 20, 4, 6.0, 6.5, "ABCD", first=1)
    bubble_grid(95, 60, 20, 4, 6.0, 6.5, "ABCD", first=21)
    # ID grid: 8 digits x 10 rows
    dr.text((150 * s, 52 * s), "STUDENT ID", font=f_txt, fill=0)
    bubble_grid(150, 60, 10, 8, 5.5, 6.0, "")
    if not sparse:
        dr.rectangle([145 * s, 55 * s, 197 * s, 119 * s], outline=0, width=int(0.4 * s))
    gray = np.array(img)
    extra = (19 // 5) * 2.6 if uneven else 0.0  # added height of a 20-row block
    design = {
        "kind": "imported", "img_w": gray.shape[1], "img_h": gray.shape[0], "page_w": W, "page_h": H,
        "regions": [
            {"type": "answers", "x": 27.0, "y": 56.75, "w": 24.0, "h": 130.0 + extra, "first_question": 1, "count": 20, "options": 4},
            {"type": "answers", "x": 92.0, "y": 56.75, "w": 24.0, "h": 130.0 + extra, "first_question": 21, "count": 20, "options": 4},
            {"type": "id_grid", "x": 147.25, "y": 57.0, "w": 44.0, "h": 60.0, "digits": 8, "kind": "student_id"},
        ],
    }
    if sloppy:
        # Regions drawn by hand: shifted and slightly mis-sized.
        r2 = np.random.default_rng(seed + 99)
        for reg in design["regions"]:
            reg["x"] += float(r2.uniform(-sloppy, sloppy))
            reg["y"] += float(r2.uniform(-sloppy, sloppy))
            reg["w"] *= float(r2.uniform(0.96, 1.04))
            reg["h"] *= float(r2.uniform(0.97, 1.03))
    return gray, design


def foreign_truth_layout(design_exact: dict, uneven: bool = False) -> dict:
    """Layout with the true bubble positions (for marking synthetic scans)."""
    from ..design.imported import compile_imported

    layout = compile_imported({**design_exact, "image": design_exact.get("image") or "x"})[0]
    if uneven:  # mirror make_foreign_sheet(uneven=True): extra gap every 5 rows
        for q in layout["answers"]:
            i = (q["question"] - 1) % 20
            for o in q["options"]:
                o["cy"] = 60 + i * 6.5 + (i // 5) * 2.6
    return layout


def make_foreign_scan(blank: np.ndarray, layout: dict, spec: MarkSpec, dpi: int = 200, seed: int = 0, **degrade_kw) -> np.ndarray:
    img = apply_marks(blank, layout, spec, dpi, seed)
    return degrade(img, seed=seed, **degrade_kw)
