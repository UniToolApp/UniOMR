"""Imported (pre-existing) answer sheets.

For sheets that were *not* produced by UniOMR (old stock, other vendors'
forms), the user uploads a blank copy and draws rectangular *regions* over
it: answer blocks (N questions x K options) and ID grids (D digits x 10).
Bubble centres are the centres of an even grid inside each rectangle, which
the editor shows live so the user can match them to the printed bubbles.

The result is compiled into the standard layout format, with
``registration = {"mode": "reference"}``: scans are aligned to the blank
reference image by feature matching instead of corner markers (see
``omr/reader.py``). Units are millimetres on the reference page.
"""

from __future__ import annotations

import hashlib
import json
import uuid
from typing import Any

from .compiler import LAYOUT_SCHEMA, SAMPLING_INNER_RATIO
from .model import LABEL_SETS

KIND = "imported"


def is_imported(design: dict | None) -> bool:
    return bool(design) and design.get("kind") == KIND


def _num(v: Any, default: float, lo: float, hi: float) -> float:
    try:
        x = float(v)
    except (TypeError, ValueError):
        return default
    return round(min(max(x, lo), hi), 3)


def _int(v: Any, default: int, lo: int, hi: int) -> int:
    try:
        x = int(round(float(v)))
    except (TypeError, ValueError):
        return default
    return min(max(x, lo), hi)


SNAP_MIN_QUALITY = 0.6


def region_key(r: dict) -> str:
    """Signature of everything that determines the drawn grid; a stored snap
    is only valid for the geometry it was computed from."""
    keys = ("type", "x", "y", "w", "h", "count", "options", "orientation", "option_order", "digits", "value_order", "digit_order")
    return "|".join(str(r.get(k)) for k in keys)


def _clean_snap(snap: Any, expected: int) -> dict | None:
    if not isinstance(snap, dict):
        return None
    c = snap.get("centers")
    if not isinstance(c, list) or len(c) != expected:
        return None
    try:
        centers = [[round(float(a), 3), round(float(b), 3)] for a, b in c]
        return {"key": str(snap.get("key", "")), "centers": centers, "radius": round(float(snap.get("radius", 0)), 3),
                "quality": round(float(snap.get("quality", 0)), 3), "moved_mm": round(float(snap.get("moved_mm", 0)), 2),
                "method": str(snap.get("method") or "")[:12]}
    except (TypeError, ValueError):
        return None


def normalize_region(r: dict, page_w: float, page_h: float) -> dict | None:
    t = r.get("type")
    if t not in ("answers", "id_grid"):
        return None
    out = {
        "id": str(r.get("id") or f"{t}_{uuid.uuid4().hex[:6]}")[:40],
        "type": t,
        "x": _num(r.get("x"), 20, 0, page_w),
        "y": _num(r.get("y"), 40, 0, page_h),
        "w": _num(r.get("w"), 40, 2, page_w),
        "h": _num(r.get("h"), 60, 2, page_h),
        # Bubble radius in mm; 0 = automatic (36 % of the smaller cell side).
        "radius": _num(r.get("radius"), 0, 0, 8),
    }
    if t == "answers":
        out.update(
            first_question=_int(r.get("first_question"), 1, 1, 999),
            count=_int(r.get("count"), 10, 1, 200),
            options=_int(r.get("options"), 4, 2, 5),
            # rows: one question per row, options across; columns: one question per column.
            orientation=r.get("orientation") if r.get("orientation") in ("rows", "columns") else "rows",
            option_order=r.get("option_order") if r.get("option_order") in ("ltr", "rtl") else "ltr",
            label_set=r.get("label_set") if r.get("label_set") in LABEL_SETS else "latin",
        )
    else:
        out.update(
            kind=r.get("kind") if r.get("kind") in ("student_id", "exam_code") else "student_id",
            digits=_int(r.get("digits"), 8, 1, 14),
            # "0-9": 0 at the top; "1-0": 1 at the top and 0 at the bottom.
            value_order=r.get("value_order") if r.get("value_order") in ("0-9", "1-0") else "0-9",
            digit_order=r.get("digit_order") if r.get("digit_order") in ("ltr", "rtl") else "ltr",
        )
    expected = out["count"] * out["options"] if t == "answers" else out["digits"] * 10
    out["snap"] = _clean_snap(r.get("snap"), expected)
    return out


