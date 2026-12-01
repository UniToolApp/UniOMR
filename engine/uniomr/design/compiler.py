"""Layout compiler: design document -> machine-readable layout definition.

The *layout* is the contract between the sheet generator and the recognition
engine. It lists the exact position (millimetres, top-left page origin) of:

* the four corner registration markers (fiducials),
* every answer bubble, keyed by question number and option index,
* every identification bubble (student ID / exam code digits),
* the QR code and the handwritten text fields.

The PDF renderer draws bubbles *from the layout*, and the OMR reader samples
bubbles *from the layout*, so the two can never disagree. A layout is
immutable; its ``layout_id`` is a hash of its geometry and is printed in the
sheet's QR code so a scanned page identifies its own layout.
"""

from __future__ import annotations

import hashlib
import json
import math
from typing import Any

from .model import LABEL_SETS, VERSION_LETTERS, normalize_design, page_size

LAYOUT_SCHEMA = "uniomr.layout/1"
BLOCK_PADDING = 2.5
ID_TITLE_H = 5.0
ID_BOX_H = 6.0
ID_BOX_GAP = 1.5
ANSWER_HEADER_H = 4.5
SECTION_TITLE_H = 5.5
FOOTER_H = 6.0
FIDUCIAL_CLEARANCE = 1.5
QR_SERIAL_H = 4.0
# Fraction of the bubble radius that the reader samples. The printed outline
# sits at r, so sampling inside 0.7 r excludes it even with small misalignment.
SAMPLING_INNER_RATIO = 0.7

OMR_BLOCKS = ("answers", "id_grid", "qr", "version_grid")
VERSION_TITLE_H = 4.5


# ------------------------------------------------------------------ geometry
def _r(v: float) -> float:
    return round(v, 3)


def answers_geometry(b: dict) -> dict:
    count = b["question_count"]
    columns = max(1, min(b["columns"], count))
    rows = math.ceil(count / columns)
    columns = math.ceil(count / rows)  # drop columns that would be empty
    n, d, gap = b["options"], b["bubble_d"], b["bubble_gap"]
    pitch, cg, nw = b["row_pitch"], b["column_gap"], b["number_w"]
    title_h = SECTION_TITLE_H if b.get("title") else 0.0
    header_h = (ANSWER_HEADER_H if b["label_style"] == "header" else 0.0) + title_h
    colw = nw + n * d + (n - 1) * gap
    w = 2 * BLOCK_PADDING + columns * colw + (columns - 1) * cg
    h = 2 * BLOCK_PADDING + header_h + rows * pitch
    labels = LABEL_SETS[b["label_set"]][:n]
    questions = []
    for i in range(count):
        col, row = divmod(i, rows)
        col_x = b["x"] + BLOCK_PADDING + col * (colw + cg)
        cy = b["y"] + BLOCK_PADDING + header_h + row * pitch + pitch / 2
        questions.append(
            {
                "question": b["question_start"] + i,
                "block": b["id"],
                "number_anchor": [_r(col_x + nw - 1.4), _r(cy)],
                "options": [
                    {
                        "index": k,
                        "label": labels[k],
                        "cx": _r(col_x + nw + d / 2 + k * (d + gap)),
                        "cy": _r(cy),
                        "r": _r(d / 2),
                    }
                    for k in range(n)
                ],
            }
        )
    header_labels = []
    if header_h:
        for col in range(columns):
            col_x = b["x"] + BLOCK_PADDING + col * (colw + cg)
            for k in range(n):
                header_labels.append(
                    {"label": labels[k], "x": _r(col_x + nw + d / 2 + k * (d + gap)), "y": _r(b["y"] + BLOCK_PADDING + title_h + (header_h - title_h) / 2)}
                )
    rtl = b["direction"] == "rtl" or (b["direction"] == "auto" and b["label_set"] in ("arabic", "truefalse_ar"))
    if rtl:
        # Mirror horizontally inside the block: numbers on the right, option
        # index 0 right-most, first column right-most.
        def mx(v: float) -> float:
            return _r(2 * b["x"] + w - v)

        for q in questions:
            q["number_anchor"][0] = mx(q["number_anchor"][0])
            for o in q["options"]:
                o["cx"] = mx(o["cx"])
        for hl in header_labels:
            hl["x"] = mx(hl["x"])
    for q in questions:
        q["number_align"] = "left" if rtl else "right"
    return {
        "bbox": (b["x"], b["y"], _r(w), _r(h)),
        "direction": "rtl" if rtl else "ltr",
        "rows": rows,
        "columns": columns,
        "questions": questions,
        "header_labels": header_labels,
        "title": b.get("title") or "",
        "title_anchor": [_r(b["x"] + w / 2), _r(b["y"] + BLOCK_PADDING + title_h / 2)] if title_h else None,
    }


