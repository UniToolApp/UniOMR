"""Compare UniOMR's results with a results file exported from Remark Office
OMR (Excel .xlsx or CSV), student by student and question by question.

Remark exports differ by template and version, so columns are detected:
the student-ID column, one column per question ("Q1", "Question 1",
"السؤال 1", or just "1") and, if present, a total-score column. The
detection can be overridden by the user. Answers are normalised (A-E,
Arabic letters, 1-5, multiple marks such as "A,B" or "AB", blanks).
"""

from __future__ import annotations

import csv
import io
import re
import statistics
from pathlib import Path
from typing import Any

from .base import ServiceError, unb64
from .grading import effective_answer

AR_LETTERS = {"أ": "A", "ا": "A", "ب": "B", "ج": "C", "د": "D", "ه": "E", "هـ": "E"}
Q_HEADER = re.compile(r"^\s*(?:q(?:uestion)?|item|سؤال|السؤال|س)?\s*[.#:_-]?\s*(\d{1,3})\s*$", re.IGNORECASE)
ID_WORDS = ("student id", "studentid", "student number", "id", "رقم", "الرقم", "student no", "reg")
NAME_WORDS = ("name", "الاسم", "اسم")
SCORE_WORDS = ("total score", "score", "total", "points", "raw score", "الدرجة", "المجموع")
MULTI = "*"


def norm_answer(v: Any) -> str:
    """'b' -> 'B'; 'A,C' / 'CA' -> 'AC'; '' / '.' / '-' -> ''; '*' (multiple) -> '*'."""
    s = str(v if v is not None else "").strip()
    if s in ("", ".", "-", "_", "—", "0", "nan", "None"):
        return ""
    if s in ("*", "M", "MULT", "MULTI"):
        return MULTI
    out = set()
    for ch in re.split(r"[\s,;/|+]+|", s.upper()):
        ch = AR_LETTERS.get(ch, ch)
        if ch in "ABCDE" and ch:
            out.add(ch)
        elif ch in "12345" and ch:
            out.add("ABCDE"[int(ch) - 1])
    return "".join(sorted(out))


def norm_id(v: Any) -> str:
    s = str(v if v is not None else "").strip()
    if re.fullmatch(r"\d+\.0", s):
        s = s[:-2]
    return s.lstrip("0") or s


def read_table(name: str, data: bytes) -> list[list[Any]]:
    ext = Path(name).suffix.lower()
    if ext in (".xlsx", ".xlsm"):
        from openpyxl import load_workbook

        wb = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
        ws = wb.worksheets[0]
        return [list(r) for r in ws.iter_rows(values_only=True)]
    if ext in (".csv", ".txt", ".tsv"):
        text = data.decode("utf-8-sig", errors="replace")
        dialect = csv.Sniffer().sniff(text[:4096], delimiters=",;\t") if text.strip() else csv.excel
        return [row for row in csv.reader(io.StringIO(text), dialect)]
    raise ServiceError("bad_type", "Save the Remark export as Excel (.xlsx) or CSV and try again")


def detect(rows: list[list[Any]]) -> dict:
    """Find the header row and the ID / name / score / question columns."""
    best = None
    for i, row in enumerate(rows[:30]):
        qcols = {}
        for j, h in enumerate(row):
            m = Q_HEADER.match(str(h or ""))
            if m:
                qcols[j] = int(m.group(1))
        if len(qcols) >= 3 and (best is None or len(qcols) > len(best[1])):
            best = (i, qcols)
    if best is None:
        raise ServiceError("no_questions", "No question columns were found (expected headers like Q1, Q2 … or 1, 2 …)")
    hi, qcols = best
    header = [str(h or "").strip() for h in rows[hi]]
    low = [h.lower() for h in header]

    def find(words: tuple[str, ...]) -> int | None:
        for w in words:
            for j, h in enumerate(low):
                if j in qcols:
                    continue
                if h == w or (len(w) > 2 and w in h):
                    return j
        return None
    return {"header_row": hi, "header": header, "questions": {str(j): q for j, q in qcols.items()},
            "id_col": find(ID_WORDS), "name_col": find(NAME_WORDS), "score_col": find(SCORE_WORDS)}


