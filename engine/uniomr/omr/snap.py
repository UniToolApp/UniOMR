"""Snap user-drawn regions to the bubbles actually printed on a blank sheet.

A region drawn by hand over an existing sheet is never exact, and printed
bubble grids are often not evenly spaced (extra gaps every 5 questions,
different column spacing). Sampling an even grid then misses marks.

Algorithm (classical CV, no ML):
1. Ring-contrast response maps: for several candidate radii, convolve the
   blank sheet's darkness with a ring kernel minus inner/outer disc kernels;
   printed bubble outlines give strong peaks at their centres.
2. For every expected bubble (even grid inside the region), take the best
   peak within ±45 % of a cell, over all radii.
3. Regularise: bubbles in the same printed column share x and in the same row
   share y, so each column/row takes the median of its snapped centres; this
   corrects individual mis-snaps and keeps uneven spacing.
4. Quality = share of bubbles whose own peak agrees with the regularised
   position. Low quality (bubbles without printed outlines) keeps the drawn
   geometry.
"""

from __future__ import annotations

import cv2
import numpy as np

from ..design.imported import region_bubbles


def _ring_kernel(r_px: float, inner: float, outer: float) -> np.ndarray:
    n = int(np.ceil(r_px * outer)) + 2
    yy, xx = np.mgrid[-n : n + 1, -n : n + 1].astype(np.float32)
    d = np.hypot(xx, yy)
    ring = (np.abs(d - r_px) <= max(0.8, r_px * 0.12)).astype(np.float32)
    disc_in = (d <= r_px * inner).astype(np.float32)
    disc_out = ((d >= r_px * (outer - 0.15)) & (d <= r_px * outer)).astype(np.float32)
    # Outline darker than its surroundings. The interior is deliberately left
    # out: printed letters/digits inside bubbles must not pull the match.
    k = ring / ring.sum() - disc_out / max(disc_out.sum(), 1)
    return k


def _grid_shape(r: dict) -> tuple[int, int, callable]:
    """rows, cols of the printed grid and a map bubble index -> (row, col)."""
    if r["type"] == "answers":
        n, k = r["count"], r["options"]
        if r["orientation"] == "rows":
            def rc(i: int, j: int) -> tuple[int, int]:
                return i, (k - 1 - j if r["option_order"] == "rtl" else j)
            return n, k, rc

        def rc(i: int, j: int) -> tuple[int, int]:
            return (k - 1 - j if r["option_order"] == "rtl" else j), i
        return k, n, rc
    d = r["digits"]

    def rc(c: int, v: int) -> tuple[int, int]:
        row = v if r["value_order"] == "0-9" else (v - 1) % 10
        return row, (d - 1 - c if r["digit_order"] == "rtl" else c)
    return 10, d, rc