def id_grid_geometry(b: dict) -> dict:
    digits, cp, rp = b["digits"], b["col_pitch"], b["row_pitch"]
    box_block = (ID_BOX_H + ID_BOX_GAP) if b["write_boxes"] else 0.0
    w = 2 * BLOCK_PADDING + digits * cp
    h = 2 * BLOCK_PADDING + ID_TITLE_H + box_block + 10 * rp
    x0, y0 = b["x"] + BLOCK_PADDING, b["y"] + BLOCK_PADDING
    columns = []
    for j in range(digits):
        cx = x0 + j * cp + cp / 2
        col = {
            "position": j,
            "options": [
                {"value": str(v), "cx": _r(cx), "cy": _r(y0 + ID_TITLE_H + box_block + v * rp + rp / 2), "r": _r(b["bubble_d"] / 2)}
                for v in range(10)
            ],
        }
        if b["write_boxes"]:
            col["write_box"] = [_r(x0 + j * cp + 0.5), _r(y0 + ID_TITLE_H), _r(cp - 1.0), ID_BOX_H]
        columns.append(col)
    return {"bbox": (b["x"], b["y"], _r(w), _r(h)), "columns": columns, "title_anchor": [_r(b["x"] + w / 2), _r(y0 + ID_TITLE_H / 2)]}


def version_geometry(b: dict) -> dict:
    """One row of bubbles A, B, (C, D) under a title: which question-paper
    version (form) the student answered."""
    n, d, gap = b["versions"], b["bubble_d"], b["bubble_gap"]
    row_w = n * d + (n - 1) * gap
    w = max(row_w, 24.0) + 2 * BLOCK_PADDING
    h = 2 * BLOCK_PADDING + VERSION_TITLE_H + d + 1.0
    x0 = b["x"] + (w - row_w) / 2
    cy = b["y"] + BLOCK_PADDING + VERSION_TITLE_H + 0.5 + d / 2
    options = [{"value": VERSION_LETTERS[k], "cx": _r(x0 + d / 2 + k * (d + gap)), "cy": _r(cy), "r": _r(d / 2)} for k in range(n)]
    return {"bbox": (b["x"], b["y"], _r(w), _r(h)), "options": options,
            "title_anchor": [_r(b["x"] + w / 2), _r(b["y"] + BLOCK_PADDING + VERSION_TITLE_H / 2)]}


def block_bbox(b: dict) -> tuple[float, float, float, float]:
    t = b["type"]
    if t == "version_grid":
        return version_geometry(b)["bbox"]
    if t == "answers":
        return answers_geometry(b)["bbox"]
    if t == "id_grid":
        return id_grid_geometry(b)["bbox"]
    if t == "qr":
        return (b["x"], b["y"], b["size"], b["size"] + (QR_SERIAL_H if b["show_serial"] else 0))
    return (b["x"], b["y"], b["w"], b["h"])


def fiducial_markers(design: dict) -> list[dict]:
    W, H = page_size(design)
    s, inset = design["fiducials"]["size"], design["fiducials"]["inset"]
    c = inset + s / 2
    return [
        # TL is a "bullseye" square (hollow ring + centre dot) so the reader can
        # tell orientation; the other three are solid squares.
        {"id": "TL", "cx": _r(c), "cy": _r(c), "kind": "bullseye"},
        {"id": "TR", "cx": _r(W - c), "cy": _r(c), "kind": "solid"},
        {"id": "BR", "cx": _r(W - c), "cy": _r(H - c), "kind": "solid"},
        {"id": "BL", "cx": _r(c), "cy": _r(H - c), "kind": "solid"},
    ]


def zones(design: dict) -> dict[str, tuple[float, float, float, float]]:
    W, H = page_size(design)
    m = design["page"]["margin"]
    z = {"content": (m, m, W - 2 * m, H - 2 * m)}
    if design["header"]["enabled"]:
        z["header"] = (m, m, W - 2 * m, design["header"]["height"])
    if design["footer"]["enabled"]:
        z["footer"] = (m, H - m - FOOTER_H, W - 2 * m, FOOTER_H)
    return z


def body_area(design: dict) -> tuple[float, float, float, float]:
    """Content area minus header and footer (with a small gap)."""
    x, y, w, h = zones(design)["content"]
    top, bottom = y, y + h
    if design["header"]["enabled"]:
        top = y + design["header"]["height"] + 3
    if design["footer"]["enabled"]:
        bottom = bottom - FOOTER_H - 2
    return (x, top, w, bottom - top)


