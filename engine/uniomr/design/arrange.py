"""Automatic arrangement helpers for the sheet designer.

* ``autofit_answers`` picks the column count and bubble metrics that give the
  largest readable bubbles for an answer block inside a region.
* ``arrange`` lays out all blocks for a given student-information position
  (top / bottom / left / right). Users can still drag blocks afterwards.
* ``default_design`` builds a sensible starting sheet.
"""

from __future__ import annotations

import copy
import math

from .compiler import BLOCK_PADDING, QR_SERIAL_H, answers_geometry, block_bbox, body_area
from .model import DEFAULT_INSTRUCTIONS, new_block_id, normalize_block, normalize_design

GAP = 4.0  # spacing between arranged blocks (mm)


def _floor2(v: float) -> float:
    return math.floor(v * 100 + 1e-6) / 100


def _fit_metrics(d: float) -> dict:
    return {
        "bubble_d": round(d, 2),
        "bubble_gap": round(max(1.0, d * 0.42), 2),
        "row_pitch": round(d + max(1.1, d * 0.38), 2),
    }


BUBBLE_MAX = {"auto": 5.8, "small": 3.6, "medium": 4.6, "large": 5.4}


def autofit_answers(block: dict, region_w: float, region_h: float, max_d: float = 5.2) -> dict | None:
    """Return a copy of ``block`` resized to fit ``region_w`` x ``region_h``.

    Prefers the largest bubble diameter (accuracy and ease of marking), then
    fewer columns. Returns ``None`` if nothing readable (d >= 2.6 mm) fits.
    """
    best = None
    count = block["question_count"]
    digits = len(str(block["question_start"] + count - 1))
    for columns in range(1, 9):
        if columns > count:
            break
        d = max_d
        while d >= 2.6 - 1e-9:
            cand = dict(block)
            cand.update(_fit_metrics(d))
            cand["columns"] = columns
            cand["number_w"] = round(1.8 * digits + 3.0, 1)
            cand["column_gap"] = round(max(3.0, d * 0.9), 1)
            g = answers_geometry(cand)
            _, _, w, h = g["bbox"]
            if w <= region_w + 1e-6 and h <= region_h + 1e-6:
                # Spread spare vertical space into row pitch (up to 2.1x d) so
                # the answers use the whole page instead of leaving a gap.
                rows = g["rows"]
                header = h - 2 * BLOCK_PADDING - rows * cand["row_pitch"]
                spare_pitch = (region_h - 2 * BLOCK_PADDING - header) / rows
                cand["row_pitch"] = _floor2(min(max(cand["row_pitch"], spare_pitch), d * 2.1))
                # Spread spare horizontal space into column gaps (up to 22 mm).
                cols = g["columns"]
                if cols > 1:
                    cw = (w - 2 * BLOCK_PADDING - (cols - 1) * cand["column_gap"]) / cols
                    spare_gap = (region_w - 2 * BLOCK_PADDING - cols * cw) / (cols - 1)
                    cand["column_gap"] = _floor2(min(max(cand["column_gap"], spare_gap), 22.0))
                score = (round(d, 2), -columns)
                if best is None or score > best[0]:
                    best = (score, cand)
                break
            d -= 0.1
    return best[1] if best else None


# ------------------------------------------------------------------ arrange
def _size(b: dict) -> tuple[float, float]:
    _, _, w, h = block_bbox(b)
    return w, h


def _place(b: dict, x: float, y: float) -> None:
    b["x"], b["y"] = round(x, 2), round(y, 2)


def _stack(blocks: list[dict], x: float, y: float, gap: float = GAP) -> float:
    """Place blocks vertically from (x, y); return the y after the last gap."""
    for b in blocks:
        _place(b, x, y)
        y += _size(b)[1] + gap
    return y


def _row(blocks: list[dict], x: float, y: float, gap: float = GAP) -> float:
    for b in blocks:
        _place(b, x, y)
        x += _size(b)[0] + gap
    return x