def normalize_imported(d: dict) -> dict:
    page_w = _num(d.get("page_w"), 210, 50, 600)
    page_h = _num(d.get("page_h"), 297, 50, 900)
    regions = [x for x in (normalize_region(r, page_w, page_h) for r in d.get("regions") or [] if isinstance(r, dict)) if x]
    seen = set()
    for r in regions:
        while r["id"] in seen:
            r["id"] = f"{r['type']}_{uuid.uuid4().hex[:6]}"
        seen.add(r["id"])
    return {
        "kind": KIND,
        "version": 1,
        "image": str(d.get("image") or ""),
        "image_sha": str(d.get("image_sha") or ""),
        "img_w": _int(d.get("img_w"), 1654, 100, 20000),
        "img_h": _int(d.get("img_h"), 2339, 100, 20000),
        "page_w": page_w,
        "page_h": page_h,
        "regions": regions,
    }


def _r(v: float) -> float:
    return round(v, 3)


def active_snap(r: dict) -> dict | None:
    s = r.get("snap")
    if s and s.get("key") == region_key(r) and s.get("quality", 0) >= SNAP_MIN_QUALITY:
        return s
    return None


def region_bubbles(r: dict) -> dict:
    """Bubble centres for one region (also used by the editor preview).
    Uses the positions matched to the printed bubbles when available."""
    snap = active_snap(r)
    if snap:
        g = region_bubbles({**r, "snap": None})
        it = iter(snap["centers"])
        rad = r["radius"] or snap["radius"]
        items = [o for q in g["questions"] for o in q["options"]] if r["type"] == "answers" else [o for c in g["columns"] for o in c["options"]]
        for o in items:
            cx, cy = next(it)
            o["cx"], o["cy"], o["r"] = cx, cy, _r(rad)
        if r["type"] == "answers":
            for q in g["questions"]:
                q["number_anchor"] = [q["options"][0]["cx"], q["options"][0]["cy"]]
        return g
    if r["type"] == "answers":
        n, k = r["count"], r["options"]
        rows, cols = (n, k) if r["orientation"] == "rows" else (k, n)
        cw, ch = r["w"] / cols, r["h"] / rows
        rad = r["radius"] or 0.36 * min(cw, ch)
        labels = LABEL_SETS[r["label_set"]][:k]
        questions = []
        for i in range(n):
            opts = []
            for j in range(k):
                jj = k - 1 - j if r["option_order"] == "rtl" else j
                if r["orientation"] == "rows":
                    cx, cy = r["x"] + (jj + 0.5) * cw, r["y"] + (i + 0.5) * ch
                else:
                    cx, cy = r["x"] + (i + 0.5) * cw, r["y"] + (jj + 0.5) * ch
                opts.append({"index": j, "label": labels[j], "cx": _r(cx), "cy": _r(cy), "r": _r(rad)})
            questions.append({"question": r["first_question"] + i, "block": r["id"], "options": opts,
                              "number_anchor": [_r(opts[0]["cx"]), _r(opts[0]["cy"])], "number_align": "right"})
        return {"questions": questions}
    d = r["digits"]
    cw, ch = r["w"] / d, r["h"] / 10
    rad = r["radius"] or 0.36 * min(cw, ch)
    columns = []
    for c in range(d):
        cc = d - 1 - c if r["digit_order"] == "rtl" else c
        opts = []
        for v in range(10):
            row = v if r["value_order"] == "0-9" else (v - 1) % 10
            opts.append({"value": str(v), "cx": _r(r["x"] + (cc + 0.5) * cw), "cy": _r(r["y"] + (row + 0.5) * ch), "r": _r(rad)})
        columns.append({"position": c, "options": opts})
    return {"columns": columns}


def _overlap(a: dict, b: dict) -> bool:
    return a["x"] < b["x"] + b["w"] and b["x"] < a["x"] + a["w"] and a["y"] < b["y"] + b["h"] and b["y"] < a["y"] + a["h"]


