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
    level = 70 if spec.style == "pencil" else 25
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
) -> np.ndarray:
    rng = np.random.default_rng(seed)
    out = img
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