def _candidates(position: str, body, infos, side, texts):
    """Yield (name, place_fn) pairs. Each place_fn positions every non-answer
    block (left-to-right, top-down orientation) and returns the answer region."""
    bx, by, bw, bh = body
    side_w = max([_size(b)[0] for b in side] + [0])

    if position in ("left", "right"):

        def column(text_in_column: bool, side_in_row: bool, info_cols: int = 1):
            row_w = sum(_size(b)[0] for b in side) + GAP * max(0, len(side) - 1)
            col_w = max(row_w if side_in_row else side_w, 58.0)

            def place():
                fw = (col_w - (info_cols - 1) * GAP) / info_cols
                if fw < 34:
                    return None
                for i, f in enumerate(infos):
                    r, c = divmod(i, info_cols)
                    f["w"], f["h"] = round(fw, 2), 9.0
                    _place(f, bx + c * (fw + GAP), by + r * 11.5)
                y = by + math.ceil(len(infos) / info_cols) * 11.5 + 1.5
                if side_in_row:
                    _row(side, bx + (col_w - row_w) / 2, y)
                    y += max([_size(b)[1] for b in side] + [0]) + GAP
                else:
                    for b in side:
                        _place(b, bx + (col_w - _size(b)[0]) / 2, y)
                        y += _size(b)[1] + GAP
                ax, ay = bx + col_w + GAP, by
                for t in texts:
                    if text_in_column:
                        t["w"] = col_w
                        _place(t, bx, y)
                        y += t["h"] + GAP
                    else:
                        t["w"], t["h"] = bw - col_w - GAP, min(t["h"], 24.0)
                        _place(t, ax, ay)
                        ay += t["h"] + GAP
                return (ax, ay, bw - col_w - GAP, by + bh - ay)
            return place

        yield "column+text", column(True, False)
        yield "column", column(False, False)
        yield "wide-column+text", column(True, True)
        yield "wide-column", column(False, True)
        yield "wide-column-2", column(False, True, 2)
        return

    # top: info fields first, answers below.
    per_row = 2 if bw >= 150 else 1
    fw = (bw - (per_row - 1) * GAP) / per_row
    info_h = (math.ceil(len(infos) / per_row) * 11.5 + 1.5) if infos else 0.0

    def info_band():
        for i, f in enumerate(infos):
            r, c = divmod(i, per_row)
            f["w"], f["h"] = round(fw, 2), 9.0
            _place(f, bx + c * (fw + GAP), by + r * 11.5)
        return by + info_h

    def side_column(text_in_column: bool):
        def place():
            y0 = info_band()
            col_w = max([side_w] + [40.0 if texts and text_in_column else 0])
            y = y0
            for b in side:
                _place(b, bx + (col_w - _size(b)[0]) / 2, y)
                y += _size(b)[1] + GAP
            ax, ay = bx + col_w + GAP, y0
            for t in texts:
                if text_in_column:
                    t["w"] = col_w
                    _place(t, bx, y)
                    y += t["h"] + GAP
                else:
                    t["w"], t["h"] = bw - col_w - GAP, min(t["h"], 24.0)
                    _place(t, ax, ay)
                    ay += t["h"] + GAP
            return (ax, ay, bw - col_w - GAP, by + bh - ay)
        return place

    def side_band():
        y0 = info_band()
        x_end = _row(side, bx, y0)
        band_h = max([_size(b)[1] for b in side] + [0])
        ty = y0
        for t in texts:
            room = bx + bw - x_end
            if room >= 40:
                t["w"], t["h"] = round(room, 2), min(t["h"], band_h or t["h"])
                _place(t, x_end, ty)
            else:
                t["w"], t["h"] = bw, min(t["h"], 24.0)
                _place(t, bx, y0 + band_h + GAP)
                band_h += t["h"] + GAP
        ay = y0 + band_h + (GAP if band_h else 0)
        return (bx, ay, bw, by + bh - ay)

    def combined_band():
        side_total = sum(_size(b)[0] for b in side) + GAP * len(side)
        info_w = bw - side_total
        if infos and info_w < 50:
            return None
        stacked_h = len(infos) * 11.5 - 2.5 if infos else 0
        for f in infos:
            f["w"], f["h"] = round(info_w, 2), 9.0
        _stack(infos, bx, by, 2.5)
        _row(side, bx + info_w + (GAP if infos else 0), by)
        y = by + max([stacked_h] + [_size(b)[1] for b in side]) + GAP
        for t in texts:
            t["w"], t["h"] = bw, min(t["h"], 24.0)
            _place(t, bx, y)
            y += t["h"] + GAP
        return (bx, y, bw, by + bh - y)

    yield "side-column", side_column(True)
    yield "side-column-text-top", side_column(False)
    yield "side-band", side_band
    yield "combined-band", combined_band


def _transform(blocks: list[dict], body, flip_x: bool, flip_y: bool) -> None:
    bx, by, bw, bh = body
    for b in blocks:
        w, h = _size(b)
        if flip_x:
            b["x"] = bx + bw - (b["x"] - bx) - w
        if flip_y:
            b["y"] = by + bh - (b["y"] - by) - h
        b["x"], b["y"] = round(b["x"], 2), round(b["y"], 2)


