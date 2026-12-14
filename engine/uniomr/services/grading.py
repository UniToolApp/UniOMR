"""Grading and analytics.

Scoring rules (per question with a key; questions without a key are ignored):

* single mark contained in the accepted letters -> +marks (correct);
* blank -> 0, or −negative_marking when ``unanswered_policy == 'negative'``;
* several marks -> incorrect; penalised only when ``multi_mark_policy == 'wrong'``;
* any other single mark -> incorrect, −negative_marking.

The total is floored at 0 unless ``allow_negative_total``. Papers are graded
only when every answer is resolved (status ``processed`` or ``approved``).
"""

from __future__ import annotations

import json
import math
import statistics
from typing import Any

from ..db.database import utcnow
from .base import ServiceError
from .groups import default_group, group_ids
from .exams import grade_for
from .curve import curve_pct

LETTERS = "ABCDE"


def effective_answer(row: dict) -> str | None:
    """Final answer for a recognised row; None = unresolved (needs review)."""
    if row["final_answer"] is not None:
        return row["final_answer"]
    if row["flag"] in ("ok", "blank", "multiple"):
        return row["detected"]
    return None


def score_answer(answer: str, key: str, marks: float, exam: dict, policy: str = "normal") -> tuple[str, float]:
    """Return (outcome, points); outcome in correct | incorrect | blank | multiple.
    ``policy == "everyone"``: a faulty question, full marks for every student."""
    if policy == "everyone":
        return "correct", marks
    neg = float(exam["negative_marking"] or 0)
    if not answer:
        return "blank", (-neg if exam["unanswered_policy"] == "negative" else 0.0)
    if len(answer) > 1:
        return "multiple", (-neg if exam["multi_mark_policy"] == "wrong" else 0.0)
    if answer in key:
        return "correct", marks
    return "incorrect", -neg


