"""Classical computer-vision OMR reader (no machine learning).

Pipeline for one page image:

1. grayscale + light Gaussian denoise;
2. global Otsu threshold to find dark blobs;
3. registration-marker search: square, solid, correctly sized blobs near the
   four page corners; the hollow "bullseye" marker identifies the top-left
   corner, which resolves 0/90/180/270 degree orientation;
4. perspective transform of the page onto the layout's coordinate system
   (``PX_PER_MM`` pixels per millimetre), plus an alignment-quality check;
5. illumination normalisation (divide by a large-scale background estimate)
   so lighting gradients and grey paper do not look like marks;
6. for every bubble in the layout: fraction of dark pixels inside
   ``inner_radius_ratio * r`` (the printed outline is excluded);
7. per question: classify as answered / blank / multiple / ambiguous using two
   configurable thresholds and compute a confidence; anything not clean is
   flagged for manual review instead of being guessed.

The reader only uses bubble coordinates from the layout definition.
"""

from __future__ import annotations

import io
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any

import functools

import cv2
import numpy as np

PX_PER_MM = 8.0
CANONICAL = "ABCDE"


@dataclass
class ReadParams:
    # A bubble whose dark-pixel ratio is >= filled is a mark; <= empty is blank;
    # anything between is "uncertain" and triggers review unless one bubble
    # clearly dominates the row.
    filled_threshold: float = 0.42
    empty_threshold: float = 0.18
    # Pixel is "dark" when normalised intensity (0..255, paper=~255) is below this.
    pixel_dark_level: int = 150
    # Minimum fill-ratio lead of the chosen bubble over the runner-up for an
    # answer to be accepted alongside uncertain (e.g. erased) bubbles.
    dominance_margin: float = 0.30
    # Answers with confidence below this are sent to manual review.
    review_confidence: float = 0.60
    # Maximum tolerated registration residual (mm) before the page is flagged.
    max_alignment_error_mm: float = 1.5
    # Unclear marks (light, X, tick, partly shaded, ...): "ask" sends them to
    # review; "wrong" decides them as no answer (zero marks) without asking.
    unclear_policy: str = "wrong"

    @classmethod
    def from_dict(cls, d: dict | None) -> "ReadParams":
        p = cls()
        for k, v in (d or {}).items():
            if hasattr(p, k):
                setattr(p, k, type(getattr(p, k))(v))
        return p


class SheetReadError(Exception):
    def __init__(self, code: str, message: str, diagnostics: dict | None = None) -> None:
        super().__init__(message)
        self.code = code
        self.diagnostics = diagnostics or {}


@dataclass
class Marker:
    cx: float
    cy: float
    side: float
    fill: float  # dark-pixel fraction of the bounding square (solid ~1, bullseye ~0.73)


@dataclass
class AlignResult:
    warped: np.ndarray
    homography: np.ndarray
    rotation: int
    residual_mm: float
    markers: dict[str, list[float]] = field(default_factory=dict)


# ----------------------------------------------------------------- loading
def imread_gray(path: Any) -> np.ndarray | None:
    """cv2.imread that also works with Arabic (non-ASCII) paths on Windows."""
    try:
        data = np.fromfile(str(path), dtype=np.uint8)
    except OSError:
        return None
    return cv2.imdecode(data, cv2.IMREAD_GRAYSCALE) if data.size else None


def load_gray(source: Any, page_index: int = 0, dpi: int = 200) -> np.ndarray:
    """Load an image (path, bytes, or ndarray) or one PDF page as 8-bit grayscale."""
    if isinstance(source, np.ndarray):
        img = source
        if img.ndim == 3:
            img = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
        return img.astype(np.uint8)
    if isinstance(source, (str, Path)):
        with open(source, "rb") as fh:
            head = fh.read(5)
        if head == b"%PDF-":
            from ..pdf.raster import page_gray_from_file

            try:
                return page_gray_from_file(str(source), page_index, dpi)
            except IndexError:
                raise SheetReadError("bad_image", f"Page {page_index + 1} not found in PDF") from None
    data = Path(source).read_bytes() if isinstance(source, (str, Path)) else bytes(source)
    if data[:5] == b"%PDF-":
        from ..pdf.raster import page_count, render_gray

        if page_index >= page_count(data):
            raise SheetReadError("bad_image", f"Page {page_index + 1} not found in PDF")
        return render_gray(data, page_index, dpi)
    # cv2.imdecode handles PNG/JPEG/TIFF/BMP; multi-page TIFF via imdecodemulti.
    buf = np.frombuffer(data, np.uint8)
    if page_index:
        ok, pages = cv2.imdecodemulti(buf, cv2.IMREAD_GRAYSCALE)
        if not ok or page_index >= len(pages):
            raise SheetReadError("bad_image", f"Page {page_index + 1} not found in image file")
        return pages[page_index]
    img = cv2.imdecode(buf, cv2.IMREAD_GRAYSCALE)
    if img is None:
        raise SheetReadError("bad_image", "File is not a readable image or PDF")
    return img


# ----------------------------------------------------------------- markers
CORNER_WINDOW = 0.36  # marker search windows (fraction of width/height per corner)