def _fit_sections(secs: list[dict], region: tuple, max_d: float) -> bool:
    """Fit one or more answer blocks (sections) stacked in ``region`` with the
    same bubble size; each section gets height in proportion to its rows."""
    rx, ry, rw, rh = region
    if len(secs) == 1:
        fitted = autofit_answers(secs[0], rw, rh, max_d)
        if fitted is None:
            return False
        secs[0].update({k: v for k, v in fitted.items() if k not in ("id", "type", "x", "y")})
        aw, _ = _size(secs[0])
        _place(secs[0], rx + max(0.0, (rw - aw) / 2), ry)
        return True
    gap = GAP
    avail = rh - gap * (len(secs) - 1)
    weight = [s["question_count"] + (2.5 if s["title"] else 0) for s in secs]
    total = sum(weight)
    d = max_d
    while d >= 2.6 - 1e-9:
        fits = []
        for s, w in zip(secs, weight):
            f = autofit_answers(s, rw, avail * w / total, d)
            if f is None:
                break
            fits.append(f)
        if len(fits) == len(secs):
            common = min(f["bubble_d"] for f in fits)
            fits = [autofit_answers(s, rw, avail * w / total, common) for s, w in zip(secs, weight)]
            if all(fits):
                y = ry
                for s, f in zip(secs, fits):
                    s.update({k: v for k, v in f.items() if k not in ("id", "type", "x", "y")})
                    aw, ah = _size(s)
                    _place(s, rx + max(0.0, (rw - aw) / 2), y)
                    y += ah + gap
                return True
        d -= 0.3
    return False


def arrange(design: dict, info_position: str = "top") -> tuple[dict, list[str]]:
    """Rearrange every block of ``design`` for the given info position.

    Several candidate arrangements are generated; each is compiled and the
    error-free candidate with the largest bubbles wins. Returns
    ``(design, notes)``; if nothing fits, the best attempt is returned with a
    note and the compiler's issues explain what to change.
    """
    from .compiler import validate  # local import to avoid a cycle at import time

    if info_position not in ("top", "bottom", "left", "right"):
        raise ValueError("info_position must be top, bottom, left or right")
    base = normalize_design(design)
    notes: list[str] = []
    answers = [b for b in base["blocks"] if b["type"] == "answers"]
    if not answers:
        return base, ["No answer block to arrange."]
    sections = len(answers) > 1 and any(a["title"] or a["options"] != answers[0]["options"] or a["label_set"] != answers[0]["label_set"]
                                        for a in answers)
    if len(answers) > 1 and not sections:
        # Plain split blocks of the same kind: one block reads best.
        start = min(a["question_start"] for a in answers)
        end = max(a["question_start"] + a["question_count"] - 1 for a in answers)
        keep = answers[0]
        keep["question_start"], keep["question_count"] = start, end - start + 1
        base["blocks"] = [b for b in base["blocks"] if b["type"] != "answers" or b is keep]
        notes.append("Answer blocks were merged into one block.")

    body = body_area(base)
    rtl = base["header"]["direction"] == "rtl"
    best = None
    names = [n for n, _ in _candidates(info_position, body, [], [], [])]
    for name in names:
        d = copy.deepcopy(base)
        blocks = d["blocks"]
        infos = [b for b in blocks if b["type"] == "info_field"]
        side = sorted((b for b in blocks if b["type"] == "id_grid"), key=lambda b: b["kind"] != "student_id")
        side += [b for b in blocks if b["type"] in ("version_grid", "qr")]
        side += [b for b in blocks if b["type"] == "stamp"]
        texts = [b for b in blocks if b["type"] == "text"]
        secs = sorted((b for b in blocks if b["type"] == "answers"), key=lambda b: b["question_start"])
        ans = secs[0]
        place = dict(_candidates(info_position, body, infos, side, texts))[name]
        region = place()
        if region is None:
            continue
        if not _fit_sections(secs, region, BUBBLE_MAX[base["style"]["bubble_size"]]):
            continue
        others = [b for b in blocks]
        flip_x = (info_position == "right") or (rtl and info_position in ("top", "bottom"))
        _transform(others, body, flip_x=flip_x, flip_y=info_position == "bottom")
        errors = [i for i in validate(d) if i["level"] == "error"]
        score = (len(errors) == 0, -len(errors), ans["bubble_d"], -ans["columns"])
        if best is None or score > best[0]:
            best = (score, d)
    if best is None:
        notes.append("Questions do not fit on one page at a readable bubble size; reduce fields, split questions, or use landscape.")
        return base, notes
    if not best[0][0]:
        notes.append("No arrangement is free of layout errors; see the issues list.")
    best[1]["preset"] = info_position
    return best[1], notes


