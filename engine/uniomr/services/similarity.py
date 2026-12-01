"""Answer-similarity analysis (copying detection), classical statistics only.

Two students who both answer a question wrongly and pick the *same* wrong
option share an "exact error in common". Some of that happens by chance,
more often on questions where most wrong answers fall on one popular
distractor. For every pair of papers of the same version this module
computes:

* ``identical_wrong`` (EEIC): questions both answered with the same wrong option;
* ``both_wrong``: questions both answered wrongly (any wrong option);
* ``differences`` (D): questions where their answers differ (blank counts);
* ``expected`` and ``z``: chance expectation of EEIC given both_wrong and each
  question's distribution of wrong options among all students, and how many
  standard deviations the observed count lies above it;
* ``harpp_hogan`` = EEIC / D (values >= 1 are classically suspicious).

Flags (calibrated on simulated classes of 80 students, 50 questions: a
student copying 70 % of a weak student's paper is caught 19 times in 20, with
about one false flag per ten classes):

* ``high``: Harpp-Hogan >= 1, z >= 3.5 and EEIC >= 8;
* ``check``: Harpp-Hogan >= 0.8, z >= 3.5 and EEIC >= 6.

This is a statistical indication for the examination committee to look at
the two papers (and the seating), never proof of copying.
"""

from __future__ import annotations

from typing import Any

import numpy as np

from .base import ServiceError
from .grading import effective_answer
from .groups import group_ids

LETTERS = "ABCDE"
HIGH = {"z": 3.5, "identical_wrong": 8, "harpp_hogan": 1.0}
CHECK = {"z": 3.5, "identical_wrong": 6, "harpp_hogan": 0.8}


def pair_statistics(answers: np.ndarray, wrong: np.ndarray) -> dict[str, np.ndarray]:
    """``answers``: n x Q int codes (0 blank, 1-5 single option, 6 multiple);
    ``wrong``: n x Q bool, single option that is not accepted.
    Returns n x n matrices: eeic, both_wrong, differences, expected, var."""
    n, q = answers.shape
    w = wrong.astype(np.float64)
    eeic = np.zeros((n, n))
    same = np.zeros((n, n))
    counts = np.zeros((5, q))
    for k in range(1, 7):
        a = (answers == k).astype(np.float64)
        same += a @ a.T
        if k <= 5:
            m = a * w
            eeic += m @ m.T
            counts[k - 1] = m.sum(axis=0)
    same += (answers == 0).astype(np.float64) @ (answers == 0).astype(np.float64).T
    total_wrong = counts.sum(axis=0)
    with np.errstate(invalid="ignore", divide="ignore"):
        p = np.where(total_wrong > 0, counts / total_wrong, 0.0)
    e_q = (p ** 2).sum(axis=0)  # chance two wrong answers to q coincide
    both = w @ w.T
    expected = (w * e_q) @ w.T
    var = (w * (e_q * (1 - e_q))) @ w.T
    return {"eeic": eeic, "both_wrong": both, "differences": q - same, "expected": expected, "var": var}


class SimilarityMixin:
    db: Any

    def results_similarity(self, exam_id: int, limit: int = 100) -> dict:
        exam = self.db.one("SELECT * FROM exams WHERE id = ?", (int(exam_id),))
        if not exam:
            raise ServiceError("not_found", "Examination not found")
        rows = self.results_list(exam["id"])  # type: ignore[attr-defined]
        pairs: list[dict] = []
        compared = 0
        gids = group_ids(exam)
        for version in gids:
            group = [r for r in rows if (r.get("exam_version") or gids[0]) == version]
            if len(group) < 2:
                continue
            keys = self._key_rows(exam["id"], version)  # type: ignore[attr-defined]
            qs = sorted(q for q, k in keys.items() if k["policy"] == "normal" and k["correct"])
            if not qs:
                continue
            ids = [r["paper_id"] for r in group]
            ans: dict[int, dict[int, str]] = {i: {} for i in ids}
            for a in self.db.all(f"SELECT * FROM recognized_answers WHERE paper_id IN ({','.join('?' * len(ids))})", tuple(ids)):
                ans[a["paper_id"]][a["question_no"]] = effective_answer(a) or ""
            codes = np.zeros((len(ids), len(qs)), np.int8)
            wrong = np.zeros((len(ids), len(qs)), bool)
            for i, pid in enumerate(ids):
                for j, q in enumerate(qs):
                    v = ans[pid].get(q, "")
                    if not v:
                        continue
                    if len(v) > 1:
                        codes[i, j] = 6
                        continue
                    codes[i, j] = LETTERS.index(v) + 1
                    wrong[i, j] = v not in keys[q]["correct"]
            st = pair_statistics(codes, wrong)
            n = len(ids)
            compared += n * (n - 1) // 2
            iu, ju = np.triu_indices(n, k=1)
            eeic = st["eeic"][iu, ju]
            sd = np.sqrt(np.maximum(st["var"][iu, ju], 1e-9))
            z = (eeic - st["expected"][iu, ju]) / sd
            hh = eeic / np.maximum(st["differences"][iu, ju], 1)
            cand = np.nonzero((z >= CHECK["z"]) & (eeic >= CHECK["identical_wrong"]) & (hh >= CHECK["harpp_hogan"]))[0]
            for c in cand:
                i, j = int(iu[c]), int(ju[c])
                a, b = group[i], group[j]
                same_wrong = [qs[k] for k in range(len(qs)) if wrong[i, k] and codes[i, k] == codes[j, k]]
                d = int(st["differences"][i, j])
                level = "high" if z[c] >= HIGH["z"] and eeic[c] >= HIGH["identical_wrong"] and hh[c] >= HIGH["harpp_hogan"] else "check"
                pairs.append({
                    "version": version, "level": level,
                    "a": self._sim_person(a), "b": self._sim_person(b),
                    "identical_wrong": int(eeic[c]), "both_wrong": int(st["both_wrong"][i, j]),
                    "differences": d, "expected": round(float(st["expected"][i, j]), 2), "z": round(float(z[c]), 2),
                    "harpp_hogan": round(float(hh[c]), 2),
                    "questions": same_wrong,
                    "answers_a": "".join(ans[a["paper_id"]].get(q, "") or "·" for q in qs),
                    "answers_b": "".join(ans[b["paper_id"]].get(q, "") or "·" for q in qs),
                    "key": "".join(keys[q]["correct"][:1] for q in qs), "qs": qs,
                })
        pairs.sort(key=lambda p: (p["level"] != "high", -p["z"]))
        return {"exam_id": exam["id"], "papers": len(rows), "pairs_compared": compared,
                "flagged": len(pairs), "high": sum(p["level"] == "high" for p in pairs), "pairs": pairs[: int(limit)],
                "thresholds": {"high": HIGH, "check": CHECK}}

    @staticmethod
    def _sim_person(r: dict) -> dict:
        return {"paper_id": r["paper_id"], "name": r.get("full_name"), "number": r.get("student_number") or r.get("student_number_read"),
                "score": r["score"], "percentage": r["percentage"], "serial": r.get("sheet_serial"),
                "department": r.get("department"), "section": r.get("section")}


