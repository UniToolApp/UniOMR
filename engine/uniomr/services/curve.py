"""Score curves: raise the percentages of a whole exam, previewed before
they are applied. A curve never lowers a score and never passes 100%.

Kinds (``exams.curve_json``):

* ``{"kind": "add", "value": 5}``: add points to every percentage;
* ``{"kind": "top", "target": 100}``: scale so the highest becomes ``target``;
* ``{"kind": "sqrt"}``: ``10 × √p`` (raises low scores most);
* ``{"kind": "pass_floor", "within": 5}``: students up to ``within`` points
  below the pass mark are lifted to exactly the pass mark.
"""

from __future__ import annotations

import json
import math
import statistics
from typing import Any

from .base import ServiceError
from .exams import grade_for

KINDS = ("none", "add", "top", "sqrt", "pass_floor")


def clean_curve(c: Any) -> dict | None:
    if not c or not isinstance(c, dict) or c.get("kind") in (None, "", "none"):
        return None
    kind = c.get("kind")
    if kind not in KINDS:
        raise ServiceError("validation", "Unknown curve")
    out: dict = {"kind": kind}
    try:
        if kind == "add":
            out["value"] = float(c.get("value", 5))
            if not 0 <= out["value"] <= 50:
                raise ValueError
        elif kind == "top":
            out["target"] = float(c.get("target", 100))
            if not 1 <= out["target"] <= 100:
                raise ValueError
        elif kind == "pass_floor":
            out["within"] = float(c.get("within", 5))
            if not 0 <= out["within"] <= 50:
                raise ValueError
    except (TypeError, ValueError):
        raise ServiceError("validation", "Curve value out of range") from None
    return out


def curve_pct(raw: float, curve: dict | None, highest: float | None, pass_pct: float) -> float:
    if not curve:
        return raw
    k = curve["kind"]
    if k == "add":
        v = raw + curve["value"]
    elif k == "top":
        v = raw * curve["target"] / highest if highest and highest > 0 else raw
    elif k == "sqrt":
        v = 10 * math.sqrt(max(0.0, raw))
    elif k == "pass_floor":
        v = pass_pct if pass_pct - curve["within"] <= raw < pass_pct else raw
    else:
        v = raw
    return round(min(100.0, max(raw, v)), 2)


def _stats(p: list[float], pass_pct: float) -> dict:
    hist = [0] * 10
    for x in p:
        hist[min(9, int(x // 10))] += 1
    return {
        "mean": round(statistics.fmean(p), 2) if p else None,
        "median": round(statistics.median(p), 2) if p else None,
        "pass_rate": round(100 * sum(x >= pass_pct for x in p) / len(p), 1) if p else None,
        "passed": sum(x >= pass_pct for x in p),
        "highest": max(p) if p else None,
        "lowest": min(p) if p else None,
        "histogram": hist,
    }


class CurveMixin:
    db: Any

    def _curve_of(self, exam: dict) -> dict | None:
        try:
            return clean_curve(json.loads(exam.get("curve_json") or "null"))
        except (ValueError, ServiceError):
            return None

    def _raw_highest(self, exam_id: int, extra: float | None = None) -> float | None:
        h = self.db.scalar("SELECT MAX(COALESCE(raw_percentage, percentage)) FROM results WHERE exam_id = ?", (exam_id,))
        vals = [v for v in (h, extra) if v is not None]
        return max(vals) if vals else None

    def results_curve_preview(self, exam_id: int, curve: dict | None = None) -> dict:
        """Before / after for every graded student under ``curve`` (not saved)."""
        exam = self.db.one("SELECT * FROM exams WHERE id = ?", (int(exam_id),))
        if not exam:
            raise ServiceError("not_found", "Examination not found")
        c = clean_curve(curve)
        pass_pct = float(exam["pass_percentage"])
        scale = json.loads(exam["grading_scale_json"] or "[]")
        rows = self.db.all("""SELECT r.paper_id, COALESCE(r.raw_percentage, r.percentage) AS raw, s.full_name, s.student_number, p.student_number_read
                              FROM results r JOIN scanned_papers p ON p.id = r.paper_id LEFT JOIN students s ON s.id = r.student_id
                              WHERE r.exam_id = ? ORDER BY raw DESC""", (exam["id"],))
        highest = max((r["raw"] for r in rows), default=None)
        students = []
        for r in rows:
            after = curve_pct(r["raw"], c, highest, pass_pct)
            students.append({"paper_id": r["paper_id"], "name": r["full_name"], "number": r["student_number"] or r["student_number_read"],
                             "before": r["raw"], "after": after, "grade_before": grade_for(r["raw"], scale), "grade_after": grade_for(after, scale),
                             "now_passes": r["raw"] < pass_pct <= after})
        before = [s["before"] for s in students]
        after = [s["after"] for s in students]
        return {"curve": c, "current": self._curve_of(exam), "pass_percentage": pass_pct, "students": students,
                "before": _stats(before, pass_pct), "after": _stats(after, pass_pct),
                "newly_passing": sum(s["now_passes"] for s in students),
                "changed": sum(1 for s in students if s["after"] != s["before"])}

    def results_curve_set(self, exam_id: int, curve: dict | None = None) -> dict:
        """Save the curve (or remove it with ``None`` / kind ``none``) and regrade."""
        exam = self.db.one("SELECT * FROM exams WHERE id = ?", (int(exam_id),))
        if not exam:
            raise ServiceError("not_found", "Examination not found")
        c = clean_curve(curve)
        self.db.execute("UPDATE exams SET curve_json = ? WHERE id = ?", (json.dumps(c) if c else None, exam["id"]))
        self.db.log("info", "results", "Score curve set" if c else "Score curve removed", {"exam": exam["id"], "curve": c})
        self.results_recompute(exam["id"])  # type: ignore[attr-defined]
        return {"curve": c, **self.results_summary(exam["id"])}  # type: ignore[attr-defined]
