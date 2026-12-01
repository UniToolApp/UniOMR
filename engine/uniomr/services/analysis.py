"""Group breakdowns (by department, section, stage, version) and the custom
export for a university's records system."""

from __future__ import annotations

import csv
import io
import json
import statistics
from typing import Any

from .base import ServiceError

GROUP_BY = ("department", "section", "stage", "exam_version")

# Columns available in the custom export: key -> (English, Arabic).
EXPORT_COLUMNS: dict[str, tuple[str, str]] = {
    "student_number": ("Student number", "الرقم الجامعي"),
    "full_name": ("Name", "الاسم"),
    "department": ("Department", "القسم"),
    "stage": ("Stage", "المرحلة"),
    "section": ("Section", "الشعبة"),
    "score": ("Score", "الدرجة"),
    "max_score": ("Maximum", "الدرجة القصوى"),
    "percentage": ("Percentage", "النسبة المئوية"),
    "grade": ("Grade", "التقدير"),
    "passed": ("Passed", "ناجح"),
    "rank": ("Rank", "الترتيب"),
    "correct": ("Correct", "صحيحة"),
    "incorrect": ("Wrong", "خاطئة"),
    "unanswered": ("Blank", "فارغة"),
    "exam_version": ("Version", "النموذج"),
    "sheet_serial": ("Sheet serial", "رقم الورقة"),
    "attendance": ("Attendance", "الحضور"),
}
DEFAULT_EXPORT = ["student_number", "full_name", "department", "section", "score", "percentage", "grade"]


class AnalysisMixin:
    db: Any

    def results_groups(self, exam_id: int, by: str = "department") -> dict:
        if by not in GROUP_BY:
            raise ServiceError("invalid", "Unknown grouping")
        exam = self.db.one("SELECT * FROM exams WHERE id = ?", (int(exam_id),))
        if not exam:
            raise ServiceError("not_found", "Examination not found")
        rows = self.results_list(exam["id"])  # type: ignore[attr-defined]
        scale = [s["grade"] for s in json.loads(exam["grading_scale_json"] or "[]")]
        groups: dict[str, list[dict]] = {}
        for r in rows:
            key = (r.get(by) or ("A" if by == "exam_version" else "")) or "—"
            groups.setdefault(key, []).append(r)
        out = []
        for key, rs in sorted(groups.items(), key=lambda kv: kv[0]):
            p = [r["percentage"] for r in rs]
            out.append({
                "group": key, "count": len(rs),
                "mean": round(statistics.fmean(p), 2), "median": round(statistics.median(p), 2),
                "stdev": round(statistics.pstdev(p), 2) if len(p) > 1 else None,
                "highest": max(p), "lowest": min(p),
                "pass_rate": round(100 * sum(x >= exam["pass_percentage"] for x in p) / len(p), 1),
                "grades": {g: sum(1 for r in rs if r["grade"] == g) for g in scale},
            })
        return {"exam_id": exam["id"], "by": by, "groups": out, "grades": scale}

    def reports_export(self, exam_id: int, columns: list[str] | None = None, fmt: str = "xlsx", lang: str = "ar",
                       include_absent: bool = True, header: bool = True, out_path: str | None = None, return_data: bool = False) -> dict:
        """Results in the columns (and order) the university's records system
        expects; absent enrolled students can be included as rows."""
        cols = [c for c in (columns or DEFAULT_EXPORT) if c in EXPORT_COLUMNS]
        if not cols:
            raise ServiceError("validation", "Choose at least one column")
        if fmt not in ("xlsx", "csv"):
            raise ServiceError("validation", "Format must be xlsx or csv")
        exam = self.exams_get(exam_id)  # type: ignore[attr-defined]
        row = self.db.one("SELECT pass_percentage FROM exams WHERE id = ?", (exam["id"],))
        yes, no = ("نعم", "لا") if lang == "ar" else ("Yes", "No")
        present, absent = ("حاضر", "غائب") if lang == "ar" else ("Present", "Absent")
        data = []
        for r in self.results_list(exam["id"]):  # type: ignore[attr-defined]
            d = {**r, "student_number": r["student_number"] or r["student_number_read"] or "", "attendance": present,
                 "passed": yes if r["percentage"] >= row["pass_percentage"] else no, "exam_version": r.get("exam_version") or "A"}
            data.append(d)
        if include_absent:
            for s in self.db.all("""SELECT s.* FROM exam_students es JOIN students s ON s.id = es.student_id
                                    WHERE es.exam_id = ? AND NOT EXISTS (SELECT 1 FROM scanned_papers p WHERE p.exam_id = es.exam_id
                                    AND p.student_id = es.student_id) ORDER BY s.student_number""", (exam["id"],)):
                data.append({**s, "attendance": absent})
        names = [EXPORT_COLUMNS[c][1 if lang == "ar" else 0] for c in cols]
        table = [[d.get(c, "") if d.get(c) is not None else "" for c in cols] for d in data]
        if fmt == "csv":
            buf = io.StringIO()
            w = csv.writer(buf)
            if header:
                w.writerow(names)
            w.writerows(table)
            payload = ("\ufeff" + buf.getvalue()).encode("utf-8")  # BOM: Excel opens Arabic correctly
        else:
            from openpyxl import Workbook
            from openpyxl.styles import Font

            wb = Workbook()
            ws = wb.active
            ws.title = "Export"
            ws.sheet_view.rightToLeft = lang == "ar"
            if header:
                ws.append(names)
                for c in ws[1]:
                    c.font = Font(bold=True)
            for t in table:
                ws.append(t)
            for i, c in enumerate(cols, start=1):
                ws.column_dimensions[ws.cell(1, i).column_letter].width = 30 if c == "full_name" else 14
            b = io.BytesIO()
            wb.save(b)
            payload = b.getvalue()
        return self._deliver(payload, exam, "export", fmt, out_path, return_data)  # type: ignore[attr-defined]

    def reports_export_columns(self) -> dict:
        return {"columns": [{"key": k, "en": v[0], "ar": v[1]} for k, v in EXPORT_COLUMNS.items()], "default": DEFAULT_EXPORT}