def snap_region(ref_norm: np.ndarray, region: dict, ppm: float) -> dict:
    """Return {"centers": [[cx, cy], ...] (bubble order of region_bubbles),
    "radius": r_mm, "quality": 0..1, "moved_mm": max correction}."""
    g = region_bubbles({**region, "snap": None})
    if region["type"] == "answers":
        bubbles = [(o["cx"], o["cy"], o["r"]) for q in g["questions"] for o in q["options"]]
        per = region["options"]
    else:
        bubbles = [(o["cx"], o["cy"], o["r"]) for c in g["columns"] for o in c["options"]]
        per = 10
    rows, cols, rc = _grid_shape(region)
    cell = min(region["w"] / cols, region["h"] / rows)
    r0 = bubbles[0][2]
    # Work on the region plus a margin, at the canonical resolution.
    m = 1.0 * cell  # generous margin: hand-drawn rectangles may cut the edge rows
    x0, y0 = max(0, int((region["x"] - m) * ppm)), max(0, int((region["y"] - m) * ppm))
    x1 = min(ref_norm.shape[1], int((region["x"] + region["w"] + m) * ppm))
    y1 = min(ref_norm.shape[0], int((region["y"] + region["h"] + m) * ppm))
    dark = 255.0 - ref_norm[y0:y1, x0:x1].astype(np.float32)
    win = int(0.45 * cell * ppm)

    def peaks(resp: np.ndarray) -> list[tuple[float, int, int]]:
        out = []
        for cx, cy, _ in bubbles:
            px, py = int(round(cx * ppm)) - x0, int(round(cy * ppm)) - y0
            ax0, ay0 = max(0, px - win), max(0, py - win)
            sub = resp[ay0 : py + win + 1, ax0 : px + win + 1]
            if sub.size == 0:
                out.append((0.0, px, py))
                continue
            iy, ix = np.unravel_index(int(np.argmax(sub)), sub.shape)
            out.append((float(sub[iy, ix]), ax0 + ix, ay0 + iy))
        return out

    # All bubbles of a printed grid share one size: pick the radius whose
    # ring response is strongest over the whole region, then snap with it.
    best = None
    for f in (0.6, 0.7, 0.8, 0.9, 1.0, 1.1, 1.25, 1.4, 1.6):
        rad = r0 * f
        if rad * ppm < 2.5:
            continue
        resp = cv2.filter2D(dark, cv2.CV_32F, _ring_kernel(rad * ppm, 0.55, 1.45), borderType=cv2.BORDER_REPLICATE)
        pk = peaks(resp)
        total = float(np.median([p[0] for p in pk]))
        if best is None or total > best[0]:
            best = (total, rad, pk)
    _, radius_found, pk = best
    snapped = [((x + x0) / ppm, (y + y0) / ppm, radius_found) for _, x, y in pk]

    # Preferred: detect all printed bubbles and cluster them into the grid's
    # rows and columns (independent of how accurately the region was drawn,
    # and of uneven spacing). Falls back to the windowed snap above.
    grid = _cluster_grid(dark, radius_found, ppm, rows, cols, (x0, y0))
    if grid is not None:
        row_pos, col_pos = grid
        keys = []
        for idx in range(len(bubbles)):
            a, b = divmod(idx, per)
            keys.append(rc(a, b))
        centers = [[round(col_pos[c], 3), round(row_pos[r], 3)] for r, c in keys]
        moved = max(float(np.hypot(c[0] - b[0], c[1] - b[1])) for c, b in zip(centers, bubbles))
        return {"centers": centers, "radius": round(radius_found, 3), "quality": 1.0, "moved_mm": round(moved, 2), "method": "detect"}

    # Regularise by printed row / column (median of snapped centres).
    col_x: dict[int, list[float]] = {}
    row_y: dict[int, list[float]] = {}
    keys = []
    for idx, (sx, sy, _) in enumerate(snapped):
        a, b = divmod(idx, per)
        rr, cc = rc(a, b)
        keys.append((rr, cc))
        col_x.setdefault(cc, []).append(sx)
        row_y.setdefault(rr, []).append(sy)
    cx_med = {c: float(np.median(v)) for c, v in col_x.items()}
    ry_med = {r: float(np.median(v)) for r, v in row_y.items()}
    centers = [[round(cx_med[c], 3), round(ry_med[r], 3)] for r, c in keys]
    agree = sum(1 for (sx, sy, _), (fx, fy) in zip(snapped, centers) if np.hypot(sx - fx, sy - fy) <= max(0.4, 0.12 * cell))
    quality = agree / len(snapped)
    radius = radius_found
    moved = max(float(np.hypot(c[0] - b[0], c[1] - b[1])) for c, b in zip(centers, bubbles))
    return {"centers": centers, "radius": round(radius, 3), "quality": round(quality, 3), "moved_mm": round(moved, 2), "method": "window"}


def _clusters_1d(vals: list[float], min_gap: float) -> list[list[float]]:
    vals = sorted(vals)
    groups = [[vals[0]]]
    for v in vals[1:]:
        if v - groups[-1][-1] > min_gap:
            groups.append([v])
        else:
            groups[-1].append(v)
    return groups