class RemarkCompareMixin:
    db: Any

    def compare_remark(self, exam_id: int, file: dict, id_col: int | None = None, score_col: int | None = None) -> dict:
        exam = self.db.one("SELECT * FROM exams WHERE id = ?", (int(exam_id),))
        if not exam:
            raise ServiceError("not_found", "Examination not found")
        if file.get("path"):
            p = Path(file["path"]).expanduser()
            name, data = p.name, p.read_bytes()
        else:
            name, data = str(file.get("name") or "remark.csv"), unb64(file.get("data_base64", ""))
        rows = read_table(name, data)
        det = detect(rows)
        if id_col is not None:
            det["id_col"] = int(id_col)
        if score_col is not None:
            det["score_col"] = None if int(score_col) < 0 else int(score_col)
        if det["id_col"] is None:
            raise ServiceError("no_id", "Choose the student-ID column", {"detected": det})
        qcols = {int(j): q for j, q in det["questions"].items()}

        # Remark side, keyed by normalised student id.
        theirs: dict[str, dict] = {}
        for row in rows[det["header_row"] + 1:]:
            if det["id_col"] >= len(row):
                continue
            sid = norm_id(row[det["id_col"]])
            if not sid:
                continue
            score = None
            if det["score_col"] is not None and det["score_col"] < len(row):
                try:
                    score = float(str(row[det["score_col"]]).replace(",", "."))
                except (TypeError, ValueError):
                    score = None
            theirs[sid] = {"answers": {q: norm_answer(row[j]) if j < len(row) else "" for j, q in qcols.items()},
                           "score": score, "name": str(row[det["name_col"]]) if det["name_col"] is not None and det["name_col"] < len(row) else None}

        # UniOMR side.
        ours: dict[str, dict] = {}
        for r in self.results_list(exam["id"]):  # type: ignore[attr-defined]
            sid = norm_id(r["student_number"] or r["student_number_read"] or "")
            if not sid:
                continue
            ans = {a["question_no"]: effective_answer(a) or "" for a in
                   self.db.all("SELECT * FROM recognized_answers WHERE paper_id = ?", (r["paper_id"],))}
            ours[sid] = {"paper_id": r["paper_id"], "name": r["full_name"], "score": r["score"], "answers": ans,
                         "corrected": {a["question_no"] for a in self.db.all("SELECT question_no FROM recognized_answers WHERE paper_id = ? AND corrected = 1", (r["paper_id"],))}}

        matched = sorted(set(theirs) & set(ours))
        students, agree, total, score_same, diffs = [], 0, 0, 0, []
        for sid in matched:
            t, o = theirs[sid], ours[sid]
            dq = []
            for q, ta in t["answers"].items():
                oa = o["answers"].get(q, "")
                oa_cmp = MULTI if len(oa) > 1 and ta == MULTI else oa
                total += 1
                if oa_cmp == ta:
                    agree += 1
                else:
                    dq.append({"question": q, "uniomr": oa, "remark": ta, "reviewed": q in o["corrected"]})
            sdiff = None if t["score"] is None else round(o["score"] - t["score"], 3)
            if sdiff is not None:
                diffs.append(abs(sdiff))
                score_same += abs(sdiff) < 1e-6
            students.append({"student_number": sid, "name": o["name"] or t["name"], "paper_id": o["paper_id"],
                             "uniomr_score": o["score"], "remark_score": t["score"], "score_diff": sdiff, "differences": dq})
        students.sort(key=lambda s: (-len(s["differences"]), -abs(s["score_diff"] or 0)))
        with_score = [s for s in students if s["remark_score"] is not None]
        return {
            "file_name": name,
            "detected": {**det, "header": det["header"][:200]},
            "students_remark": len(theirs), "students_uniomr": len(ours), "matched": len(matched),
            "only_remark": sorted(set(theirs) - set(ours))[:200], "only_uniomr": sorted(set(ours) - set(theirs))[:200],
            "answers_compared": total, "answers_agree": agree,
            "answer_agreement": round(100 * agree / total, 2) if total else None,
            "students_identical": sum(1 for s in students if not s["differences"]),
            "score_compared": len(with_score), "score_identical": score_same,
            "score_agreement": round(100 * score_same / len(with_score), 2) if with_score else None,
            "mean_abs_score_diff": round(statistics.fmean(diffs), 3) if diffs else None,
            "students": students[:1000],
        }
