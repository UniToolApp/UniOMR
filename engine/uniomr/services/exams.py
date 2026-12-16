"""Examinations: creation from a template (locks the layout), answer keys,
marking policy, enrolment, duplication and exam-specific sheet printing."""

from __future__ import annotations

import json
import re
from datetime import datetime
from pathlib import Path
from typing import Any

from ..db.database import utcnow
from ..design.compiler import has_errors
from ..design.imported import compile_any, is_imported, normalize_any
from ..pdf.renderer import SheetRenderError, render_pdf
from .groups import KEY_BY, default_group, group_ids, key_by
from .base import ServiceError, b64, clean_str, safe_filename

DEFAULT_SCALE = [
    {"min": 90, "grade": "امتياز / Excellent"},
    {"min": 80, "grade": "جيد جداً / Very good"},
    {"min": 70, "grade": "جيد / Good"},
    {"min": 60, "grade": "متوسط / Fair"},
    {"min": 50, "grade": "مقبول / Pass"},
    {"min": 0, "grade": "راسب / Fail"},
]
KEY_RE = re.compile(r"^[A-E]{0,5}$")


def grade_for(percentage: float, scale: list[dict]) -> str:
    for s in sorted(scale, key=lambda x: -float(x.get("min", 0))):
        if percentage + 1e-9 >= float(s.get("min", 0)):
            return str(s.get("grade", ""))
    return ""