def _cluster_grid(dark: np.ndarray, rad: float, ppm: float, rows: int, cols: int, origin: tuple[int, int]):
    """Detect bubble outlines (local maxima of the ring response) and group
    them into exactly ``rows`` x ``cols`` lines. Returns (row_y, col_x) in mm,
    or None when the printed grid cannot be identified unambiguously."""
    resp = cv2.filter2D(dark, cv2.CV_32F, _ring_kernel(rad * ppm, 0.55, 1.45), borderType=cv2.BORDER_REPLICATE)
    k = max(3, int(rad * ppm * 1.6) | 1)
    local_max = resp == cv2.dilate(resp, np.ones((k, k), np.uint8))
    ys, xs = np.nonzero(local_max & (resp > 0))
    if len(xs) < rows * cols * 0.6:
        return None
    vals = resp[ys, xs]
    order = np.argsort(-vals)
    n = rows * cols
    top = order[: n]
    # Strength must drop clearly after the n-th peak (real bubbles vs. text).
    strong = vals[top]
    thr = 0.45 * float(np.median(strong))
    keep = top[vals[top] > thr]
    if len(keep) < n * 0.8:
        return None
    px = (xs[keep] + origin[0]) / ppm
    py = (ys[keep] + origin[1]) / ppm
    gap = rad * 1.2  # neighbouring bubbles are at least ~a diameter apart
    # Drop lines with very few members: a real row/column of bubbles has many,
    # a stray peak (frame corner, text) has one or two.
    rgroups = [g for g in _clusters_1d(list(py), gap) if len(g) >= max(2, cols // 3)]
    cgroups = [g for g in _clusters_1d(list(px), gap) if len(g) >= max(2, rows // 3)]
    if len(rgroups) != rows or len(cgroups) != cols:
        return None
    # Each line needs a reasonable number of members (rejects stray text).
    if min(len(g) for g in rgroups) < max(1, cols // 2) or min(len(g) for g in cgroups) < max(1, rows // 2):
        return None
    return [float(np.median(g)) for g in rgroups], [float(np.median(g)) for g in cgroups]


def snap_design(design: dict, image_path: str, ppm: float | None = None, force: bool = False) -> tuple[dict, list[dict]]:
    """Snap every region of a normalised imported design whose stored snap is
    missing or stale (geometry changed). Returns (design, per-region report)."""
    from ..design.imported import SNAP_MIN_QUALITY, region_key
    from .reader import PX_PER_MM, SheetReadError, _reference

    ppm = ppm or PX_PER_MM
    pseudo = {"registration": {"image_path": image_path, "image": image_path},
              "page": {"width": design["page_w"], "height": design["page_h"]}}
    try:
        ref_norm = _reference(pseudo, ppm)["canon_norm"]
    except SheetReadError:
        return design, []
    report = []
    for r in design["regions"]:
        key = region_key(r)
        s = r.get("snap")
        if force or not s or s.get("key") != key:
            try:
                s = {**snap_region(ref_norm, r, ppm), "key": key}
            except Exception:  # noqa: BLE001 - snapping is an optional improvement
                s = None
            r["snap"] = s
        report.append({"id": r["id"], "snapped": bool(s and s.get("quality", 0) >= SNAP_MIN_QUALITY),
                       "quality": s.get("quality") if s else 0, "moved_mm": s.get("moved_mm") if s else 0,
                       "method": s.get("method") if s else None})
    return design, report


def detect_grid(ref_norm: np.ndarray, rect: dict, ppm: float) -> dict | None:
    """Count the printed bubbles inside a drawn rectangle: returns
    {"rows", "cols", "radius"} or None when no clear bubble grid is found.
    Used to fill in the number of questions / options / ID digits
    automatically when the user draws a region."""
    m = 2.0  # mm of margin: hand-drawn rectangles often cut the edge bubbles
    x0, y0 = max(0, int((rect["x"] - m) * ppm)), max(0, int((rect["y"] - m) * ppm))
    x1 = min(ref_norm.shape[1], int((rect["x"] + rect["w"] + m) * ppm))
    y1 = min(ref_norm.shape[0], int((rect["y"] + rect["h"] + m) * ppm))
    if x1 - x0 < 10 or y1 - y0 < 10:
        return None
    dark = 255.0 - ref_norm[y0:y1, x0:x1].astype(np.float32)
    best = None
    for rad in np.arange(0.9, 4.01, 0.15):
        if rad * ppm < 2.5:
            continue
        resp = cv2.filter2D(dark, cv2.CV_32F, _ring_kernel(rad * ppm, 0.55, 1.45), borderType=cv2.BORDER_REPLICATE)
        k = max(3, int(rad * ppm * 1.6) | 1)
        peak = (resp == cv2.dilate(resp, np.ones((k, k), np.uint8))) & (resp > 0)
        ys, xs = np.nonzero(peak)
        if len(xs) < 4:
            continue
        vals = resp[ys, xs]
        ref = float(np.percentile(vals, 95))
        keep = vals > 0.5 * ref
        px, py = (xs[keep] + x0) / ppm, (ys[keep] + y0) / ppm
        # Only centres inside the drawn rectangle (with a little tolerance).
        inside = (px >= rect["x"] - 0.6 * rad) & (px <= rect["x"] + rect["w"] + 0.6 * rad) & \
                 (py >= rect["y"] - 0.6 * rad) & (py <= rect["y"] + rect["h"] + 0.6 * rad)
        px, py, v = px[inside], py[inside], vals[keep][inside]
        if len(px) < 4:
            continue
        gap = rad * 1.2
        rg = [g for g in _clusters_1d(list(py), gap) if len(g) >= 2]
        cg = [g for g in _clusters_1d(list(px), gap) if len(g) >= 2]
        if not rg or not cg:
            continue
        rows, cols = len(rg), len(cg)
        # A real grid: nearly every row x column crossing holds a bubble.
        fill = len(px) / (rows * cols)
        if fill < 0.85 or fill > 1.15:
            continue
        score = float(np.median(v)) * min(1.0, fill)
        if best is None or score > best[0]:
            best = (score, rows, cols, rad)
    if best is None:
        return None
    return {"rows": best[1], "cols": best[2], "radius": round(float(best[3]), 2)}