def flatten_background(gray: np.ndarray, kernel_px: int) -> np.ndarray:
    """Divide by a smooth background estimate so paper is ~255 everywhere.

    The background is a grey-level closing (removes dark features smaller than
    the kernel) computed at reduced resolution for speed, then upsampled.
    """
    f = max(1, kernel_px // 24)
    small = cv2.resize(gray, (max(1, gray.shape[1] // f), max(1, gray.shape[0] // f)), interpolation=cv2.INTER_AREA)
    k = max(3, (kernel_px // f) | 1)
    bg = cv2.morphologyEx(small, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_RECT, (k, k)))
    bg = cv2.GaussianBlur(bg, (k, k), 0)
    bg = cv2.resize(bg, (gray.shape[1], gray.shape[0]), interpolation=cv2.INTER_LINEAR)
    norm = cv2.divide(gray, np.maximum(bg, 1), scale=255.0, dtype=cv2.CV_32F)
    return np.minimum(norm, 255.0, out=norm).astype(np.uint8)


def _find_marker_candidates(gray: np.ndarray, layout: dict) -> tuple[list[Marker], float]:
    h, w = gray.shape
    W, H = layout["page"]["width"], layout["page"]["height"]
    # Rough scale assuming the scan covers about one page (any orientation).
    ppm = max(w, h) / max(W, H)
    side_mm = layout["fiducials"]["size"]
    exp_side = side_mm * ppm
    # Markers are only accepted in the outer 30% towards each corner, so only
    # the four corner windows (a bit larger, so edge markers are whole) are
    # searched: about a third of the page.
    cands: list[Marker] = []
    fx, fy = int(np.ceil(w * CORNER_WINDOW)), int(np.ceil(h * CORNER_WINDOW))
    if 2 * fx >= w or 2 * fy >= h:
        windows = [(0, 0, gray)]
    else:
        windows = [(x0, y0, gray[y0 : y0 + fy, x0 : x0 + fx]) for y0 in (0, h - fy) for x0 in (0, w - fx)]
    # Adaptive binarisation: flatten uneven lighting first (background estimate
    # with a kernel larger than a marker), then one Otsu threshold for all
    # windows together.
    blurs = [cv2.GaussianBlur(flatten_background(win, int(ppm * side_mm * 2.2)), (5, 5), 0) for _, _, win in windows]
    thr, _ = cv2.threshold(np.concatenate([b.ravel() for b in blurs])[None, :], 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
    for (x0, y0, _), blur in zip(windows, blurs):
        _, binary = cv2.threshold(blur, thr, 255, cv2.THRESH_BINARY_INV)
        found = _marker_blobs(binary, x0, y0, exp_side)
        if not found:
            # A phone photo (perspective, blur, a shadow over one corner) can
            # thin a marker's edge until the threshold breaks the ring. Look
            # again with this window's own threshold and the small gaps closed.
            _, own = cv2.threshold(blur, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
            k = max(3, int(exp_side * 0.12)) | 1
            for b in (binary, own):
                found = _marker_blobs(cv2.morphologyEx(b, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_RECT, (k, k))), x0, y0, exp_side)
                if found:
                    break
        cands.extend(found)
    return cands, ppm


def _marker_blobs(binary: np.ndarray, x0: int, y0: int, exp_side: float) -> list[Marker]:
    contours, _ = cv2.findContours(binary, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    cands: list[Marker] = []
    for c in contours:
        area = cv2.contourArea(c)
        if area < (exp_side * 0.45) ** 2 or area > (exp_side * 2.0) ** 2:
            continue
        (cx, cy), (rw, rh), _ = cv2.minAreaRect(c)
        if rw <= 0 or rh <= 0 or not 0.75 <= rw / rh <= 1.33:
            continue
        hull = cv2.convexHull(c)
        if area / max(cv2.contourArea(hull), 1) < 0.9 or area / (rw * rh) < 0.85:
            continue
        side = (rw + rh) / 2
        bx, by, bw, bh = cv2.boundingRect(c)
        mask = np.zeros((bh, bw), np.uint8)
        cv2.drawContours(mask, [c], -1, 255, -1, offset=(-bx, -by))
        inside = binary[by : by + bh, bx : bx + bw][mask > 0]
        fill = float(np.count_nonzero(inside)) / max(inside.size, 1)
        cands.append(Marker(float(cx) + x0, float(cy) + y0, float(side), fill))
    return cands


def find_markers(gray: np.ndarray, layout: dict) -> tuple[list[Marker], int]:
    """Return markers ordered as layout TL, TR, BR, BL and the page rotation.

    Raises ``SheetReadError('markers_missing'|'orientation_unknown')``.
    """
    cands, ppm = _find_marker_candidates(gray, layout)
    h, w = gray.shape
    corners = {"TL": (0, 0), "TR": (w, 0), "BR": (w, h), "BL": (0, h)}
    picked: dict[str, Marker] = {}
    for name, (x0, y0) in corners.items():
        best = None
        for m in cands:
            # Must lie in the outer 30% band of the image towards that corner.
            if abs(m.cx - x0) > 0.30 * w or abs(m.cy - y0) > 0.30 * h:
                continue
            d = (m.cx - x0) ** 2 + (m.cy - y0) ** 2
            if best is None or d < best[0]:
                best = (d, m)
        if best:
            picked[name] = best[1]
    missing = [k for k in corners if k not in picked]
    diag = {"candidates": len(cands), "found": sorted(picked), "estimated_px_per_mm": round(ppm, 3)}
    if missing:
        raise SheetReadError("markers_missing", f"Registration marker(s) not found at image corner(s): {', '.join(missing)}", diag)
    sides = [m.side for m in picked.values()]
    if max(sides) / min(sides) > 1.5:
        raise SheetReadError("markers_inconsistent", "Registration markers have inconsistent sizes", diag)
    order = ["TL", "TR", "BR", "BL"]  # clockwise in the image
    fills = [picked[k].fill for k in order]
    i = int(np.argmin(fills))
    others = sorted(f for j, f in enumerate(fills) if j != i)
    if others[0] - fills[i] < 0.10:
        raise SheetReadError("orientation_unknown", "Could not identify the top-left (bullseye) marker", {**diag, "fills": fills})
    # Layout TL marker is at image corner order[i]; walk clockwise.
    ordered = [picked[order[(i + k) % 4]] for k in range(4)]
    rotation = i * 90  # page rotated clockwise by this many degrees in the image
    return ordered, rotation


# ----------------------------------------------------------------- reference alignment
_REF_CACHE: dict[str, dict] = {}
_WORK_PX = 1400  # working width for feature matching
SCREEN_PPM = 2.0  # resolution for checking alignment candidates
SCREEN_OK = 0.45
# ECC refinement is off: the per-region (and per-strip) template matching
# below is both more accurate on old sheets and ~3x faster. Kept for tests.
ECC_LEVELS: tuple = ()  # e.g. ((0.15, 50), (0.3, 30)): (scale, iterations)
RETRY_MATCH = 0.30  # below this an imported sheet is aligned again, more finely
TILE_MM = 40.0  # tall regions are aligned in strips of about this height
ECC_MOTION = cv2.MOTION_HOMOGRAPHY  # low-resolution match score that accepts a candidate


def _orb(n: int = 8000):
    return cv2.ORB_create(nfeatures=n, scaleFactor=1.2, nlevels=8, fastThreshold=8)


SCAN_FEATURES = 4000  # the blank reference keeps 8000; half on each scan is plenty and 2x faster to match


def _flat_small(small: np.ndarray, layout: dict) -> np.ndarray:
    """Lighting-flattened working image so gradients don't mislead matching."""
    px_per_mm = max(small.shape) / max(layout["page"]["width"], layout["page"]["height"])
    return flatten_background(small, int(px_per_mm * 12))


def _reference(layout: dict, ppm: float) -> dict:
    """Load (and cache) the blank reference sheet: features for matching and
    its canonical, illumination-normalised rendering for baselines."""
    reg = layout["registration"]
    path = reg.get("image_path") or reg["image"]
    key = f"{path}:{ppm}"
    if key in _REF_CACHE:
        return _REF_CACHE[key]
    gray = imread_gray(path)
    if gray is None:
        raise SheetReadError("reference_missing", "The blank reference copy of this sheet is missing")
    s = _WORK_PX / max(gray.shape)
    small = _flat_small(cv2.resize(gray, None, fx=s, fy=s, interpolation=cv2.INTER_AREA), layout)
    kps, des = _orb().detectAndCompute(small, None)
    W, H = layout["page"]["width"], layout["page"]["height"]
    to_canon = np.array([[W * ppm / gray.shape[1], 0, 0], [0, H * ppm / gray.shape[0], 0], [0, 0, 1]], np.float64)
    canon = cv2.warpPerspective(gray, to_canon, (int(round(W * ppm)), int(round(H * ppm))), flags=cv2.INTER_AREA, borderValue=255)
    ref = {"gray": gray, "s": s, "kps": kps, "des": des, "to_canon": to_canon, "canon": canon,
           "canon_norm": normalise_illumination(canon, ppm), "baseline": {}}
    ref["canon_norm_lo"] = normalise_illumination(
        cv2.resize(canon, None, fx=SCREEN_PPM / ppm, fy=SCREEN_PPM / ppm, interpolation=cv2.INTER_AREA), SCREEN_PPM)
    _REF_CACHE[key] = ref
    return ref


QUICK_SCAN = 1500  # quick pass: strongest scan features ...
QUICK_REF = 3000  # ... against the strongest features of the blank
QUICK_OK = 0.55  # screen score a quick-pass alignment must reach (good ones: 0.6-0.8)
QUICK_INLIERS = 40


def _quick_reference(ref: dict) -> tuple[list, np.ndarray]:
    if "quick" not in ref:
        idx = np.argsort([-k.response for k in ref["kps"]], kind="stable")[:QUICK_REF]
        ref["quick"] = ([ref["kps"][i] for i in idx], ref["des"][idx])
    return ref["quick"]


def _near(Ha: np.ndarray, Hb: np.ndarray, shape: tuple) -> bool:
    """Do two transforms map the page corners to nearly the same places?"""
    h, w = shape[:2]
    pts = np.float32([[0, 0], [w, 0], [w, h], [0, h]]).reshape(-1, 1, 2)
    a = cv2.perspectiveTransform(pts, Ha.astype(np.float64))
    b = cv2.perspectiveTransform(pts, Hb.astype(np.float64))
    return float(np.abs(a - b).max()) < 0.02 * max(h, w)


def _plausible(Hh: np.ndarray, A3: np.ndarray, shape: tuple) -> bool:
    """Is a homography a believable view of the same page as the similarity
    ``A3`` (a camera at an angle), rather than a degenerate fit? The page
    corners may move (perspective) but the page keeps its size and stays
    convex."""
    if _near(Hh, A3, shape):
        return True
    h, w = shape[:2]
    pts = np.float32([[0, 0], [w, 0], [w, h], [0, h]]).reshape(-1, 1, 2)
    a = cv2.perspectiveTransform(pts, A3.astype(np.float64)).reshape(-1, 2)
    b = cv2.perspectiveTransform(pts, Hh.astype(np.float64)).reshape(-1, 2)
    if float(np.abs(a - b).max()) > 0.2 * max(h, w):
        return False
    area = lambda q: 0.5 * abs(float(np.dot(q[:, 0], np.roll(q[:, 1], 1)) - np.dot(q[:, 1], np.roll(q[:, 0], 1))))  # noqa: E731
    if not 0.7 < area(b) / max(area(a), 1e-6) < 1.4:
        return False
    return bool(cv2.isContourConvex(b.astype(np.float32).reshape(-1, 1, 2)))


def _ecc_refine(gray: np.ndarray, ref: dict, Hm: np.ndarray, size: tuple, ppm: float, levels: tuple | None = None) -> tuple[np.ndarray, np.ndarray]:
    """Refine ``Hm`` by ECC on small, lighting-normalised images (coarse to
    fine), then warp the full-resolution scan once."""
    warp = np.eye(3, dtype=np.float64)
    try:
        levels = ECC_LEVELS if levels is None else levels
        for f, iters in levels:
            key = f"ecc_tmpl_{f}"
            if key not in ref:
                ref[key] = cv2.resize(ref["canon_norm"], None, fx=f, fy=f, interpolation=cv2.INTER_AREA).astype(np.float32)
            tmpl = ref[key]
            S = np.diag([f, f, 1.0])
            small = cv2.warpPerspective(gray, S @ Hm, (tmpl.shape[1], tmpl.shape[0]), flags=cv2.INTER_AREA, borderValue=255)
            inp = normalise_illumination(small, ppm * f).astype(np.float32)
            w0 = S @ warp @ np.linalg.inv(S)  # current estimate at this scale
            if ECC_MOTION == cv2.MOTION_HOMOGRAPHY:
                _, w = cv2.findTransformECC(tmpl, inp, w0.astype(np.float32), ECC_MOTION,
                                            (cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, iters, 1e-5), None, 3)
            else:
                _, w = cv2.findTransformECC(tmpl, inp, w0[:2].astype(np.float32), ECC_MOTION,
                                            (cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, iters, 1e-5), None, 3)
                w = np.vstack([w, [0, 0, 1]])
            warp = np.linalg.inv(S) @ w.astype(np.float64) @ S
        if levels and np.abs(warp[:2, 2]).max() < 4 * ppm:  # ignore implausible refinements
            Hm = np.linalg.inv(warp) @ Hm
    except cv2.error:
        pass
    return cv2.warpPerspective(gray, Hm, size, flags=cv2.INTER_LINEAR, borderValue=255), Hm


def align_reference(gray: np.ndarray, layout: dict, ppm: float = PX_PER_MM) -> AlignResult:
    """Align a scan of an imported sheet to its blank reference copy.

    1. ORB features + ratio test + RANSAC similarity/homography (rotation,
       scale, shift, perspective, any orientation): first a quick pass on the
       strongest features, then the full match if that does not clearly fit;
    2. each candidate is screened against the blank at 2 px/mm;
    3. residual shifts are measured later per region (``reference_offsets``).
    """
    ref = _reference(layout, ppm)
    if ref["des"] is None or len(ref["kps"]) < 50:
        raise SheetReadError("reference_featureless", "The blank sheet has too little printed detail to align scans")
    t = _WORK_PX / max(gray.shape)
    small_raw = cv2.resize(gray, None, fx=t, fy=t, interpolation=cv2.INTER_AREA)
    small = _flat_small(small_raw, layout)
    kps, des = _orb(SCAN_FEATURES).detectAndCompute(small, None)
    if des is None or len(kps) < 30:
        raise SheetReadError("alignment_failed", "The scan is blank or unreadable")
    S_scan = np.diag([t, t, 1.0])
    S_ref = np.diag([1 / ref["s"], 1 / ref["s"], 1.0])
    W, H = layout["page"]["width"], layout["page"]["height"]
    size = (int(round(W * ppm)), int(round(H * ppm)))
    lo = SCREEN_PPM
    size_lo = (int(round(W * lo)), int(round(H * lo)))
    S_lo = np.diag([lo / ppm, lo / ppm, 1.0])

    def screen(H_small: np.ndarray) -> tuple[float, np.ndarray, np.ndarray]:
        """Cheap check of one candidate at 2 px/mm: does the page match?"""
        Hm = ref["to_canon"] @ S_ref @ H_small @ S_scan
        w = cv2.warpPerspective(small_raw, S_lo @ Hm @ np.linalg.inv(S_scan), size_lo, flags=cv2.INTER_AREA, borderValue=255)
        return region_match(normalise_illumination(w, lo), ref["canon_norm_lo"], layout, lo), Hm, H_small

    def solve(s_kps, s_des, r_kps, r_des, free: bool) -> tuple[tuple | None, int, int]:
        knn = cv2.BFMatcher(cv2.NORM_HAMMING).knnMatch(s_des, r_des, k=2)
        good = [(m.queryIdx, m.trainIdx) for m, *rest in knn if rest and m.distance < 0.78 * rest[0].distance]
        if len(good) < 25:
            return None, 0, len(good)
        src = np.float32([s_kps[q].pt for q, _ in good])
        dst = np.float32([r_kps[r].pt for _, r in good])
        # A flatbed scan is (nearly) a similarity transform of the sheet.
        # Fitting that first is far more robust than a free homography, which
        # can lock onto the repeated bubble pattern with a skewed solution.
        A, amask = cv2.estimateAffinePartial2D(src, dst, method=cv2.RANSAC, ransacReprojThreshold=3.0, maxIters=5000, confidence=0.999)
        inliers = 0
        best: tuple[float, np.ndarray] | None = None
        if A is not None and amask is not None and int(amask.sum()) >= 20:
            inliers = int(amask.sum())
            A3 = np.vstack([A, [0, 0, 1]])
            keep = amask.ravel().astype(bool)
            Hh, _ = cv2.findHomography(src[keep], dst[keep], cv2.RANSAC, 3.0, maxIters=2000, confidence=0.999)
            # A phone photo is a true perspective view: then the homography
            # is far from the similarity and must still be tried. Both are
            # screened against the blank, so a skewed lock-on loses anyway.
            for cand in ([Hh] if Hh is not None and _plausible(Hh, A3, small.shape) else []) + [A3]:
                sc = screen(cand)
                if best is None or sc[0] > best[0]:
                    best = sc
        if free and (best is None or best[0] < SCREEN_OK):
            # Last resort: a free homography over all matches.
            H_free, mask = cv2.findHomography(src, dst, cv2.RANSAC, 3.0, maxIters=5000, confidence=0.999)
            if H_free is not None and mask is not None and int(mask.sum()) >= 20:
                inliers = max(inliers, int(mask.sum()))
                sc = screen(H_free)
                if best is None or sc[0] > best[0]:
                    best = sc
        return best, inliers, len(good)

    # Quick pass: the strongest features of scan and blank only (~6x less
    # matching work). Kept only when it clearly fits; otherwise (hard scans)
    # the full match below runs exactly as before.
    best = None
    if len(kps) > QUICK_SCAN:
        qi = np.argsort([-k.response for k in kps], kind="stable")[:QUICK_SCAN]
        rk, rd = _quick_reference(ref)
        quick, inliers, n_good = solve([kps[i] for i in qi], des[qi], rk, rd, free=False)
        if quick is not None and quick[0] >= QUICK_OK and inliers >= QUICK_INLIERS:
            best = quick
    if best is None:
        best, inliers, n_good = solve(kps, des, ref["kps"], ref["des"], free=True)
        if best is None and n_good < 25:
            raise SheetReadError("alignment_failed", "This scan does not match the sheet layout (too few matching features)",
                                 {"matches": n_good})
    if best is None:
        raise SheetReadError("alignment_failed", "This scan does not match the sheet layout", {"inliers": inliers})
    warped, Hm = _ecc_refine(gray, ref, best[1], size, ppm)
    angle = float(np.degrees(np.arctan2(Hm[1, 0], Hm[0, 0])))
    rotation = int(round(-angle / 90.0)) % 4 * 90
    return AlignResult(warped, Hm, rotation, 0.0, {"inliers": [inliers, n_good]})


def reference_offsets(norm: np.ndarray, ref_norm: np.ndarray, layout: dict, ppm: float = PX_PER_MM,
                      search_mm: float = 3.0, pad_mm: float = 2.0) -> tuple[dict[str, tuple[float, float]], float]:
    """Per-region residual offset vs. the blank reference, by normalised
    template matching (the blank region slid over the scan within ±3 mm,
    less than half a bubble pitch so repeated rows cannot be confused).
    Returns offsets in mm and the weakest match peak (alignment confidence)."""
    offsets: dict[str, tuple[float, float]] = {}
    tiles: dict[str, list] = {}
    worst = 1.0
    sm = (0, 0)
    blur = lambda im: cv2.GaussianBlur(im, sm, 1.2)  # noqa: E731
    tblur = _template_blur(ref_norm, blur)
    H, W = norm.shape
    for b in layout["blocks"]:
        tx0, ty0 = int(max(0, (b["x"] - pad_mm) * ppm)), int(max(0, (b["y"] - pad_mm) * ppm))
        tx1, ty1 = int(min(W, (b["x"] + b["w"] + pad_mm) * ppm)), int(min(H, (b["y"] + b["h"] + pad_mm) * ppm))
        sr = int(search_mm * ppm)
        sx0, sy0 = max(0, tx0 - sr), max(0, ty0 - sr)
        sx1, sy1 = min(W, tx1 + sr), min(H, ty1 + sr)
        tmpl = tblur(ty0, ty1, tx0, tx1)
        area = blur(norm[sy0:sy1, sx0:sx1].astype(np.float32))
        if tmpl.shape[0] < 8 or tmpl.shape[1] < 8 or area.shape[0] < tmpl.shape[0] or area.shape[1] < tmpl.shape[1] or tmpl.std() < 1:
            continue
        peak, loc = _fast_match(area, tmpl)
        offsets[b["id"]] = ((loc[0] + sx0 - tx0) / ppm, (loc[1] + sy0 - ty0) / ppm)
        worst = min(worst, float(peak))
        if b["h"] > TILE_MM * 1.4:
            tiles[b["id"]] = _tile_offsets(norm, ref_norm, b, offsets[b["id"]], ppm, pad_mm, blur, tblur)
    return offsets, round(worst, 3), tiles


def _fast_match(area: np.ndarray, tmpl: np.ndarray) -> tuple[float, tuple[float, float]]:
    """Normalised template matching for large regions at half resolution,
    with the peak located between pixels by a parabola fit (about 4x less
    work; the position is still accurate to a fraction of a full-resolution
    pixel). Small regions are matched at full resolution."""
    if min(tmpl.shape) < 60:
        _, peak, _, loc = cv2.minMaxLoc(cv2.matchTemplate(area, tmpl, cv2.TM_CCOEFF_NORMED))
        return float(peak), loc
    a2 = cv2.resize(area, None, fx=0.5, fy=0.5, interpolation=cv2.INTER_AREA)
    t2 = cv2.resize(tmpl, None, fx=0.5, fy=0.5, interpolation=cv2.INTER_AREA)
    if a2.shape[0] < t2.shape[0] or a2.shape[1] < t2.shape[1]:
        _, peak, _, loc = cv2.minMaxLoc(cv2.matchTemplate(area, tmpl, cv2.TM_CCOEFF_NORMED))
        return float(peak), loc
    res = cv2.matchTemplate(a2, t2, cv2.TM_CCOEFF_NORMED)
    _, peak, _, (x, y) = cv2.minMaxLoc(res)

    def sub(v0: float, v1: float, v2: float) -> float:
        d = v0 - 2 * v1 + v2
        return 0.0 if abs(d) < 1e-9 else float(np.clip(0.5 * (v0 - v2) / d, -0.5, 0.5))

    h, w = res.shape
    fx = sub(res[y, x - 1], res[y, x], res[y, x + 1]) if 0 < x < w - 1 else 0.0
    fy = sub(res[y - 1, x], res[y, x], res[y + 1, x]) if 0 < y < h - 1 else 0.0
    return float(peak), (2 * (x + fx), 2 * (y + fy))


_TMPL_CACHE: dict = {}


def _template_blur(ref_norm: np.ndarray, blur):
    """Blurred crops of the blank reference, computed once per crop."""
    cache = _TMPL_CACHE.setdefault(id(ref_norm), {})
    if len(_TMPL_CACHE) > 8:  # references are few; drop stale ones
        for k in list(_TMPL_CACHE)[:-8]:
            del _TMPL_CACHE[k]
    cache.setdefault("_ref", ref_norm)  # keeps id() valid while cached

    def get(y0: int, y1: int, x0: int, x1: int) -> np.ndarray:
        k = (y0, y1, x0, x1)
        if k not in cache:
            cache[k] = blur(ref_norm[y0:y1, x0:x1].astype(np.float32))
        return cache[k]

    return get


def _tile_offsets(norm: np.ndarray, ref_norm: np.ndarray, b: dict, base: tuple[float, float], ppm: float, pad_mm: float, blur,
                  tblur=None) -> list:
    """Offsets of horizontal strips of a tall region, searched within ±1.5 mm
    of the whole region's offset: follows paper stretch or a scanner's uneven
    feed along the page. Returns [(strip centre y in mm, dx, dy), ...]."""
    H, W = norm.shape
    n = int(np.ceil(b["h"] / TILE_MM))
    step = b["h"] / n
    out = []
    for i in range(n):
        y0 = b["y"] + i * step - 1.5
        y1 = b["y"] + (i + 1) * step + 1.5
        tx0, tx1 = int(max(0, (b["x"] - pad_mm) * ppm)), int(min(W, (b["x"] + b["w"] + pad_mm) * ppm))
        ty0, ty1 = int(max(0, y0 * ppm)), int(min(H, y1 * ppm))
        bx, by = int(round(base[0] * ppm)), int(round(base[1] * ppm))
        sr = int(1.5 * ppm)
        sx0, sy0 = max(0, tx0 + bx - sr), max(0, ty0 + by - sr)
        sx1, sy1 = min(W, tx1 + bx + sr), min(H, ty1 + by + sr)
        tmpl = tblur(ty0, ty1, tx0, tx1) if tblur else blur(ref_norm[ty0:ty1, tx0:tx1].astype(np.float32))
        area = blur(norm[sy0:sy1, sx0:sx1].astype(np.float32))
        if tmpl.std() < 1 or area.shape[0] < tmpl.shape[0] or area.shape[1] < tmpl.shape[1]:
            continue
        peak, loc = _fast_match(area, tmpl)
        if peak < 0.3:
            continue
        out.append(((y0 + y1) / 2, (loc[0] + sx0 - tx0) / ppm, (loc[1] + sy0 - ty0) / ppm))
    return out


def _bubble_offsets(offsets: dict, tiles: dict, blocks: list[str], cy: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """``offset_at`` for every bubble at once."""
    dx, dy = np.zeros(len(blocks)), np.zeros(len(blocks))
    b = np.array(blocks, dtype=object)
    for block in set(blocks):
        m = b == block
        t = tiles.get(block)
        if t and len(t) >= 2:
            ys = [p[0] for p in t]
            dx[m] = np.interp(cy[m], ys, [p[1] for p in t])
            dy[m] = np.interp(cy[m], ys, [p[2] for p in t])
        else:
            dx[m], dy[m] = offsets.get(block, (0.0, 0.0))
    return dx, dy


def offset_at(offsets: dict, tiles: dict, block: str, cy: float) -> tuple[float, float]:
    """Offset for a bubble: interpolated between strip offsets when the region
    was measured in strips, else the whole region's offset."""
    t = tiles.get(block)
    if not t or len(t) < 2:
        return offsets.get(block, (0.0, 0.0))
    ys = [p[0] for p in t]
    return (float(np.interp(cy, ys, [p[1] for p in t])), float(np.interp(cy, ys, [p[2] for p in t])))


def region_match(norm: np.ndarray, ref_norm: np.ndarray, layout: dict, ppm: float = PX_PER_MM) -> float:
    """Lowest normalised cross-correlation between scan and blank reference
    over the answer/ID regions. Student marks lower it a little; a wrong
    alignment (e.g. shifted by one row of bubbles) lowers it a lot."""
    worst = 1.0
    for b in layout["blocks"]:
        x0, y0 = int(max(0, (b["x"] - 1) * ppm)), int(max(0, (b["y"] - 1) * ppm))
        x1, y1 = int((b["x"] + b["w"] + 1) * ppm), int((b["y"] + b["h"] + 1) * ppm)
        a = norm[y0:y1, x0:x1].astype(np.float32)
        r = ref_norm[y0:y1, x0:x1].astype(np.float32)
        if a.size < 100 or a.shape != r.shape:
            continue
        # Ignore dark student marks (present in scan, absent in reference).
        keep = a > 110
        a, r = a[keep], r[keep]
        if a.size < 100 or a.std() < 1e-3 or r.std() < 1e-3:
            continue
        worst = min(worst, float(np.corrcoef(a, r)[0, 1]))
    return round(worst, 3)


def baseline_ratio(layout: dict, key: tuple, cx: float, cy: float, r: float, inner: float, dark_level: int, ppm: float = PX_PER_MM) -> float:
    """Dark-pixel ratio of a bubble on the *blank* reference sheet (printed
    letters/outline ink), cached per bubble."""
    ref = _reference(layout, ppm)
    k = (key, dark_level)
    if k not in ref["baseline"]:
        ref["baseline"][k] = fill_ratio(ref["canon_norm"], cx, cy, r, inner, dark_level, ppm)
    return ref["baseline"][k]


def align(gray: np.ndarray, layout: dict, ppm: float = PX_PER_MM) -> AlignResult:
    if (layout.get("registration") or {}).get("mode") == "reference":
        return align_reference(gray, layout, ppm)
    markers, rotation = find_markers(gray, layout)
    src = np.array([[m.cx, m.cy] for m in markers], np.float32)
    dst = np.array([[m["cx"] * ppm, m["cy"] * ppm] for m in layout["fiducials"]["markers"]], np.float32)
    Hm = cv2.getPerspectiveTransform(src, dst)
    W, H = layout["page"]["width"], layout["page"]["height"]
    warped = cv2.warpPerspective(gray, Hm, (int(round(W * ppm)), int(round(H * ppm))), flags=cv2.INTER_LINEAR, borderValue=255)
    # Registration quality: a flatbed scan is (near-)affine. The residual of the
    # best affine fit through the four markers measures distortion/mis-detection.
    A, _ = cv2.estimateAffine2D(src, dst, method=cv2.LMEDS)
    if A is None:
        residual = float("inf")
    else:
        proj = (A[:, :2] @ src.T).T + A[:, 2]
        residual = float(np.max(np.linalg.norm(proj - dst, axis=1)) / ppm)
    # Re-verify that the markers land where the layout says (catches a wrong
    # candidate that happened to satisfy the corner search).
    names = [m["id"] for m in layout["fiducials"]["markers"]]
    return AlignResult(warped, Hm, rotation, round(residual, 3), {n: [round(m.cx, 1), round(m.cy, 1)] for n, m in zip(names, markers)})


# ----------------------------------------------------------------- sampling
def normalise_illumination(warped: np.ndarray, ppm: float = PX_PER_MM) -> np.ndarray:
    """Flatten lighting on the aligned page (~12 mm background kernel)."""
    return flatten_background(warped, int(ppm * 12))


def _disk_offsets(radius_px: float) -> tuple[np.ndarray, np.ndarray]:
    return _disk_offsets_cached(round(float(radius_px), 2))


@functools.lru_cache(maxsize=256)
def _disk_offsets_cached(radius_px: float) -> tuple[np.ndarray, np.ndarray]:
    r = max(1.0, radius_px)
    ri = int(np.ceil(r))
    yy, xx = np.mgrid[-ri : ri + 1, -ri : ri + 1]
    m = xx * xx + yy * yy <= r * r
    return yy[m], xx[m]


def fill_ratio(norm: np.ndarray, cx_mm: float, cy_mm: float, r_mm: float, inner: float, dark_level: int, ppm: float = PX_PER_MM) -> float:
    dy, dx = _disk_offsets(r_mm * inner * ppm)
    ys = np.clip(np.round(cy_mm * ppm).astype(int) + dy, 0, norm.shape[0] - 1)
    xs = np.clip(np.round(cx_mm * ppm).astype(int) + dx, 0, norm.shape[1] - 1)
    vals = norm[ys, xs]
    return float(np.count_nonzero(vals < dark_level)) / vals.size


def _disk_groups(r_mm: np.ndarray, inner: float, ppm: float):
    """Bubbles grouped by sampling-disk size: (indices, dy, dx) per group."""
    rad = [round(float(x * inner * ppm), 2) for x in r_mm]
    groups: dict[float, list[int]] = {}
    for i, v in enumerate(rad):
        groups.setdefault(v, []).append(i)
    for v, idx in groups.items():
        oy, ox = _disk_offsets_cached(v)
        yield np.asarray(idx), oy, ox


def fill_ratios(norm: np.ndarray, cx_mm: np.ndarray, cy_mm: np.ndarray, r_mm: np.ndarray, inner: float, dark_level: int,
                ppm: float = PX_PER_MM) -> np.ndarray:
    """``fill_ratio`` for many bubbles at once (identical values, one gather)."""
    out = np.zeros(len(cx_mm), np.float64)
    H, W = norm.shape
    for idx, oy, ox in _disk_groups(r_mm, inner, ppm):
        ys = np.clip(np.round(cy_mm[idx] * ppm).astype(int)[:, None] + oy[None, :], 0, H - 1)
        xs = np.clip(np.round(cx_mm[idx] * ppm).astype(int)[:, None] + ox[None, :], 0, W - 1)
        out[idx] = np.count_nonzero(norm[ys, xs] < dark_level, axis=1) / oy.size
    return out


def mean_levels(norm: np.ndarray, cx_mm: np.ndarray, cy_mm: np.ndarray, r_mm: np.ndarray, inner: float,
                ppm: float = PX_PER_MM) -> np.ndarray:
    """Mean grey level inside each bubble (0 black .. 255 paper)."""
    out = np.zeros(len(cx_mm), np.float64)
    H, W = norm.shape
    for idx, oy, ox in _disk_groups(r_mm, inner, ppm):
        ys = np.clip(np.round(cy_mm[idx] * ppm).astype(int)[:, None] + oy[None, :], 0, H - 1)
        xs = np.clip(np.round(cx_mm[idx] * ppm).astype(int)[:, None] + ox[None, :], 0, W - 1)
        out[idx] = norm[ys, xs].mean(axis=1, dtype=np.float32)
    return out


def faint_marks(levels: np.ndarray, fills: np.ndarray, p: "ReadParams") -> np.ndarray:
    """Bubbles too light to count as filled at the fixed darkness level, yet
    clearly darker than this sheet's own empty bubbles: a faint pencil mark
    (or an erasure) a person should look at. Compared with the empty bubbles
    of the same sheet, so paper, printing and lighting cancel out."""
    empty = levels[fills < 0.02]
    if empty.size < 8:
        return np.zeros(levels.shape, bool)
    med = float(np.median(empty))
    mad = float(np.median(np.abs(empty - med))) * 1.4826
    return (fills < p.empty_threshold) & (med - levels > max(FAINT_MIN_LEVELS, 6.0 * mad))


FAINT_MIN_LEVELS = 16.0
LIGHTER_SHARE = 0.62  # a mark below this share of the student's usual darkness is checked  # grey levels darker than the empty bubbles


def mean_darknesses(norm: np.ndarray, base: np.ndarray, cx_mm: np.ndarray, cy_mm: np.ndarray, r_mm: np.ndarray, inner: float,
                    dx: np.ndarray, dy: np.ndarray, ppm: float = PX_PER_MM) -> np.ndarray:
    """``mean_darkness`` for many bubbles at once."""
    out = np.zeros(len(cx_mm), np.float64)
    H, W = norm.shape
    for idx, oy, ox in _disk_groups(r_mm, inner, ppm):
        cy, cx = cy_mm[idx], cx_mm[idx]
        ys = np.clip(np.round((cy + dy[idx]) * ppm).astype(int)[:, None] + oy[None, :], 0, H - 1)
        xs = np.clip(np.round((cx + dx[idx]) * ppm).astype(int)[:, None] + ox[None, :], 0, W - 1)
        by = np.clip(np.round(cy * ppm).astype(int)[:, None] + oy[None, :], 0, base.shape[0] - 1)
        bx = np.clip(np.round(cx * ppm).astype(int)[:, None] + ox[None, :], 0, base.shape[1] - 1)
        diff = np.clip(base[by, bx].astype(np.float32) - norm[ys, xs].astype(np.float32), 0, 255)
        out[idx] = diff.mean(axis=1, dtype=np.float32) / 255.0
    return out


def refine_offsets(norm: np.ndarray, layout: dict, ppm: float = PX_PER_MM, search_mm: float = 1.5, step_mm: float = 0.25) -> dict[str, tuple[float, float]]:
    """Per-block residual offset after the global perspective transform.

    For each answer block / ID grid, the printed bubble outlines are matched
    against the layout by searching a small grid of (dx, dy) shifts and
    maximising the mean ink darkness along the expected outline circles. This
    measures true local registration error (paper stretch, printer scaling,
    marker damage) and lets sampling compensate for it.
    """
    groups: dict[str, list[tuple[float, float, float]]] = {}
    for q in layout["answers"]:
        groups.setdefault(q["block"], []).extend((o["cx"], o["cy"], o["r"]) for o in q["options"])
    for f in layout["id_fields"]:
        for col in f["columns"]:
            groups.setdefault(f["block"], []).extend((o["cx"], o["cy"], o["r"]) for o in col["options"])
    ang = np.linspace(0, 2 * np.pi, 24, endpoint=False)
    dark = 255.0 - norm.astype(np.float32)
    H, W = norm.shape
    shifts = np.arange(-search_mm, search_mm + 1e-9, step_mm)
    out: dict[str, tuple[float, float]] = {}
    for block, pts in groups.items():
        arr = np.array(pts, np.float32)
        if len(arr) > 400:  # subsample big blocks for speed; still thousands of ring points
            arr = arr[:: int(np.ceil(len(arr) / 400))]
        rx = (arr[:, 0:1] + arr[:, 2:3] * np.cos(ang)[None, :]).ravel()
        ry = (arr[:, 1:2] + arr[:, 2:3] * np.sin(ang)[None, :]).ravel()
        # Every (dy, dx) shift in one gather: scores[i, j] for shifts[i], shifts[j].
        ys = np.clip(np.round((ry[None, :] + shifts[:, None]) * ppm).astype(int), 0, H - 1)
        xs = np.clip(np.round((rx[None, :] + shifts[:, None]) * ppm).astype(int), 0, W - 1)
        scores = dark[ys[:, None, :], xs[None, :, :]].mean(axis=2).tolist()
        best = (-1.0, 0.0, 0.0)
        for a, dy in enumerate(shifts):
            for b, dx in enumerate(shifts):
                score = scores[a][b]
                if score > best[0] + 1e-6 or (abs(score - best[0]) <= 1e-6 and abs(dx) + abs(dy) < abs(best[1]) + abs(best[2])):
                    best = (score, float(dx), float(dy))
        out[block] = (best[1], best[2])
    return out


def mean_darkness(norm: np.ndarray, base: np.ndarray | None, cx_mm: float, cy_mm: float, r_mm: float, inner: float,
                  dx: float = 0.0, dy: float = 0.0, ppm: float = PX_PER_MM) -> float:
    """Average added darkness (0..1) inside the bubble: how much darker the
    scan is than the blank sheet at the same spot. Sensitive to light pencil,
    unlike a fixed dark-pixel threshold."""
    oy, ox = _disk_offsets(r_mm * inner * ppm)
    ys = np.clip(np.round((cy_mm + dy) * ppm).astype(int) + oy, 0, norm.shape[0] - 1)
    xs = np.clip(np.round((cx_mm + dx) * ppm).astype(int) + ox, 0, norm.shape[1] - 1)
    scan = norm[ys, xs].astype(np.float32)
    if base is None:
        ref = np.float32(250.0)  # normalised paper level
    else:
        by = np.clip(np.round(cy_mm * ppm).astype(int) + oy, 0, base.shape[0] - 1)
        bx = np.clip(np.round(cx_mm * ppm).astype(int) + ox, 0, base.shape[1] - 1)
        ref = base[by, bx].astype(np.float32)
    return float(np.clip(ref - scan, 0, 255).mean() / 255.0)


def adaptive_scores(values: dict, min_sep: float = 0.10) -> dict:
    """Per-sheet adaptive marking score.

    The bubbles of one sheet are split into two groups (Otsu's method on the
    1-D darkness values); each bubble's score is its position between the
    "empty" and "marked" group means (0 = like the empty bubbles, 1 = like the
    student's own marks). Without a clear separation (blank sheet, all marks
    alike) an absolute scale is used instead."""
    if not values:
        return {}
    keys = list(values)
    v = np.array([values[k] for k in keys], np.float64)
    order = np.sort(v)
    best, thr = -1.0, None
    for i in range(1, len(order)):
        a, b = order[:i], order[i:]
        between = len(a) * len(b) * (a.mean() - b.mean()) ** 2
        if between > best:
            best, thr = between, (order[i - 1] + order[i]) / 2
    lo_vals, hi_vals = v[v <= thr], v[v > thr]
    if len(hi_vals) and len(lo_vals):
        lo, hi = float(np.median(lo_vals)), float(np.median(hi_vals))
    else:
        lo = hi = 0.0
    if hi - lo >= min_sep and hi >= 0.12:
        sc = np.clip((v - lo) / (hi - lo), 0, 1.2)
    else:
        sc = np.clip(v / 0.45, 0, 1.2)  # absolute fallback (typical full mark ~0.45)
    return {k: float(x) for k, x in zip(keys, sc)}


def sheet_calibration(fills: np.ndarray, p: ReadParams) -> dict | None:
    """How this student marks: the typical darkness of their own marks.

    The answer bubbles are split in two groups (Otsu). With a clear split and
    enough marks, ``typical`` is the median of the marked group. A light
    pencil (typical marks below the fixed "filled" threshold) gets a
    ``scale`` that lifts the whole sheet so its marks read as marks, while the
    empty bubbles stay empty."""
    v = np.sort(np.asarray(fills, np.float64))
    if len(v) < 8:
        return None
    best, cut = -1.0, None
    for i in range(1, len(v)):
        a, b = v[:i], v[i:]
        between = len(a) * len(b) * (a.mean() - b.mean()) ** 2
        if between > best:
            best, cut = between, i
    lo_g, hi_g = v[:cut], v[cut:]
    if len(hi_g) < 5:
        return None
    lo, hi = float(np.median(lo_g)), float(np.median(hi_g))
    if hi - lo < 0.12 or lo >= p.empty_threshold:
        return None
    scale = 1.0
    if hi < p.filled_threshold + 0.06:
        scale = min(2.2, (p.filled_threshold + 0.15) / max(hi, 1e-6))
        top_empty = float(np.percentile(lo_g, 95))
        if top_empty > 0:
            scale = min(scale, 0.95 * p.empty_threshold / top_empty) if top_empty * scale >= p.empty_threshold else scale
        if scale < 1.05:
            scale = 1.0
    return {"typical": round(hi * scale, 3), "empty": round(lo * scale, 3), "scale": round(scale, 3), "marks": int(len(hi_g))}


def classify(ratios: list[float], p: ReadParams, typical: float | None = None) -> dict:
    """Decide which options of one row are marked. Never guesses silently.

    ``typical``: how dark this student's own marks are on this sheet (see
    :func:`sheet_calibration`). With it, a mark much lighter than the
    student's usual ones next to a full one is recognised as an erasure."""
    marked = [i for i, f in enumerate(ratios) if f >= p.filled_threshold]
    uncertain = [i for i, f in enumerate(ratios) if p.empty_threshold < f < p.filled_threshold]
    order = sorted(range(len(ratios)), key=lambda i: ratios[i], reverse=True)
    top = ratios[order[0]] if ratios else 0.0
    second = ratios[order[1]] if len(ratios) > 1 else 0.0
    span = max(p.filled_threshold - p.empty_threshold, 1e-6)
    if not marked and not uncertain:
        conf = min(1.0, (p.empty_threshold - top) / p.empty_threshold + 0.5)
        return {"marked": [], "flag": "blank", "confidence": round(max(0.0, conf), 3)}
    if len(marked) >= 2:
        weakest = min(ratios[i] for i in marked)
        if typical and top >= 0.75 * typical and second < 0.6 * top and second < 0.65 * typical:
            # One mark as dark as this student's others, the rest clearly
            # lighter than any of their marks: erased answers left behind.
            return {"marked": [order[0]], "flag": "ok", "confidence": 0.7, "note": "erasure_ignored"}
        if weakest < 0.75 * top:
            # One strong mark plus clearly weaker ones: an erasure left behind,
            # or a real second answer? Not decidable automatically -> review.
            return {"marked": [order[0]], "flag": "ambiguous", "confidence": round(min(0.5, (top - weakest) / span / 2), 3),
                    "note": "uneven_multiple"}
        return {"marked": marked, "flag": "multiple", "confidence": round(min(1.0, (ratios[marked[1]] - p.empty_threshold) / span), 3)}
    if len(marked) == 1 and not uncertain:
        conf = min(1.0, (top - p.filled_threshold) / span + 0.6) * min(1.0, (top - second) / span)
        return {"marked": marked, "flag": "ok", "confidence": round(max(0.0, min(1.0, conf)), 3)}
    if len(marked) == 1 and top - second >= p.dominance_margin:
        # A clear mark next to a faint one (typically an erasure).
        conf = min(1.0, (top - second) / (2 * p.dominance_margin))
        return {"marked": marked, "flag": "ok", "confidence": round(conf, 3), "note": "faint_mark_ignored"}
    if len(marked) == 1 and typical and top >= 0.75 * typical and second <= 0.55 * top:
        return {"marked": marked, "flag": "ok", "confidence": 0.65, "note": "faint_mark_ignored"}
    return {"marked": marked or [order[0]], "flag": "ambiguous", "confidence": round(min(0.5, abs(top - p.filled_threshold) / span), 3)}


def read_sheet(source: Any, layout: dict, params: ReadParams | dict | None = None, page_index: int = 0, debug: bool = False) -> dict:
    """Recognise one page. Returns a JSON-serialisable result dict.

    Raises ``SheetReadError`` when the page cannot be registered.
    """
    p = params if isinstance(params, ReadParams) else ReadParams.from_dict(params)
    gray = load_gray(source, page_index)
    try:
        al = align(gray, layout)
    except SheetReadError as first:
        # A sheet fed sideways or upside down (or a scanner that turned the
        # page): try the other three orientations before giving up.
        if first.code not in ("markers_missing", "markers_inconsistent", "orientation_unknown", "alignment_failed"):
            raise
        for k in (1, 3, 2):
            try:
                g2 = np.ascontiguousarray(np.rot90(gray, k))
                al = align(g2, layout)
                gray = g2
                break
            except SheetReadError:
                continue
        else:
            raise first
    norm = normalise_illumination(al.warped)
    inner = layout["sampling"]["inner_radius_ratio"]
    reference = (layout.get("registration") or {}).get("mode") == "reference"

    # Imported sheets are aligned to their reference copy precisely; the
    # outline search assumes UniOMR's own circle geometry, so skip it there.
    match = None
    if reference:
        ref = _reference(layout, PX_PER_MM)
        offsets, match, tiles = reference_offsets(norm, ref["canon_norm"], layout)
        if match < RETRY_MATCH:
            # A weak fit (typically a phone photo: perspective, a bent page,
            # lens curvature): refine the whole-page transform by ECC against
            # the blank and keep it if the regions then match better.
            try:
                w2, H2 = _ecc_refine(gray, ref, al.homography, (al.warped.shape[1], al.warped.shape[0]), PX_PER_MM,
                                     levels=((0.15, 60), (0.3, 40), (0.6, 25)))
                n2 = normalise_illumination(w2)
                o2, m2, t2 = reference_offsets(n2, ref["canon_norm"], layout)
                if m2 > match + 0.02:
                    al = AlignResult(w2, H2, al.rotation, al.residual_mm, al.markers)
                    norm, offsets, match, tiles = n2, o2, m2, t2
                    al.markers["refined"] = True
            except (cv2.error, np.linalg.LinAlgError):
                pass
        al.markers["match"] = match
    else:
        offsets, tiles = refine_offsets(norm, layout), {}

    # Every bubble of the sheet in one table, sampled in one vectorised pass.
    keys: list[tuple] = []
    rows: list[tuple[float, float, float]] = []
    blocks: list[str] = []

    def add(key: tuple, o: dict, block: str) -> None:
        keys.append(key)
        rows.append((o["cx"], o["cy"], o["r"]))
        blocks.append(block)

    for q in layout["answers"]:
        for o in q["options"]:
            add(("q", q["question"], o["index"]), o, q["block"])
    n_answers = len(keys)
    for f in layout["id_fields"]:
        for col in f["columns"]:
            for o in col["options"]:
                add(("id", f["kind"], col["position"], o["value"]), o, f["block"])
    n_ids = len(keys)
    vf = layout.get("version_field")
    if vf:
        for o in vf["options"]:
            add(("v", o["value"]), o, vf["block"])
    arr = np.array(rows, np.float64).reshape(-1, 3)
    cx, cy, rr = arr[:, 0], arr[:, 1], arr[:, 2]
    dx, dy = _bubble_offsets(offsets, tiles, blocks, cy)
    fill = fill_ratios(norm, cx + dx, cy + dy, rr, inner, p.pixel_dark_level)
    if reference:
        ref = _reference(layout, PX_PER_MM)
        base_img = ref["canon_norm"]
        # Ink printed inside each empty bubble (letters, outline) on the blank.
        bkey = ("bubbles", arr.tobytes(), inner, p.pixel_dark_level)
        if bkey not in ref["baseline"]:
            ref["baseline"][bkey] = fill_ratios(base_img, cx, cy, rr, inner, p.pixel_dark_level)
        base = ref["baseline"][bkey]
        # Light pencil: per-sheet adaptive scores (answers and IDs separately)
        # see marks that stay below the fixed dark-pixel threshold.
        dark = mean_darknesses(norm, base_img, cx, cy, rr, inner, dx, dy)
        adaptive = adaptive_scores({keys[i]: float(dark[i]) for i in range(n_answers)})
        adaptive.update(adaptive_scores({keys[i]: float(dark[i]) for i in range(n_answers, n_ids)}))
        adapt = np.array([min(1.0, adaptive.get(k, 0.0)) for k in keys], np.float64)
        ok = base < 0.9
        sub = np.where(ok, np.maximum(0.0, (fill - base) / np.where(ok, 1.0 - base, 1.0)), fill)
        fill = np.maximum(sub, adapt)
    # How this student marks (and a lift for a light pencil on our own sheets;
    # imported sheets already use per-sheet adaptive scores above).
    calibration = sheet_calibration(fill[:n_answers], p) if n_answers else None
    strong = int((fill[:n_answers] >= p.filled_threshold).sum()) if n_answers else 0
    # Without a calibration, only a sheet with (almost) no dark marks gets the
    # second look: one with a few clear marks and a faint one must keep the
    # faint one unclear, not darken it into an answer.
    if not reference and n_answers and ((calibration is None and strong < 3) or (calibration is not None and calibration["scale"] > 1.0)):
        # Few or faint marks at the usual dark level: a very light pencil (or
        # a pale scan) may sit just above it. Look again with a lenient level
        # and use it only if it finds a clear group of marks.
        lenient = fill_ratios(norm, cx + dx, cy + dy, rr, inner, min(225, p.pixel_dark_level + 60))
        cal2 = sheet_calibration(lenient[:n_answers], p)
        if cal2 and cal2["typical"] - cal2["empty"] >= 0.25 and (calibration is None or cal2["typical"] > calibration["typical"]):
            fill, calibration = lenient, {**cal2, "lenient": True}
    if calibration and not reference and calibration["scale"] > 1.0:
        fill = np.minimum(1.0, fill * calibration["scale"])
    typical = calibration["typical"] if calibration else None
    values = fill.tolist()
    local_error = max((float(np.hypot(*v)) for v in offsets.values()), default=0.0)

    answers = []
    i = 0
    for q in layout["answers"]:
        ratios = values[i : i + len(q["options"])]
        i += len(q["options"])
        c = classify(ratios, p, typical)
        if not reference and c["flag"] == "ok" and typical and max(ratios) < LIGHTER_SHARE * typical and c.get("note") != "erasure_ignored":
            # Far lighter than this student's own marks on this sheet: a faint
            # or half mark, or one rubbed out. Read it, but ask a person.
            c["confidence"] = min(c["confidence"], 0.45)
            c.setdefault("note", "lighter_than_usual")
        if reference and c["flag"] == "ok" and max(ratios) < 0.8 and c.get("note") != "erasure_ignored":
            # Much lighter than this student's other marks (scores are relative
            # to the sheet's own marks): possibly an erasure left behind.
            c["confidence"] = min(c["confidence"], 0.4)
            c.setdefault("note", "lighter_than_usual")
        # Answers are reported with canonical letters A-E (by option index),
        # independent of the printed label set (Latin, Arabic or numeric).
        labels = [CANONICAL[i] for i in c["marked"]]
        answers.append(
            {
                "question": q["question"],
                "detected": "".join(labels) if c["flag"] in ("ok", "multiple") else "",
                "candidate": "".join(labels) if c["flag"] == "ambiguous" else None,
                "indices": c["marked"] if c["flag"] in ("ok", "multiple") else [],
                "flag": c["flag"],
                "confidence": c["confidence"],
                "ratios": [round(r, 3) for r in ratios],
                "needs_review": c["flag"] in ("ambiguous",) or (c["flag"] == "ok" and c["confidence"] < p.review_confidence),
                **({"note": c["note"]} if "note" in c else {}),
            }
        )

    if not reference and n_answers:
        faint = faint_marks(mean_levels(norm, (cx + dx)[:n_answers], (cy + dy)[:n_answers], rr[:n_answers], inner), fill[:n_answers], p)
        j = 0
        for q, a in zip(layout["answers"], answers):
            k = len(q["options"])
            hit = [o for o in range(k) if faint[j + o]]
            j += k
            if hit and a["flag"] == "blank":
                # Looks blank at the usual darkness, but a light mark is there.
                a.update(flag="ambiguous", candidate="".join(CANONICAL[o] for o in hit), needs_review=True,
                         confidence=min(a["confidence"], 0.3), note="faint_mark")

    ids = {}
    for f in layout["id_fields"]:
        digits, flags, confs, ratios_all = [], [], [], []
        for col in f["columns"]:
            ratios = values[i : i + len(col["options"])]
            i += len(col["options"])
            c = classify(ratios, p)
            ratios_all.append([round(r, 3) for r in ratios])
            flags.append(c["flag"])
            confs.append(c["confidence"])
            digits.append(col["options"][c["marked"][0]]["value"] if c["flag"] == "ok" else "?")
        value = "".join(digits)
        complete = all(fl == "ok" for fl in flags)
        # An ID column left entirely blank at the end is allowed (shorter IDs).
        stripped = value.rstrip("?") if all(fl == "blank" for fl in flags[len(value.rstrip("?")) :]) else value
        ids[f["kind"]] = {
            "value": stripped if "?" not in stripped else value,
            "complete": complete or ("?" not in stripped and len(stripped) > 0),
            "flags": flags,
            "confidence": round(min(confs) if confs else 0.0, 3),
            "ratios": ratios_all,
        }

    version = None
    if vf:
        ratios = values[i : i + len(vf["options"])]
        c = classify(ratios, p)
        version = {"value": vf["options"][c["marked"][0]]["value"] if c["flag"] == "ok" else "", "flag": c["flag"],
                   "confidence": c["confidence"], "ratios": [round(r, 3) for r in ratios]}

    qr_info = decode_qr(al.warped, layout, gray=gray, homography=al.homography)
    warnings = []
    if match is not None and match < 0.30:
        warnings.append({"code": "alignment_poor", "message": f"Scan does not match the blank sheet well (score {match}); check the page"})
    elif match is None and local_error > p.max_alignment_error_mm - 1e-6:
        warnings.append({"code": "alignment_poor", "message": f"Bubble grid is offset {local_error:.2f} mm from the registration markers"})
    if layout.get("qr") and qr_info is None:
        warnings.append({"code": "qr_unreadable", "message": "QR code could not be decoded"})
    elif qr_info and qr_info.get("layout_id") != layout["layout_id"]:
        warnings.append({"code": "layout_mismatch", "message": f"QR names layout {qr_info.get('layout_id')}, not {layout['layout_id']}"})

    result = {
        "layout_id": layout["layout_id"],
        "rotation": al.rotation,
        "alignment_error_mm": round(local_error, 3),
        "block_offsets_mm": {k: [round(v[0], 3), round(v[1], 3)] for k, v in offsets.items()},
        **({"strip_offsets_mm": {k: [[round(c, 2) for c in p] for p in v] for k, v in tiles.items()}} if tiles else {}),
        "skew_residual_mm": al.residual_mm,
        "markers": al.markers,
        "qr": qr_info,
        "answers": answers,
        "ids": ids,
        "version": version,
        "warnings": warnings,
        "calibration": calibration,
        # Every bubble's darkness, for spotting the same sheet scanned twice.
        "signature": [round(float(x), 2) for x in fill],
        "needs_review": any(a["needs_review"] for a in answers) or bool(warnings)
        or any(not v["complete"] for v in ids.values()),
        "params": asdict(p),
    }
    if debug:
        result["_warped"] = al.warped
        result["_norm"] = norm
    return result


def decode_qr(warped: np.ndarray, layout: dict, ppm: float = PX_PER_MM, gray: np.ndarray | None = None,
              homography: np.ndarray | None = None) -> dict | None:
    """Decode the sheet QR code from its known rectangle.

    Several attempts, cheapest first: the aligned page crop, an enlarged crop,
    a binarised crop, and (when the original scan is given) a fresh
    high-resolution warp of just the QR area from the source image.
    """
    from ..pdf.renderer import parse_qr_payload

    q = layout.get("qr")
    if not q:
        return None
    m = 4.0
    x0, y0 = int(max(0, (q["x"] - m) * ppm)), int(max(0, (q["y"] - m) * ppm))
    x1, y1 = int((q["x"] + q["size"] + m) * ppm), int((q["y"] + q["size"] + m) * ppm)
    crop = warped[y0:y1, x0:x1]

    def candidates():
        yield crop
        yield cv2.resize(crop, None, fx=2, fy=2, interpolation=cv2.INTER_CUBIC)
        _, bw = cv2.threshold(cv2.GaussianBlur(crop, (3, 3), 0), 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
        yield cv2.resize(bw, None, fx=2, fy=2, interpolation=cv2.INTER_NEAREST)
        if gray is not None and homography is not None:
            hi = 20.0  # px per mm for the QR-only re-warp
            scale = np.array([[hi / ppm, 0, -(q["x"] - m) * hi], [0, hi / ppm, -(q["y"] - m) * hi], [0, 0, 1]], np.float64)
            size = int((q["size"] + 2 * m) * hi)
            re = cv2.warpPerspective(gray, scale @ homography, (size, size), flags=cv2.INTER_CUBIC, borderValue=255)
            yield re
            _, rb = cv2.threshold(re, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
            yield rb

    # Two independent detectors: the classic one and the ArUco-based one
    # (different finder-pattern search), each on every candidate image.
    detectors = [cv2.QRCodeDetector()]
    if hasattr(cv2, "QRCodeDetectorAruco"):
        detectors.append(cv2.QRCodeDetectorAruco())
    imgs: list = []

    def all_candidates():
        yield from imgs
        for img in candidates():
            imgs.append(img)
            yield img
        extra = cv2.resize(crop, None, fx=1.5, fy=1.5, interpolation=cv2.INTER_LINEAR)
        imgs.append(extra)
        yield extra

    for n, det in enumerate(detectors):
        for img in (all_candidates() if n == 0 else imgs):
            try:
                text, _, _ = det.detectAndDecode(img)
            except cv2.error:
                continue
            if text:
                parsed = parse_qr_payload(text)
                return parsed or {"raw": text}
    return None


def debug_overlay(result: dict, layout: dict) -> bytes:
    """PNG of the aligned page with detected marks highlighted (for debugging/review)."""
    warped = result["_warped"]
    img = cv2.cvtColor(warped, cv2.COLOR_GRAY2BGR)
    colors = {"ok": (60, 170, 60), "blank": (160, 160, 160), "multiple": (0, 120, 255), "ambiguous": (0, 0, 230)}
    by_q = {a["question"]: a for a in result["answers"]}
    for q in layout["answers"]:
        a = by_q[q["question"]]
        for o in q["options"]:
            chosen = o["index"] in a["indices"] or (a["flag"] == "ambiguous")
            if not chosen and a["flag"] != "blank":
                continue
            col = colors[a["flag"]]
            cv2.circle(img, (int(o["cx"] * PX_PER_MM), int(o["cy"] * PX_PER_MM)), int(o["r"] * PX_PER_MM) + 2, col, 2)
    ok, buf = cv2.imencode(".png", img)
    return buf.tobytes()


# ----------------------------------------------------------------- photo check
def _sharpness(norm: np.ndarray) -> float:
    """Edge contrast of the printed lines: the 95th percentile of the gradient
    magnitude on the aligned, lighting-flattened page (high = sharp)."""
    g = cv2.GaussianBlur(norm, (3, 3), 0).astype(np.float32)
    mag = cv2.magnitude(cv2.Sobel(g, cv2.CV_32F, 1, 0, ksize=3), cv2.Sobel(g, cv2.CV_32F, 0, 1, ksize=3))
    return float(np.percentile(mag, 99.5))


def photo_check(source: Any, layout: dict, ppm: float = PX_PER_MM) -> dict:
    """Quick check of one photo as it arrives from a phone: is the whole sheet
    in it, lined up, sharp and lit well enough to read? Runs the real reader,
    so what passes here reads the same way later. Returns ``{"ok", "issue"}``
    with issue one of ``no_sheet``, ``misaligned``, ``blurry``, ``dark``."""
    try:
        r = read_sheet(source, layout, debug=True)
    except SheetReadError as exc:
        return {"ok": False, "issue": "no_sheet", "code": exc.code}
    page, norm = r["_warped"], r["_norm"]
    out: dict = {"ok": True, "issue": None, "sharpness": round(_sharpness(norm), 1),
                 "brightness": round(float(np.percentile(page, 90)), 1), "match": r["markers"].get("match")}
    if any(w["code"] == "alignment_poor" for w in r["warnings"]):
        return {**out, "ok": False, "issue": "misaligned"}
    if out["brightness"] < PHOTO_MIN_BRIGHTNESS:
        return {**out, "ok": False, "issue": "dark"}
    if out["sharpness"] < PHOTO_MIN_SHARPNESS:
        return {**out, "ok": False, "issue": "blurry"}
    return out


PHOTO_MIN_BRIGHTNESS = 70.0
PHOTO_MIN_SHARPNESS = 80.0
