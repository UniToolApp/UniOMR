"""Students: CRUD and Excel/CSV import with column auto-detection."""

from __future__ import annotations

import csv
import io
import re
from typing import Any

from ..db.database import utcnow
from .base import ServiceError, clean_str, unb64

# Header aliases (lower-cased, spaces/underscores removed) -> field.
HEADER_ALIASES = {
    "student_number": {"studentnumber", "studentid", "id", "studentno", "number", "regno", "registrationnumber",
                       "universityid", "الرقمالجامعي", "رقمالطالب", "الرقم", "الرقمالامتحاني", "رقمالقيد", "code", "studentcode",
                       "examcode", "كود", "الكود", "كودالطالب", "رمزالطالب", "الرمز"},
    "full_name": {"fullname", "name", "studentname", "الاسم", "اسمالطالب", "الاسمالكامل", "اسمالطالبالكامل"},
    "department": {"department", "dept", "القسم", "الفرع"},
    "stage": {"stage", "class", "year", "level", "المرحلة", "الصف", "السنة"},
    "section": {"section", "group", "الشعبة", "المجموعة"},
}
FIELDS = ("student_number", "full_name", "department", "stage", "section")
ID_RE = re.compile(r"^[0-9]{1,14}$")


def _norm_header(h: Any) -> str:
    return re.sub(r"[\s_\-./]+", "", str(h or "")).lower()


def _detect_columns(header: list[Any]) -> dict[str, int]:
    mapping: dict[str, int] = {}
    for i, h in enumerate(header):
        n = _norm_header(h)
        for field, aliases in HEADER_ALIASES.items():
            if n in aliases and field not in mapping:
                mapping[field] = i
    return mapping


def _cell(v: Any) -> str:
    if v is None:
        return ""
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    return str(v).strip()


def read_table(data: bytes, filename: str) -> list[list[str]]:
    name = filename.lower()
    if name.endswith((".xlsx", ".xlsm")):
        from openpyxl import load_workbook

        try:
            wb = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
        except Exception as exc:  # noqa: BLE001
            raise ServiceError("invalid_file", f"Cannot read Excel file: {exc}") from exc
        ws = wb.worksheets[0]
        rows = [[_cell(c) for c in row] for row in ws.iter_rows(values_only=True)]
        wb.close()
        return rows
    if name.endswith((".csv", ".txt")):
        for enc in ("utf-8-sig", "cp1256", "latin-1"):
            try:
                text = data.decode(enc)
                break
            except UnicodeDecodeError:
                continue
        dialect = csv.Sniffer().sniff(text[:4096], delimiters=",;\t") if text.strip() else csv.excel
        return [[c.strip() for c in row] for row in csv.reader(io.StringIO(text), dialect)]
    raise ServiceError("invalid_file", "Use an Excel (.xlsx) or CSV file")


def validate_student(rec: dict) -> dict[str, str]:
    errors = {}
    if not ID_RE.match(rec.get("student_number", "")):
        errors["student_number"] = "Student number must be 1–14 digits"
    if not rec.get("full_name"):
        errors["full_name"] = "Name is required"
    return errors