class GradingMixin:
    db: Any

    def _key_rows(self, exam_id: int, version: str = "A") -> dict[int, dict]:
        """Keyed questions of one version: {q: {"correct", "marks", "policy"}}.
        A question counts as keyed when it has a correct answer or a policy
        (full marks for everyone / cancelled)."""
        return {r["question_no"]: {"correct": r["correct_options"], "marks": r["marks"], "policy": r["policy"]}
                for r in self.db.all("SELECT * FROM answer_keys WHERE exam_id = ? AND version = ? AND (correct_options != '' OR policy != 'normal')",
                                     (exam_id, version or "A"))}

    def _key_map(self, exam_id: int, version: str = "A") -> dict[int, tuple[str, float | None]]:
        return {q: (k["correct"], k["marks"]) for q, k in self._key_rows(exam_id, version).items()}

    @staticmethod
    def _paper_version(paper: dict, exam: dict) -> str | None:
        """The key group a paper is graded with; None = unknown (needs review)."""
        ids = group_ids(exam)
        if len(ids) == 1:
            return ids[0]
        return paper["exam_version"] if paper["exam_version"] in ids else None

    def grade_paper(self, paper_id: int) -> dict | None:
        paper = self.db.one("SELECT * FROM scanned_papers WHERE id = ?", (int(paper_id),))
        if not paper:
            raise ServiceError("not_found", "Paper not found")
        exam = self.db.one("SELECT * FROM exams WHERE id = ?", (paper["exam_id"],))
        # Scores exist only once the user pressed "Grade" for this exam; until
        # then sheets are just read and checked.
        allowed = ("processed", "approved", "needs_review") if exam["grade_review"] else ("processed", "approved")
        if not exam["graded_at"] or paper["status"] not in allowed:
            self.db.execute("DELETE FROM results WHERE paper_id = ?", (paper["id"],))
            return None
        version = self._paper_version(paper, exam)
        if version is None:  # several versions and this paper's is unknown
            self.db.execute("DELETE FROM results WHERE paper_id = ?", (paper["id"],))
            return None
        keys = self._key_rows(exam["id"], version)
        rows = {r["question_no"]: r for r in self.db.all("SELECT * FROM recognized_answers WHERE paper_id = ?", (paper["id"],))}
        correct = incorrect = unanswered = 0
        score = max_score = 0.0
        for q, k in keys.items():
            if k["policy"] == "dropped":  # cancelled question: not in score or maximum
                continue
            m = float(k["marks"] if k["marks"] is not None else exam["marks_per_question"])
            max_score += m
            r = rows.get(q)
            ans = effective_answer(r) if r else ""
            if ans is None:  # should not happen for processed/approved papers
                ans = ""
            outcome, pts = score_answer(ans, k["correct"], m, exam, k["policy"])
            score += pts
            if outcome == "correct":
                correct += 1
            elif outcome == "blank":
                unanswered += 1
            else:
                incorrect += 1
        bonus = float(exam["bonus_marks"] or 0)
        if bonus:  # marks added for every student (e.g. a disputed question), never above the maximum
            score = min(score + bonus, max_score) if max_score else score
        if not exam["allow_negative_total"]:
            score = max(0.0, score)
        raw_pct = round(100.0 * score / max_score, 2) if max_score else 0.0
        pct = raw_pct
        curve = self._curve_of(exam)  # type: ignore[attr-defined]
        if curve and max_score:
            # The curve works on the percentage; the score follows it.
            pct = curve_pct(raw_pct, curve, self._raw_highest(exam["id"], raw_pct), float(exam["pass_percentage"]))  # type: ignore[attr-defined]
            score = max_score * pct / 100.0
        grade = grade_for(pct, json.loads(exam["grading_scale_json"] or "[]"))
        self.db.execute(
            """INSERT INTO results(paper_id, exam_id, student_id, correct, incorrect, unanswered, score, max_score, percentage, grade, computed_at, exam_version, raw_percentage)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
               ON CONFLICT(paper_id) DO UPDATE SET student_id=excluded.student_id, correct=excluded.correct,
                 incorrect=excluded.incorrect, unanswered=excluded.unanswered, score=excluded.score,
                 max_score=excluded.max_score, percentage=excluded.percentage, grade=excluded.grade, computed_at=excluded.computed_at,
                 exam_version=excluded.exam_version, raw_percentage=excluded.raw_percentage""",
            (paper["id"], exam["id"], paper["student_id"], correct, incorrect, unanswered, round(score, 3), max_score, pct, grade, utcnow(), version, raw_pct),
        )
        return {"correct": correct, "incorrect": incorrect, "unanswered": unanswered, "score": round(score, 3),
                "max_score": max_score, "percentage": pct, "grade": grade}

    def exams_grade(self, id: int, include_review: bool = True) -> dict:
        """The "Grade" button: compute every score of the exam now.
        ``include_review``: also grade sheets still marked for review (their
        open questions count as no answer; unknown students stay unnamed)."""
        import time

        t0 = time.time()
        exam = self.db.one("SELECT * FROM exams WHERE id = ?", (int(id),))
        if not exam:
            raise ServiceError("not_found", "Examination not found")
        self.db.execute("UPDATE exams SET graded_at = ?, grade_review = ? WHERE id = ?", (utcnow(), 1 if include_review else 0, exam["id"]))
        ids = [r["id"] for r in self.db.all("SELECT id FROM scanned_papers WHERE exam_id = ?", (exam["id"],))]
        graded = sum(1 for i in ids if self.grade_paper(i) is not None)
        if exam["curve_json"] and '"top"' in exam["curve_json"]:
            for i in ids:
                self.grade_paper(i)
        s = self.results_summary(exam["id"])
        return {"graded": graded, "papers": len(ids), "review_left": s["papers"]["review"], "failed": s["papers"]["failed"],
                "mean": s["mean"], "pass_rate": s["pass_rate"], "highest": s["highest"], "seconds": round(time.time() - t0, 2)}

    def results_recompute(self, exam_id: int) -> dict:
        ids = [r["id"] for r in self.db.all("SELECT id FROM scanned_papers WHERE exam_id = ?", (int(exam_id),))]
        for i in ids:
            self.grade_paper(i)
        exam = self.db.one("SELECT curve_json FROM exams WHERE id = ?", (int(exam_id),))
        if exam and exam["curve_json"] and '"top"' in exam["curve_json"]:
            for i in ids:  # the highest raw score is final only after the first pass
                self.grade_paper(i)
        return {"recomputed": len(ids)}

    # ---------------------------------------------------------------- queries
    def results_list(self, exam_id: int, search: str = "", department: str = "") -> list[dict]:
        sql = """SELECT r.*, p.student_number_read, p.sheet_serial, p.status, s.student_number, s.full_name,
                        s.department, s.stage, s.section
                 FROM results r JOIN scanned_papers p ON p.id = r.paper_id
                 LEFT JOIN students s ON s.id = r.student_id
                 WHERE r.exam_id = ?"""
        rows = self.db.all(sql + " ORDER BY r.score DESC, s.full_name", (int(exam_id),))
        # Competition ranking (1, 2, 2, 4) over the whole exam, before filtering.
        rank, prev = 0, None
        for i, r in enumerate(rows, start=1):
            if r["score"] != prev:
                rank, prev = i, r["score"]
            r["rank"] = rank
        if search:
            s = search.strip().lower()
            rows = [r for r in rows if s in (r["full_name"] or "").lower() or s in (r["student_number"] or r["student_number_read"] or "")]
        if department:
            rows = [r for r in rows if r["department"] == department]
        return rows

    def results_summary(self, exam_id: int) -> dict:
        exam = self.db.one("SELECT * FROM exams WHERE id = ?", (int(exam_id),))
        if not exam:
            raise ServiceError("not_found", "Examination not found")
        rows = self.db.all("SELECT percentage, score, max_score, grade, raw_percentage FROM results WHERE exam_id = ?", (exam["id"],))
        pcts = [r["percentage"] for r in rows]
        sp = sorted(pcts)

        def quant(f: float) -> float:
            k = (len(sp) - 1) * f
            lo, hi = math.floor(k), math.ceil(k)
            return round(sp[lo] + (sp[hi] - sp[lo]) * (k - lo), 2)
        scale = json.loads(exam["grading_scale_json"] or "[]")
        dist = {s["grade"]: 0 for s in scale}
        for r in rows:
            dist[r["grade"]] = dist.get(r["grade"], 0) + 1
        hist = [0] * 10
        for p in pcts:
            hist[min(9, int(p // 10))] += 1
        papers = self.db.one("""SELECT COUNT(*) AS total, SUM(status='needs_review') AS review, SUM(status='failed') AS failed,
                                       SUM(status='pending') AS pending FROM scanned_papers WHERE exam_id = ?""", (exam["id"],))
        return {
            "graded": len(rows),
            "papers": {k: (papers or {}).get(k) or 0 for k in ("total", "review", "failed", "pending")},
            "enrolled": self.db.scalar("SELECT COUNT(*) FROM exam_students WHERE exam_id = ?", (exam["id"],)),
            "absent": self.db.scalar("""SELECT COUNT(*) FROM exam_students es WHERE es.exam_id = ? AND NOT EXISTS
                                        (SELECT 1 FROM scanned_papers p WHERE p.exam_id = es.exam_id AND p.student_id = es.student_id)""", (exam["id"],)),
            "max_score": rows[0]["max_score"] if rows else None,
            "mean": round(statistics.fmean(pcts), 2) if pcts else None,
            "median": round(statistics.median(pcts), 2) if pcts else None,
            "stdev": round(statistics.pstdev(pcts), 2) if len(pcts) > 1 else None,
            "highest": max(pcts) if pcts else None,
            "lowest": min(pcts) if pcts else None,
            "pass_rate": round(100 * sum(p >= exam["pass_percentage"] for p in pcts) / len(pcts), 1) if pcts else None,
            "pass_percentage": exam["pass_percentage"],
            "grade_distribution": [{"grade": g, "count": c} for g, c in dist.items()],
            "histogram": [{"from": i * 10, "to": i * 10 + 10, "count": c} for i, c in enumerate(hist)],
            "box": {"min": sp[0], "q1": quant(0.25), "median": quant(0.5), "q3": quant(0.75), "max": sp[-1]} if sp else None,
            "curve": self._curve_of(exam),  # type: ignore[attr-defined]
            "raw_mean": round(statistics.fmean([r["raw_percentage"] if r["raw_percentage"] is not None else r["percentage"] for r in rows]), 2) if rows else None,
            "reliability": self._reliability(exam),
        }

    def _reliability(self, exam: dict) -> dict | None:
        """KR-20: how consistently the questions measure the same thing
        (0..1; about 0.7 or more is good for a class test)."""
        papers = self.db.all("""SELECT p.id, p.exam_version, p.student_id FROM scanned_papers p JOIN results r ON r.paper_id = p.id
                                WHERE p.exam_id = ?""", (exam["id"],))
        if len(papers) < 5:
            return None
        keys = {v: self._key_rows(exam["id"], v) for v in group_ids(exam)}
        ids = [p["id"] for p in papers]
        ans: dict[int, dict[int, str]] = {}
        for r in self.db.all(f"SELECT * FROM recognized_answers WHERE paper_id IN ({','.join('?' * len(ids))})", tuple(ids)):
            ans.setdefault(r["paper_id"], {})[r["question_no"]] = effective_answer(r) or ""
        qs = sorted({q for k in keys.values() for q, row in k.items() if row["correct"] and row["policy"] == "normal"})
        if len(qs) < 3:
            return None
        matrix = []
        for p in papers:
            k = keys.get(self._paper_version(p, exam) or default_group(exam)) or next(iter(keys.values()))
            a = ans.get(p["id"], {})
            matrix.append([1 if (k.get(q) and k[q]["policy"] == "normal" and k[q]["correct"] and a.get(q) and len(a[q]) == 1
                                 and a[q] in k[q]["correct"]) else 0 for q in qs])
        totals = [sum(r) for r in matrix]
        var = statistics.pvariance(totals)
        if var <= 0:
            return None
        n = len(matrix)
        pq = sum((c / n) * (1 - c / n) for c in (sum(r[i] for r in matrix) for i in range(len(qs))))
        kr = len(qs) / (len(qs) - 1) * (1 - pq / var)
        kr = max(0.0, min(1.0, kr))
        level = "excellent" if kr >= 0.85 else "good" if kr >= 0.7 else "fair" if kr >= 0.5 else "poor"
        return {"kr20": round(kr, 3), "items": len(qs), "students": n, "level": level}

    def results_question_stats(self, exam_id: int, version: str | None = None) -> list[dict]:
        """Per-question statistics over graded papers.

        * ``p`` (difficulty index) = proportion correct;
        * ``discrimination`` = p(upper 27%) − p(lower 27%) by total score;
        * option distribution, blank and multiple-mark rates.
        """
        exam = self.db.one("SELECT * FROM exams WHERE id = ?", (int(exam_id),))
        if not exam:
            raise ServiceError("not_found", "Examination not found")
        version = (version or default_group(exam)).upper()[:1]
        krows = self._key_rows(exam["id"], version)
        keys = {q: (k["correct"], k["marks"]) for q, k in krows.items()}
        papers = self.db.all("SELECT r.paper_id, r.score FROM results r WHERE r.exam_id = ? AND COALESCE(r.exam_version, ?) = ? "
                             "ORDER BY r.score DESC", (exam["id"], default_group(exam), version))
        n = len(papers)
        k = max(1, math.ceil(n * 0.27)) if n >= 4 else 0
        upper = {p["paper_id"] for p in papers[:k]}
        lower = {p["paper_id"] for p in papers[n - k:]} if k else set()
        answers: dict[int, list[tuple[int, str]]] = {}
        if n:
            ids = [p["paper_id"] for p in papers]
            for r in self.db.all(f"SELECT * FROM recognized_answers WHERE paper_id IN ({','.join('?' * len(ids))})", tuple(ids)):
                answers.setdefault(r["question_no"], []).append((r["paper_id"], effective_answer(r) or ""))
        n_opts = {}
        lay = self.db.one("SELECT layout_json FROM sheet_layouts WHERE id = ?", (exam["layout_ref"],))
        if lay:
            n_opts = {q["question"]: len(q["options"]) for q in json.loads(lay["layout_json"])["answers"]}
        out = []
        for q in sorted(n_opts or answers):
            key = keys.get(q, ("", None))[0]
            policy = krows.get(q, {}).get("policy", "normal")
            lst = answers.get(q, [])
            total = len(lst)
            counts = {L: 0 for L in LETTERS[: n_opts.get(q, 5)]}
            blank = multi = correct = 0
            cu = cl = 0
            upper_counts: dict[str, int] = {}
            lower_counts: dict[str, int] = {}
            for pid, a in lst:
                if a and len(a) == 1 and pid in upper:
                    upper_counts[a] = upper_counts.get(a, 0) + 1
                if a and len(a) == 1 and pid in lower:
                    lower_counts[a] = lower_counts.get(a, 0) + 1
                if not a:
                    blank += 1
                elif len(a) > 1:
                    multi += 1
                else:
                    counts[a] = counts.get(a, 0) + 1
                    if a in key and policy == "normal":
                        correct += 1
                        cu += pid in upper
                        cl += pid in lower
            p = correct / total if total and key and policy == "normal" else None
            wrong = {L: c for L, c in counts.items() if L not in key}
            top_wrong = max(wrong.items(), key=lambda kv: kv[1]) if wrong and max(wrong.values()) > 0 else None
            # "The key may be wrong": the strongest students mostly chose one
            # other letter, more often than the key.
            suspect = None
            n_upper = len(upper)
            if key and policy == "normal" and n_upper >= 3:
                key_up = sum(c for L, c in upper_counts.items() if L in key)
                alt = max(((L, c) for L, c in upper_counts.items() if L not in key), key=lambda kv: kv[1], default=None)
                if alt and alt[1] > key_up and alt[1] >= 0.4 * n_upper:
                    suspect = {"letter": alt[0], "upper_pct": round(100 * alt[1] / n_upper, 1),
                               "key_upper_pct": round(100 * key_up / n_upper, 1), "upper_n": n_upper}
            out.append({
                "question": q, "key": key, "responses": total, "policy": policy, "key_suspect": suspect,
                "p": round(p, 3) if p is not None else None,
                "discrimination": round((cu - cl) / k, 3) if k and key and policy == "normal" else None,
                "difficulty": None if p is None else ("very_hard" if p < 0.25 else "hard" if p < 0.5 else "moderate" if p < 0.8 else "easy"),
                "options": [{"letter": L, "count": c, "pct": round(100 * c / total, 1) if total else 0.0, "is_key": L in key,
                             "upper": upper_counts.get(L, 0), "lower": lower_counts.get(L, 0),
                             "distractor": _distractor(L, c, total, key, policy, upper_counts.get(L, 0), lower_counts.get(L, 0))}
                            for L, c in counts.items()],
                "blank_pct": round(100 * blank / total, 1) if total else 0.0,
                "multiple_pct": round(100 * multi / total, 1) if total else 0.0,
                "incorrect_pct": round(100 * (total - correct - blank) / total, 1) if total and key else None,
                "most_common_wrong": {"letter": top_wrong[0], "pct": round(100 * top_wrong[1] / total, 1)} if top_wrong else None,
            })
        return out

    def results_student(self, paper_id: int) -> dict:
        paper = self.db.one("""SELECT p.*, s.full_name, s.student_number, s.department, s.stage, s.section
                               FROM scanned_papers p LEFT JOIN students s ON s.id = p.student_id WHERE p.id = ?""", (int(paper_id),))
        if not paper:
            raise ServiceError("not_found", "Paper not found")
        exam = self.db.one("SELECT * FROM exams WHERE id = ?", (paper["exam_id"],))
        version = self._paper_version(paper, exam) or default_group(exam)
        keys = self._key_rows(exam["id"], version)
        res = self.db.one("SELECT * FROM results WHERE paper_id = ?", (paper["id"],))
        items = []
        for r in self.db.all("SELECT * FROM recognized_answers WHERE paper_id = ? ORDER BY question_no", (paper["id"],)):
            k = keys.get(r["question_no"], {"correct": "", "marks": None, "policy": "normal"})
            key, marks, policy = k["correct"], k["marks"], k["policy"]
            ans = effective_answer(r)
            if policy == "dropped":
                outcome, pts = "dropped", 0.0
            elif (key or policy == "everyone") and ans is not None:
                outcome, pts = score_answer(ans or "", key, float(marks if marks is not None else exam["marks_per_question"]), exam, policy)
            else:
                outcome, pts = None, 0.0
            items.append({"question": r["question_no"], "answer": ans, "key": key, "outcome": outcome, "points": pts,
                          "corrected": bool(r["corrected"]), "policy": policy})
        return {"paper": paper, "result": res, "exam": {"id": exam["id"], "name": exam["name"]}, "answers": items, "version": version}

    def results_key_suspects(self, exam_id: int) -> list[dict]:
        """Questions whose key may be wrong, over every key group of the exam."""
        exam = self.db.one("SELECT * FROM exams WHERE id = ?", (int(exam_id),))
        if not exam:
            raise ServiceError("not_found", "Examination not found")
        out = []
        for v in group_ids(exam):
            for q in self.results_question_stats(exam["id"], v):
                if q.get("key_suspect"):
                    out.append({"question": q["question"], "version": v, "key": q["key"], "p": q["p"],
                                "discrimination": q["discrimination"], **q["key_suspect"]})
        return out


def _distractor(letter: str, count: int, total: int, key: str, policy: str, upper: int, lower: int) -> str | None:
    """How a wrong option behaves: "dead" when almost nobody picks it (it does
    not distract), "misleading" when strong students pick it more than weak
    ones (often an ambiguous wording or a second right answer)."""
    if not key or policy != "normal" or letter in key or total < 10:
        return None
    if upper >= 2 and upper > lower:
        return "misleading"
    if count / total < 0.05:
        return "dead"
    return "working"