def default_design(question_count: int = 50, options: int = 4, orientation: str = "portrait", language: str = "bilingual",
                   id_digits: int | None = None) -> dict:
    instructions = (
        DEFAULT_INSTRUCTIONS["en"] if language == "en" else DEFAULT_INSTRUCTIONS["ar"] if language == "ar"
        else DEFAULT_INSTRUCTIONS["ar"] + "\n" + DEFAULT_INSTRUCTIONS["en"]
    )
    blocks = [
        {"type": "info_field", "key": "student_name"},
        {"type": "info_field", "key": "department"},
        {"type": "info_field", "key": "stage"},
        {"type": "info_field", "key": "section"},
        {"type": "info_field", "key": "subject"},
        {"type": "info_field", "key": "signature"},
        {"type": "id_grid", "kind": "student_id", "digits": id_digits or 8},
        {"type": "qr", "size": 20},
        {"type": "text", "h": 34, "text": instructions, "font_size": 7},
        {"type": "answers", "question_count": question_count, "options": options},
    ]
    design = normalize_design(
        {
            "language": language,
            "page": {"orientation": orientation},
            "blocks": [dict(b, id=new_block_id(b["type"])) for b in blocks],
        }
    )
    design, _ = arrange(design, "top")
    return design


def add_block(design: dict, block_type: str, **attrs) -> dict:
    """Add a new block near the top-left of the body area."""
    design = normalize_design(design)
    bx, by, _, _ = body_area(design)
    b = normalize_block({"type": block_type, "x": bx, "y": by, **attrs})
    if b is None:
        raise ValueError(f"Unknown block type: {block_type}")
    design["blocks"].append(b)
    return design


__all__ = ["autofit_answers", "arrange", "default_design", "add_block", "QR_SERIAL_H"]


# Elements a non-technical user can switch on/off with one click.
HEADER_TOGGLES = {
    "logo": ("show_logo",),
    "university": ("show_university", "show_university_alt"),
    "college": ("show_college", "show_department"),
    "exam_header": ("show_exam_header",),
}
BLOCK_TOGGLES = {
    "qr": {"type": "qr", "size": 20},
    "student_id": {"type": "id_grid", "kind": "student_id", "digits": 8},
    "exam_code": {"type": "id_grid", "kind": "exam_code", "digits": 4},
    "instructions": {"type": "text", "h": 30, "font_size": 7},
    "version": {"type": "version_grid", "versions": 2},
    "stamp_committee": {"type": "stamp", "kind": "committee"},
    "stamp_department": {"type": "stamp", "kind": "department"},
}
INFO_KEYS = ("student_name", "department", "stage", "section", "subject", "date", "signature")


def element_state(design: dict) -> dict[str, bool]:
    d = normalize_design(design)
    out = {k: all(d["header"][f] for f in fields) and d["header"]["enabled"] for k, fields in HEADER_TOGGLES.items()}
    out["header"] = d["header"]["enabled"]
    out["footer"] = d["footer"]["enabled"]
    for k, spec in BLOCK_TOGGLES.items():
        out[k] = any(b["type"] == spec["type"] and b.get("kind", spec.get("kind")) == spec.get("kind") for b in d["blocks"])
    for k in INFO_KEYS:
        out[f"field:{k}"] = any(b["type"] == "info_field" and b["key"] == k for b in d["blocks"])
    return out


def toggle_element(design: dict, element: str, on: bool, id_digits: int | None = None) -> tuple[dict, list[str]]:
    """Switch one sheet element on/off. Adding or removing a block re-runs
    the design's auto-arrange preset so the sheet stays valid."""
    d = normalize_design(design)
    if element in ("header", "footer"):
        d[element]["enabled"] = bool(on)
        return d, []
    if element in HEADER_TOGGLES:
        if on:
            d["header"]["enabled"] = True
        for f in HEADER_TOGGLES[element]:
            d["header"][f] = bool(on)
        return d, []
    if element in BLOCK_TOGGLES:
        spec = BLOCK_TOGGLES[element]
        match = lambda b: b["type"] == spec["type"] and b.get("kind", spec.get("kind")) == spec.get("kind")  # noqa: E731
    elif element.startswith("field:") and element[6:] in INFO_KEYS:
        key = element[6:]
        spec = {"type": "info_field", "key": key}
        match = lambda b: b["type"] == "info_field" and b["key"] == key  # noqa: E731
    else:
        raise ValueError(f"Unknown element: {element}")
    present = any(match(b) for b in d["blocks"])
    if on and not present:
        attrs = dict(spec)
        if element == "student_id" and id_digits:
            attrs["digits"] = id_digits
        if element == "instructions":
            from .model import DEFAULT_INSTRUCTIONS

            lang = d["language"]
            attrs["text"] = DEFAULT_INSTRUCTIONS["en"] if lang == "en" else DEFAULT_INSTRUCTIONS["ar"] if lang == "ar" else \
                DEFAULT_INSTRUCTIONS["ar"] + "\n" + DEFAULT_INSTRUCTIONS["en"]
        d["blocks"].append(normalize_block({**attrs, "id": new_block_id(spec["type"])}))
    elif not on and present:
        d["blocks"] = [b for b in d["blocks"] if not match(b)]
    else:
        return d, []
    return arrange(d, d["preset"])