class StudentsMixin:
    db: Any

    def students_list(self, search: str = "", department: str = "", exam_id: int | None = None, limit: int = 5000) -> list[dict]:
        sql = "SELECT s.* FROM students s"
        args: list[Any] = []
        where = []
        if exam_id:
            sql += " JOIN exam_students es ON es.student_id = s.id AND es.exam_id = ?"
            args.append(int(exam_id))
        if search:
            where.append("(s.student_number LIKE ? OR s.full_name LIKE ?)")
            args += [f"%{search}%", f"%{search}%"]
        if department:
            where.append("s.department = ?")
            args.append(department)
        if where:
            sql += " WHERE " + " AND ".join(where)
        sql += " ORDER BY s.full_name COLLATE NOCASE LIMIT ?"
        args.append(int(limit))
        return self.db.all(sql, tuple(args))

    def students_facets(self) -> dict:
        col = lambda c: [r[c] for r in self.db.all(f"SELECT DISTINCT {c} FROM students WHERE {c} != '' ORDER BY {c}")]  # noqa: E731
        return {"departments": col("department"), "stages": col("stage"), "sections": col("section"),
                "total": self.db.scalar("SELECT COUNT(*) FROM students")}

    def students_save(self, student: dict) -> dict:
        rec = {f: clean_str(student.get(f), 200) for f in FIELDS}
        errors = validate_student(rec)
        sid = student.get("id")
        dup = self.db.scalar("SELECT id FROM students WHERE student_number = ? AND id IS NOT ?", (rec["student_number"], sid))
        if dup:
            errors["student_number"] = "Another student already has this number"
        if errors:
            raise ServiceError("validation", "Please correct the highlighted fields", errors)
        now = utcnow()
        if sid:
            if not self.db.scalar("SELECT 1 FROM students WHERE id = ?", (int(sid),)):
                raise ServiceError("not_found", "Student not found")
            self.db.execute(
                "UPDATE students SET student_number=?, full_name=?, department=?, stage=?, section=?, updated_at=? WHERE id=?",
                (*[rec[f] for f in FIELDS], now, int(sid)),
            )
        else:
            sid = self.db.execute(
                "INSERT INTO students(student_number, full_name, department, stage, section, created_at, updated_at) VALUES (?,?,?,?,?,?,?)",
                (*[rec[f] for f in FIELDS], now, now),
            ).lastrowid
        return self.db.one("SELECT * FROM students WHERE id = ?", (int(sid),))

    def students_delete(self, ids: list[int]) -> dict:
        ids = [int(i) for i in ids]
        used = self.db.scalar(
            f"SELECT COUNT(*) FROM scanned_papers WHERE student_id IN ({','.join('?' * len(ids))})", tuple(ids)
        ) if ids else 0
        if used:
            raise ServiceError("in_use", "Some students have scanned papers; their records are kept for the results history")
        with self.db.transaction() as c:
            for i in ids:
                c.execute("DELETE FROM students WHERE id = ?", (i,))
        return {"deleted": len(ids)}

    def students_import(self, filename: str = "", data_base64: str = "", mode: str = "preview", update_existing: bool = True,
                        enrol_exam_id: int | None = None, path: str | None = None) -> dict:
        """Import students. ``mode='preview'`` validates without writing.
        The file comes as base64 or, from the desktop (drag and drop), as a path."""
        if path:
            from pathlib import Path

            p = Path(path).expanduser()
            filename, raw = p.name, p.read_bytes()
        else:
            raw = unb64(data_base64)
        rows = [r for r in read_table(raw, filename) if any(c for c in r)]
        if not rows:
            raise ServiceError("empty", "The file has no rows")
        mapping = _detect_columns(rows[0])
        if "student_number" not in mapping or "full_name" not in mapping:
            raise ServiceError(
                "columns",
                "Could not find the student number and name columns. Use headers such as "
                "“Student ID / الرقم الجامعي” and “Name / الاسم”.",
                {"header": rows[0]},
            )
        existing = {r["student_number"]: r["id"] for r in self.db.all("SELECT id, student_number FROM students")}
        seen: dict[str, int] = {}
        records, problems = [], []
        new = updated = 0
        for n, row in enumerate(rows[1:], start=2):
            rec = {f: clean_str(row[i] if i < len(row) else "", 200) for f, i in mapping.items()}
            for f in FIELDS:
                rec.setdefault(f, "")
            errs = validate_student(rec)
            if rec["student_number"] in seen:
                errs["student_number"] = f"Duplicate of row {seen[rec['student_number']]} in this file"
            if errs:
                problems.append({"row": n, "student_number": rec["student_number"], "errors": errs})
                continue
            seen[rec["student_number"]] = n
            if rec["student_number"] in existing:
                rec["_status"] = "update" if update_existing else "skip"
                updated += update_existing
            else:
                rec["_status"] = "new"
                new += 1
            records.append(rec)
        summary = {"rows": len(rows) - 1, "new": new, "updated": updated,
                   "skipped": sum(r["_status"] == "skip" for r in records), "invalid": len(problems),
                   "problems": problems[:200], "columns": {f: rows[0][i] for f, i in mapping.items()},
                   "sample": [{k: v for k, v in r.items()} for r in records[:10]]}
        if mode != "commit":
            return summary
        now = utcnow()
        with self.db.transaction() as c:
            for r in records:
                vals = [r[f] for f in FIELDS]
                if r["_status"] == "new":
                    c.execute("INSERT INTO students(student_number, full_name, department, stage, section, created_at, updated_at) VALUES (?,?,?,?,?,?,?)",
                              (*vals, now, now))
                elif r["_status"] == "update":
                    c.execute("UPDATE students SET full_name=?, department=?, stage=?, section=?, updated_at=? WHERE student_number=?",
                              (*vals[1:], now, vals[0]))
            if enrol_exam_id:
                for r in records:
                    c.execute("INSERT OR IGNORE INTO exam_students(exam_id, student_id) SELECT ?, id FROM students WHERE student_number = ?",
                              (int(enrol_exam_id), r["student_number"]))
        self.db.log("info", "students", "Students imported", {k: summary[k] for k in ("new", "updated", "invalid")})
        summary["committed"] = True
        return summary