class ExamsMixin:
    db: Any
    dirs: Any

    # ---------------------------------------------------------------- helpers
    def _exam_row(self, exam_id: int) -> dict:
        row = self.db.one("SELECT * FROM exams WHERE id = ?", (int(exam_id),))
        if not row:
            raise ServiceError("not_found", "Examination not found")
        return row

    def _exam_layout(self, exam: dict) -> dict:
        row = self.db.one("SELECT layout_json FROM sheet_layouts WHERE id = ?", (exam["layout_ref"],))
        if not row:
            raise ServiceError("no_layout", "The examination has no sheet layout")
        return self.resolve_layout(json.loads(row["layout_json"]))  # type: ignore[attr-defined]

    def _exam_out(self, row: dict) -> dict:
        lay = self.db.one("SELECT layout_id FROM sheet_layouts WHERE id = ?", (row["layout_ref"],))
        by_version = {r["version"]: r["n"] for r in self.db.all(
            "SELECT version, COUNT(*) AS n FROM answer_keys WHERE exam_id = ? AND (correct_options != '' OR policy != 'normal') GROUP BY version",
            (row["id"],))}
        keyed = by_version.get("A", 0)
        stats = self.db.one(
            """SELECT COUNT(*) AS papers,
                      SUM(status = 'needs_review') AS review,
                      SUM(status = 'failed') AS failed,
                      SUM(status IN ('processed','approved')) AS graded
               FROM scanned_papers WHERE exam_id = ?""", (row["id"],))
        out = dict(row)
        out["grading_scale"] = json.loads(out.pop("grading_scale_json", None) or "[]")
        out["layout_id"] = lay["layout_id"] if lay else None
        out["keyed_questions"] = keyed
        lay_json = self.db.scalar("SELECT layout_json FROM sheet_layouts WHERE id = ?", (row["layout_ref"],))
        vf = (json.loads(lay_json).get("version_field") if lay_json else None) or {}
        out["sheet_versions"] = [o["value"] for o in vf.get("options", [])]
        out["version_letters"] = group_ids(row)
        out["key_by"] = key_by(row)
        out["keyed_by_version"] = {v: by_version.get(v, 0) for v in out["version_letters"]}
        out["corrections"] = self.db.scalar("SELECT COUNT(*) FROM answer_keys WHERE exam_id = ? AND policy != 'normal'", (row["id"],))
        out["enrolled"] = self.db.scalar("SELECT COUNT(*) FROM exam_students WHERE exam_id = ?", (row["id"],))
        out["template_name"] = self.db.scalar("SELECT name FROM templates WHERE id = ?", (row["template_id"],)) if row["template_id"] else None
        out.update({k: (stats or {}).get(k) or 0 for k in ("papers", "review", "failed", "graded")})
        out["average_percentage"] = self.db.scalar("SELECT ROUND(AVG(percentage), 2) FROM results WHERE exam_id = ?", (row["id"],))
        return out

    def _lock_template_layout(self, template_id: int) -> tuple[int, dict]:
        t = self.db.one("SELECT * FROM templates WHERE id = ? AND archived = 0", (int(template_id),))
        if not t:
            raise ServiceError("not_found", "Template not found")
        design = normalize_any(json.loads(t["design_json"]))
        layout, issues = compile_any(design, {"id": t["id"], "name": t["name"]})
        if has_errors(issues):
            raise ServiceError("design_errors", "The template has layout errors; fix them in the designer first")
        return self._lock_layout(layout, design, t["id"]), layout  # type: ignore[attr-defined]

    def _validate_policy(self, p: dict) -> dict:
        out = {}
        errors = {}
        if "name" in p:
            out["name"] = clean_str(p["name"], 160)
            if not out["name"]:
                errors["name"] = "Required"
        for k, n in (("description", 1000), ("exam_code", 40), ("exam_date", 40), ("academic_year", 20), ("term", 40)):
            if k in p:
                out[k] = clean_str(p[k], n)
        if "folder_id" in p:
            fid = p["folder_id"]
            if fid in (None, "", 0):
                out["folder_id"] = None
            else:
                try:
                    out["folder_id"] = int(fid)
                except (TypeError, ValueError):
                    errors["folder_id"] = "Invalid folder"
                else:
                    if not self.db.scalar("SELECT 1 FROM exam_folders WHERE id = ?", (out["folder_id"],)):
                        errors["folder_id"] = "Folder not found"
        if "key_by" in p:
            if p["key_by"] not in KEY_BY:
                errors["key_by"] = "Invalid"
            out["key_by"] = p["key_by"]
        if "versions" in p:
            try:
                out["versions"] = int(p["versions"])
                if not 1 <= out["versions"] <= 4:
                    raise ValueError
            except (TypeError, ValueError):
                errors["versions"] = "Between 1 and 4"
        for k, lo, hi in (("marks_per_question", 0, 100), ("negative_marking", 0, 100), ("pass_percentage", 0, 100), ("bonus_marks", 0, 1000)):
            if k in p:
                try:
                    v = float(p[k])
                except (TypeError, ValueError):
                    errors[k] = "Must be a number"
                    continue
                if not lo <= v <= hi:
                    errors[k] = f"Must be between {lo} and {hi}"
                out[k] = v
        if "unanswered_policy" in p:
            if p["unanswered_policy"] not in ("zero", "negative"):
                errors["unanswered_policy"] = "Invalid"
            out["unanswered_policy"] = p["unanswered_policy"]
        if "multi_mark_policy" in p:
            if p["multi_mark_policy"] not in ("wrong", "zero"):
                errors["multi_mark_policy"] = "Invalid"
            out["multi_mark_policy"] = p["multi_mark_policy"]
        if "allow_negative_total" in p:
            out["allow_negative_total"] = 1 if p["allow_negative_total"] else 0
        if "status" in p:
            out["status"] = p["status"] if p["status"] in ("draft", "active", "closed") else "draft"
        if "grading_scale" in p:
            scale = p["grading_scale"]
            if not isinstance(scale, list) or not scale:
                errors["grading_scale"] = "At least one grade is required"
            else:
                clean = []
                for s in scale:
                    try:
                        clean.append({"min": max(0.0, min(100.0, float(s["min"]))), "grade": clean_str(s.get("grade"), 60)})
                    except (KeyError, TypeError, ValueError):
                        errors["grading_scale"] = "Each grade needs a minimum percentage and a name"
                out["grading_scale_json"] = json.dumps(sorted(clean, key=lambda x: -x["min"]), ensure_ascii=False)
        if errors:
            raise ServiceError("validation", "Please correct the highlighted fields", errors)
        return out

    # ---------------------------------------------------------------- CRUD
    def exams_list(self) -> list[dict]:
        return [self._exam_out(r) for r in self.db.all(
            "SELECT * FROM exams ORDER BY academic_year DESC, term, created_at DESC, id DESC")]

    # ---------------------------------------------------------------- folders
    def folders_list(self) -> list[dict]:
        return self.db.all("""SELECT f.id, f.name, f.parent_id, f.created_at,
                                     (SELECT COUNT(*) FROM exams e WHERE e.folder_id = f.id) AS exams,
                                     (SELECT COUNT(*) FROM exams e WHERE e.folder_id = f.id AND e.status != 'closed') AS active
                              FROM exam_folders f ORDER BY f.name COLLATE NOCASE""")

    def folders_save(self, name: str, id: int | None = None, parent_id: int | None = None) -> dict:
        name = clean_str(name, 80)
        if not name:
            raise ServiceError("validation", "A folder needs a name", {"name": "Required"})
        if id:
            if not self.db.scalar("SELECT 1 FROM exam_folders WHERE id = ?", (int(id),)):
                raise ServiceError("not_found", "Folder not found")
            self.db.execute("UPDATE exam_folders SET name = ? WHERE id = ?", (name, int(id)))
            fid = int(id)
        else:
            fid = self.db.execute("INSERT INTO exam_folders(name, parent_id, created_at) VALUES (?,?,?)",
                                  (name, int(parent_id) if parent_id else None, utcnow())).lastrowid
        return next(f for f in self.folders_list() if f["id"] == fid)

    def folders_delete(self, id: int) -> dict:
        """Delete a folder; its examinations are kept (moved out of it)."""
        n = self.db.scalar("SELECT COUNT(*) FROM exams WHERE folder_id = ?", (int(id),))
        self.db.execute("UPDATE exams SET folder_id = NULL WHERE folder_id = ?", (int(id),))
        self.db.execute("DELETE FROM exam_folders WHERE id = ?", (int(id),))
        return {"deleted": True, "exams_moved_out": n}

    def exams_years(self) -> dict:
        """Academic years and terms in use (newest first) for the archive filter."""
        rows = self.db.all("SELECT academic_year, term, COUNT(*) AS n, SUM(status = 'closed') AS archived FROM exams "
                           "GROUP BY academic_year, term ORDER BY academic_year DESC, term")
        return {"groups": rows, "years": sorted({r["academic_year"] for r in rows if r["academic_year"]}, reverse=True)}

    def exams_get(self, id: int) -> dict:
        return self._exam_out(self._exam_row(id))

    def exams_create(self, name: str, template_id: int, **params: Any) -> dict:
        vals = self._validate_policy({"name": name, **params})
        layout_ref, layout = self._lock_template_layout(template_id)
        vals.setdefault("grading_scale_json", json.dumps(DEFAULT_SCALE, ensure_ascii=False))
        # A sheet with an exam-form (version) field: one key per printed version.
        if layout.get("version_field"):
            vals.setdefault("versions", len(layout["version_field"]["options"]))
        now = utcnow()
        cols = {**vals, "template_id": int(template_id), "layout_ref": layout_ref,
                "question_count": layout["question_count"], "status": vals.get("status", "active"),
                "created_at": now, "updated_at": now}
        cur = self.db.execute(
            f"INSERT INTO exams({', '.join(cols)}) VALUES ({', '.join('?' * len(cols))})", tuple(cols.values())
        )
        self.db.log("info", "exams", "Examination created", {"exam": cur.lastrowid, "layout": layout["layout_id"]})
        return self.exams_get(cur.lastrowid)

    def exams_update(self, id: int, **params: Any) -> dict:
        row = self._exam_row(id)
        vals = self._validate_policy(params)
        if vals:
            sets = ", ".join(f"{k} = ?" for k in vals)
            self.db.execute(f"UPDATE exams SET {sets}, updated_at = ? WHERE id = ?", (*vals.values(), utcnow(), row["id"]))
            new = {**row, **vals}
            old_ids, new_ids = group_ids(row), group_ids(new)
            if old_ids != new_ids:
                # Keys follow their position: the first group's key stays the
                # first group's key when switching e.g. versions -> stages.
                with self.db.transaction() as c:
                    for o, n in zip(old_ids, new_ids):
                        if o != n:
                            c.execute("UPDATE OR IGNORE answer_keys SET version = ? WHERE exam_id = ? AND version = ?", (n, row["id"], o))
                            c.execute("UPDATE scanned_papers SET exam_version = ? WHERE exam_id = ? AND exam_version = ?", (n, row["id"], o))
                if key_by(new) == "stage":
                    self._assign_stage_groups(row["id"])  # type: ignore[attr-defined]
            grading = {"marks_per_question", "negative_marking", "unanswered_policy", "multi_mark_policy", "allow_negative_total",
                       "grading_scale_json", "pass_percentage", "versions", "bonus_marks", "key_by"}
            if grading & set(vals):  # name, folder, year… don't need a regrade
                self.results_recompute(row["id"])  # type: ignore[attr-defined]
        return self.exams_get(row["id"])

    def exams_delete(self, id: int) -> dict:
        row = self._exam_row(id)
        self.db.execute("DELETE FROM exams WHERE id = ?", (row["id"],))
        self.db.log("warning", "exams", "Examination deleted", {"exam": row["id"], "name": row["name"]})
        return {"deleted": True}

    def exams_duplicate(self, id: int, name: str | None = None) -> dict:
        row = self._exam_row(id)
        now = utcnow()
        new_name = clean_str(name, 160) or f"{row['name']} (copy)"
        cols = {k: row[k] for k in ("description", "exam_code", "exam_date", "template_id", "layout_ref", "question_count",
                                    "marks_per_question", "negative_marking", "unanswered_policy", "multi_mark_policy",
                                    "grading_scale_json", "pass_percentage", "allow_negative_total", "versions", "bonus_marks",
                                    "academic_year", "term", "folder_id")}
        cols.update(name=new_name, status="draft", created_at=now, updated_at=now)
        with self.db.transaction() as c:
            new_id = c.execute(f"INSERT INTO exams({', '.join(cols)}) VALUES ({', '.join('?' * len(cols))})",
                               tuple(cols.values())).lastrowid
            c.execute("INSERT INTO answer_keys(exam_id, version, question_no, correct_options, marks, policy) "
                      "SELECT ?, version, question_no, correct_options, marks, policy FROM answer_keys WHERE exam_id = ?", (new_id, row["id"]))
            c.execute("INSERT INTO exam_students(exam_id, student_id) SELECT ?, student_id FROM exam_students WHERE exam_id = ?",
                      (new_id, row["id"]))
        return self.exams_get(new_id)

    # ---------------------------------------------------------------- key
    def _version(self, row: dict, version: str | None) -> str:
        v = str(version or default_group(row)).upper()[:1]
        if v not in group_ids(row):
            raise ServiceError("validation", f"This examination has no version {v}")
        return v

    def exams_get_key(self, id: int, version: str = "A") -> dict:
        row = self._exam_row(id)
        v = self._version(row, version)
        layout = self._exam_layout(row)
        keys = {r["question_no"]: r for r in self.db.all("SELECT * FROM answer_keys WHERE exam_id = ? AND version = ?", (row["id"], v))}
        questions = []
        for q in layout["answers"]:
            k = keys.get(q["question"])
            questions.append({
                "question": q["question"],
                "options": len(q["options"]),
                "labels": [o["label"] for o in q["options"]],
                "correct": k["correct_options"] if k else "",
                "marks": k["marks"] if k else None,
                "policy": k["policy"] if k else "normal",
            })
        return {"exam_id": row["id"], "version": v, "versions": group_ids(row), "key_by": key_by(row), "questions": questions}

    def exams_set_key(self, id: int, answers: dict[str, Any], version: str = "A") -> dict:
        """``answers``: {question_no: "B" | "AC" | "" | {"correct": "B", "marks": 2, "policy": "normal"}}.
        policy: normal | everyone (faulty question: full marks for all) | dropped (cancelled)."""
        row = self._exam_row(id)
        v = self._version(row, version)
        layout = self._exam_layout(row)
        n_opts = {q["question"]: len(q["options"]) for q in layout["answers"]}
        current = {r["question_no"]: r for r in self.db.all("SELECT * FROM answer_keys WHERE exam_id = ? AND version = ?", (row["id"], v))}
        errors = {}
        clean: list[tuple[int, str, float | None, str]] = []
        for qs, val in answers.items():
            q = int(qs)
            if q not in n_opts:
                errors[str(q)] = "Question not on the sheet"
                continue
            cur = current.get(q)
            if isinstance(val, dict):
                letters = val.get("correct", cur["correct_options"] if cur else "")
                marks = val.get("marks", cur["marks"] if cur else None)
                policy = val.get("policy") or (cur["policy"] if cur else "normal")
            else:
                letters, marks, policy = val, (cur["marks"] if cur else None), (cur["policy"] if cur else "normal")
            letters = "".join(sorted(set(str(letters or "").upper().replace(" ", ""))))
            if not KEY_RE.match(letters) or any("ABCDE".index(ch) >= n_opts[q] for ch in letters):
                errors[str(q)] = f"Use letters A–{'ABCDE'[n_opts[q] - 1]}"
                continue
            if policy not in ("normal", "everyone", "dropped"):
                errors[str(q)] = "Invalid correction"
                continue
            if marks not in (None, ""):
                try:
                    marks = float(marks)
                    if not 0 <= marks <= 100:
                        raise ValueError
                except (TypeError, ValueError):
                    errors[str(q)] = "Marks must be 0–100"
                    continue
            else:
                marks = None
            clean.append((q, letters, marks, policy))
        if errors:
            raise ServiceError("validation", "Some answers are invalid", errors)
        with self.db.transaction() as c:
            for q, letters, marks, policy in clean:
                c.execute("INSERT INTO answer_keys(exam_id, version, question_no, correct_options, marks, policy) VALUES (?,?,?,?,?,?) "
                          "ON CONFLICT(exam_id, version, question_no) DO UPDATE SET correct_options = excluded.correct_options, "
                          "marks = excluded.marks, policy = excluded.policy",
                          (row["id"], v, q, letters, marks, policy))
        changed = [q for q, letters, marks, policy in clean
                   if current.get(q) and (current[q]["policy"] != policy or current[q]["correct_options"] != letters)]
        if changed:
            self.db.log("info", "exams", "Answer key corrected", {"exam": row["id"], "version": v, "questions": changed[:50]})
        self.results_recompute(row["id"])  # type: ignore[attr-defined]
        return self.exams_get_key(row["id"], v)

    def exams_key_from_paper(self, id: int, paper_id: int, version: str | None = None) -> dict:
        """Use a scanned, reviewed master sheet as the answer key (of the
        version bubbled on it, unless ``version`` is given)."""
        row = self._exam_row(id)
        paper = self.db.one("SELECT exam_version FROM scanned_papers WHERE id = ?", (int(paper_id),)) or {}
        answers = {r["question_no"]: r["final_answer"] if r["final_answer"] is not None else r["detected"]
                   for r in self.db.all("SELECT * FROM recognized_answers WHERE paper_id = ?", (int(paper_id),))}
        if not answers:
            raise ServiceError("not_found", "That paper has no recognised answers")
        return self.exams_set_key(row["id"], {str(q): a for q, a in answers.items()}, version or paper.get("exam_version") or "A")

    # ---------------------------------------------------------------- enrolment
    def exams_enrol(self, id: int, student_ids: list[int] | None = None, department: str | None = None,
                    stage: str | None = None, section: str | None = None, all_students: bool = False) -> dict:
        row = self._exam_row(id)
        where, args = [], []
        if student_ids is not None:
            ids = [int(i) for i in student_ids]
            if not ids:
                return self.exams_get(row["id"])
            where.append(f"id IN ({','.join('?' * len(ids))})")
            args += ids
        for col, v in (("department", department), ("stage", stage), ("section", section)):
            if v:
                where.append(f"{col} = ?")
                args.append(v)
        if not where and not all_students:
            raise ServiceError("invalid", "Choose students or a filter")
        sql = "INSERT OR IGNORE INTO exam_students(exam_id, student_id) SELECT ?, id FROM students"
        if where:
            sql += " WHERE " + " AND ".join(where)
        n = self.db.execute(sql, (row["id"], *args)).rowcount
        return {**self.exams_get(row["id"]), "added": n}

    def exams_clear_students(self, id: int) -> dict:
        """Remove this exam's (temporary) student list. Students no other exam
        uses and no sheet refers to are deleted; graded sheets keep their names."""
        row = self._exam_row(id)
        with self.db.transaction() as c:
            n = c.execute("DELETE FROM exam_students WHERE exam_id = ?", (row["id"],)).rowcount
            gone = c.execute("""DELETE FROM students WHERE id NOT IN (SELECT student_id FROM exam_students)
                                AND id NOT IN (SELECT student_id FROM scanned_papers WHERE student_id IS NOT NULL)
                                AND id NOT IN (SELECT student_id FROM results WHERE student_id IS NOT NULL)""").rowcount
        return {**self.exams_get(row["id"]), "removed": n, "deleted": gone}

    def exams_unenrol(self, id: int, student_ids: list[int]) -> dict:
        row = self._exam_row(id)
        with self.db.transaction() as c:
            for s in student_ids:
                c.execute("DELETE FROM exam_students WHERE exam_id = ? AND student_id = ?", (row["id"], int(s)))
        return self.exams_get(row["id"])

    # ---------------------------------------------------------------- printing
    def exams_export_sheets(self, id: int, copies: int = 1, numbered: bool = True, out_path: str | None = None,
                            return_data: bool = False, version: str = "", personal: bool = False,
                            student_ids: list[int] | None = None) -> dict:
        """Print sheets with the exam's *locked* layout (immune to later
        template edits). The header shows the exam name and date.

        ``personal``: one sheet per student of the exam (or ``student_ids``),
        with the name printed and the student number already shaded, sorted
        by name; ``copies`` is then ignored."""
        row = self._exam_row(id)
        lay = self.db.one("SELECT * FROM sheet_layouts WHERE id = ?", (row["layout_ref"],))
        if is_imported(json.loads(lay["design_json"])):
            raise ServiceError("imported_sheet", "This exam uses an existing sheet: print it from its original source")
        design = normalize_any(json.loads(lay["design_json"]))
        design["header"]["exam_title"] = design["header"]["exam_title"] or row["name"]
        if row["exam_date"]:
            design["header"]["exam_date"] = row["exam_date"]
        students = None
        if personal:
            if student_ids:
                ids = [int(s) for s in student_ids]
                students = self.db.all(f"SELECT * FROM students WHERE id IN ({','.join('?' * len(ids))}) ORDER BY full_name", tuple(ids))
            else:
                students = self.db.all("""SELECT s.* FROM exam_students es JOIN students s ON s.id = es.student_id
                                          WHERE es.exam_id = ? ORDER BY s.full_name""", (row["id"],))
            if not students:
                raise ServiceError("no_students", "Add this exam's students first (import them from Excel)")
            copies = len(students)
        copies = int(copies)
        if not 1 <= copies <= 5000:
            raise ServiceError("validation", "Copies must be between 1 and 5000")
        serial_start = 0
        if numbered:
            last = self.db.scalar("SELECT MAX(serial_end) FROM print_runs WHERE layout_ref = ? AND serial_start > 0", (lay["id"],))
            serial_start = (last or 0) + 1
        try:
            pdf, layout = render_pdf(design, self.profile_get(include_logo=False), self._logo_path(), copies, serial_start,  # type: ignore[attr-defined]
                                     version=str(version or ""), students=students)
        except SheetRenderError as exc:
            raise ServiceError("render", str(exc)) from exc
        if layout["layout_id"] != lay["layout_id"]:  # pragma: no cover - guarded by design
            raise ServiceError("layout_changed", "Locked layout could not be reproduced")
        path = Path(out_path).expanduser().with_suffix(".pdf") if out_path else \
            self.dirs.exports / f"{safe_filename(row['name'])}-{datetime.now().strftime('%Y%m%d-%H%M%S')}.pdf"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(pdf)
        path.with_suffix(".layout.json").write_text(json.dumps(layout, ensure_ascii=False, indent=2), encoding="utf-8")
        serial_end = serial_start + copies - 1 if serial_start else 0
        self.db.execute("INSERT INTO print_runs(layout_ref, exam_id, copies, serial_start, serial_end, file_path, created_at) VALUES (?,?,?,?,?,?,?)",
                        (lay["id"], row["id"], copies, serial_start, serial_end, str(path), utcnow()))
        out = {"path": str(path), "layout_path": str(path.with_suffix(".layout.json")), "layout_id": layout["layout_id"],
               "pages": copies, "serial_start": serial_start, "serial_end": serial_end, "bytes": len(pdf), "file_name": path.name}
        if return_data:
            out["pdf_base64"] = b64(pdf)
        return out