# ------------------------------------------------------------------ checks
def _overlap(a, b) -> bool:
    ax, ay, aw, ah = a
    bx, by, bw, bh = b
    return ax < bx + bw - 1e-6 and bx < ax + aw - 1e-6 and ay < by + bh - 1e-6 and by < ay + ah - 1e-6


def _inside(inner, outer) -> bool:
    ix, iy, iw, ih = inner
    ox, oy, ow, oh = outer
    eps = 0.02  # well below printer precision; absorbs 0.01 mm rounding
    return ix >= ox - eps and iy >= oy - eps and ix + iw <= ox + ow + eps and iy + ih <= oy + oh + eps


def _issue(level: str, code: str, message: str, block: str | None = None, **extra: Any) -> dict:
    out = {"level": level, "code": code, "message": message, "block": block}
    out.update(extra)
    return out


def validate(design: dict) -> list[dict]:
    issues: list[dict] = []
    z = zones(design)
    blocks = design["blocks"]
    rects = {b["id"]: block_bbox(b) for b in blocks}
    s = design["fiducials"]["size"] + 2 * FIDUCIAL_CLEARANCE
    fid_rects = [(m["cx"] - s / 2, m["cy"] - s / 2, s, s) for m in fiducial_markers(design)]

    for b in blocks:
        r = rects[b["id"]]
        if not _inside(r, z["content"]):
            issues.append(_issue("error", "outside_content", "Block extends outside the printable area (page margins).", b["id"]))
        for name in ("header", "footer"):
            if name in z and _overlap(r, z[name]):
                issues.append(_issue("error", f"overlaps_{name}", f"Block overlaps the {name}.", b["id"]))
        if any(_overlap(r, f) for f in fid_rects):
            issues.append(_issue("error", "overlaps_marker", "Block overlaps a registration marker.", b["id"]))

    for i, a in enumerate(blocks):
        for bb in blocks[i + 1 :]:
            if _overlap(rects[a["id"]], rects[bb["id"]]):
                lvl = "error" if a["type"] in OMR_BLOCKS or bb["type"] in OMR_BLOCKS else "warning"
                issues.append(_issue(lvl, "overlap", "Blocks overlap.", a["id"], other=bb["id"]))

    answers = [b for b in blocks if b["type"] == "answers"]
    if not answers:
        issues.append(_issue("error", "no_answers", "The sheet needs at least one answer block."))
    numbers: dict[int, str] = {}
    for b in answers:
        d = b["bubble_d"]
        if d < 2.6:
            issues.append(_issue("error", "bubble_too_small", "Bubbles smaller than 2.6 mm cannot be read reliably.", b["id"]))
        elif d < 3.4:
            issues.append(_issue("warning", "bubble_small", "Bubbles under 3.4 mm are hard for students to fill and reduce accuracy.", b["id"]))
        if b["bubble_gap"] < 0.8:
            issues.append(_issue("error", "bubble_gap_small", "Horizontal gap between bubbles must be at least 0.8 mm.", b["id"]))
        if b["row_pitch"] - d < 0.8:
            issues.append(_issue("error", "row_gap_small", "Vertical gap between rows must be at least 0.8 mm.", b["id"]))
        last = b["question_start"] + b["question_count"] - 1
        if b["number_w"] < 1.8 * len(str(last)) + 1.6:
            issues.append(_issue("warning", "number_cramped", "Question number column is narrow for the numbers it holds.", b["id"]))
        for q in range(b["question_start"], last + 1):
            if q in numbers and numbers[q] != b["id"]:
                issues.append(_issue("error", "duplicate_question", f"Question {q} appears in more than one answer block.", b["id"], other=numbers[q]))
                break
            numbers[q] = b["id"]
    if numbers:
        expected = set(range(1, max(numbers) + 1))
        if set(numbers) != expected:
            missing = sorted(expected - set(numbers))[:5]
            issues.append(_issue("warning", "question_gap", f"Question numbering has gaps (e.g. {missing})."))

    for kind in ("student_id", "exam_code"):
        grids = [b for b in blocks if b["type"] == "id_grid" and b["kind"] == kind]
        if len(grids) > 1:
            issues.append(_issue("error", "duplicate_id_grid", f"Only one {kind.replace('_', ' ')} grid is allowed.", grids[1]["id"]))
        for g in grids:
            if g["bubble_d"] < 2.6:
                issues.append(_issue("error", "bubble_too_small", "Bubbles smaller than 2.6 mm cannot be read reliably.", g["id"]))
            if g["row_pitch"] - g["bubble_d"] < 0.8 or g["col_pitch"] - g["bubble_d"] < 0.8:
                issues.append(_issue("error", "id_gap_small", "ID bubbles need at least 0.8 mm spacing.", g["id"]))
    if not any(b["type"] == "id_grid" and b["kind"] == "student_id" for b in blocks):
        issues.append(_issue("warning", "no_student_id_grid", "Without a student ID bubble grid, papers must be matched to students manually."))
    vgs = [b for b in blocks if b["type"] == "version_grid"]
    if len(vgs) > 1:
        issues.append(_issue("error", "duplicate_version_grid", "Only one exam-form (version) field is allowed.", vgs[1]["id"]))
    qrs = [b for b in blocks if b["type"] == "qr"]
    if not qrs:
        issues.append(_issue("warning", "no_qr", "Without a QR code, the scanner cannot identify the sheet layout or detect duplicate papers automatically."))
    elif len(qrs) > 1:
        issues.append(_issue("error", "duplicate_qr", "Only one QR code block is allowed.", qrs[1]["id"]))
    return issues