def compile_imported(design: dict) -> tuple[dict, list[dict]]:
    d = normalize_imported(design)
    issues: list[dict] = []
    answers, blocks, id_fields = [], [], []
    seen_q: dict[int, str] = {}
    for r in d["regions"]:
        blocks.append({"id": r["id"], "type": r["type"], "x": r["x"], "y": r["y"], "w": r["w"], "h": r["h"]})
        if r["x"] + r["w"] > d["page_w"] + 0.01 or r["y"] + r["h"] > d["page_h"] + 0.01:
            issues.append({"level": "error", "code": "outside_content", "message": "Region extends outside the page.", "block": r["id"]})
        g = region_bubbles(r)
        if r["type"] == "answers":
            for q in g["questions"]:
                if q["question"] in seen_q:
                    issues.append({"level": "error", "code": "duplicate_question", "message": f"Question {q['question']} appears in more than one region.",
                                   "block": r["id"], "other": seen_q[q["question"]]})
                    break
                seen_q[q["question"]] = r["id"]
            answers.extend(g["questions"])
            rad = g["questions"][0]["options"][0]["r"]
        else:
            id_fields.append({"kind": r["kind"], "block": r["id"], "digits": r["digits"], "columns": g["columns"],
                              "title_anchor": [r["x"], r["y"]]})
            rad = g["columns"][0]["options"][0]["r"]
        if rad < 1.0:
            issues.append({"level": "error", "code": "bubble_too_small", "message": "Bubbles are too small to read; make the region larger.", "block": r["id"]})
    for i, a in enumerate(d["regions"]):
        for b in d["regions"][i + 1:]:
            if _overlap(a, b):
                issues.append({"level": "warning", "code": "overlap", "message": "Regions overlap.", "block": a["id"], "other": b["id"]})
    if not answers:
        issues.append({"level": "error", "code": "no_answers", "message": "Add at least one answer region.", "block": None})
    if not d["image"]:
        issues.append({"level": "error", "code": "no_image", "message": "Upload a blank copy of the sheet.", "block": None})
    kinds = [f["kind"] for f in id_fields]
    for k in set(kinds):
        if kinds.count(k) > 1:
            issues.append({"level": "error", "code": "duplicate_id_grid", "message": "Only one grid of each ID type is allowed.", "block": None})
    answers.sort(key=lambda q: q["question"])
    geometry = {
        "schema": LAYOUT_SCHEMA,
        "units": "mm",
        "page": {"size": "custom", "orientation": "portrait" if d["page_h"] >= d["page_w"] else "landscape",
                 "width": d["page_w"], "height": d["page_h"]},
        "registration": {"mode": "reference", "image": d["image"], "image_sha": d["image_sha"],
                         "img_w": d["img_w"], "img_h": d["img_h"]},
        "fiducials": {"size": 0, "markers": []},
        "answers": answers,
        "answer_blocks": [{"id": r["id"], "options": r["options"], "label_set": r["label_set"], "label_style": "inside",
                           "direction": r["option_order"], "rows": r["count"], "columns": 1, "header_labels": []}
                          for r in d["regions"] if r["type"] == "answers"],
        "question_count": len(answers),
        "max_options": max((len(q["options"]) for q in answers), default=0),
        "option_labels": {r["label_set"]: LABEL_SETS[r["label_set"]] for r in d["regions"] if r["type"] == "answers"},
        "id_fields": id_fields,
        "qr": None,
        "text_fields": [],
        "blocks": blocks,
        "sampling": {"inner_radius_ratio": SAMPLING_INNER_RATIO},
    }
    canon = json.dumps(geometry, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
    layout = {"layout_id": hashlib.sha256(canon.encode()).hexdigest()[:12], **geometry}
    return layout, issues


def normalize_any(d: dict | None) -> dict:
    """Normalise either a UniOMR design or an imported-sheet design."""
    from .model import normalize_design

    return normalize_imported(d) if is_imported(d) else normalize_design(d)


def compile_any(d: dict, template: dict | None = None) -> tuple[dict, list[dict]]:
    from .compiler import compile_layout

    if is_imported(d):
        layout, issues = compile_imported(d)
        if template:
            layout["template"] = {"id": template.get("id"), "name": template.get("name")}
        return layout, issues
    return compile_layout(d, template)