# ------------------------------------------------------------------ compile
def _canonical(obj: Any) -> str:
    return json.dumps(obj, sort_keys=True, ensure_ascii=False, separators=(",", ":"))


def compile_layout(design: dict, template: dict | None = None) -> tuple[dict, list[dict]]:
    """Compile a design into ``(layout, issues)``.

    The layout is produced even when there are issues so the designer can
    preview it; callers that print or lock a layout must refuse when any issue
    has ``level == "error"``.
    """
    design = normalize_design(design)
    W, H = page_size(design)
    issues = validate(design)

    answers: list[dict] = []
    id_fields: list[dict] = []
    text_fields: list[dict] = []
    qr = None
    version_field = None
    rects = []
    answer_blocks = []
    for b in design["blocks"]:
        x, y, w, h = block_bbox(b)
        rects.append({"id": b["id"], "type": b["type"], "x": _r(x), "y": _r(y), "w": _r(w), "h": _r(h)})
        if b["type"] == "answers":
            g = answers_geometry(b)
            answers.extend(g["questions"])
            answer_blocks.append(
                {
                    "id": b["id"], "rows": g["rows"], "columns": g["columns"], "options": b["options"],
                    "label_set": b["label_set"], "label_style": b["label_style"], "direction": g["direction"],
                    "header_labels": g["header_labels"], **({"title": g["title"], "title_anchor": g["title_anchor"]} if g["title"] else {}),
                }
            )
        elif b["type"] == "id_grid":
            g = id_grid_geometry(b)
            id_fields.append({"kind": b["kind"], "block": b["id"], "digits": b["digits"], "columns": g["columns"], "title_anchor": g["title_anchor"]})
        elif b["type"] == "qr":
            qr = {"block": b["id"], "x": b["x"], "y": b["y"], "size": b["size"]}
        elif b["type"] == "version_grid":
            g = version_geometry(b)
            version_field = {"block": b["id"], "options": g["options"], "title_anchor": g["title_anchor"]}
        elif b["type"] == "info_field":
            text_fields.append({"key": b["key"], "block": b["id"], "x": b["x"], "y": b["y"], "w": b["w"], "h": b["h"]})
    answers.sort(key=lambda q: q["question"])

    label_sets = sorted({b["label_set"] for b in design["blocks"] if b["type"] == "answers"})
    geometry = {
        "schema": LAYOUT_SCHEMA,
        "units": "mm",
        "page": {"size": design["page"]["size"], "orientation": design["page"]["orientation"], "width": W, "height": H},
        "fiducials": {"size": design["fiducials"]["size"], "markers": fiducial_markers(design)},
        "answers": answers,
        "answer_blocks": answer_blocks,
        "question_count": len(answers),
        "max_options": max((len(q["options"]) for q in answers), default=0),
        "option_labels": {ls: LABEL_SETS[ls] for ls in label_sets},
        "id_fields": id_fields,
        "qr": qr,
        "text_fields": text_fields,
        "blocks": rects,
        "sampling": {"inner_radius_ratio": SAMPLING_INNER_RATIO},
    }
    if version_field:  # only present when used, so existing layout ids stay unchanged
        geometry["version_field"] = version_field
    layout_id = hashlib.sha256(_canonical(geometry).encode("utf-8")).hexdigest()[:12]
    layout = {"layout_id": layout_id, **geometry}
    if template:
        layout["template"] = {"id": template.get("id"), "name": template.get("name")}
    return layout, issues


def has_errors(issues: list[dict]) -> bool:
    return any(i["level"] == "error" for i in issues)
