"""Compare the C++ grading output with the Python engine on the same databases.

Usage: build native, run `uniomr_grading_gen <dir>` from native/tests, then
       python native/tools/grading_parity.py <dir>   (run with the engine's venv, cwd = engine/)
"""
import json, shutil, sys
from pathlib import Path

from uniomr.db.database import Database
from uniomr.services.grading import GradingMixin


class G(GradingMixin):
    def __init__(self, db):
        self.db = db


def close(a, b, path=""):
    if isinstance(a, dict) and isinstance(b, dict):
        keys = (set(a) | set(b)) - {"computed_at", "seconds"}
        return [d for k in sorted(keys) for d in (close(a.get(k), b.get(k), f"{path}.{k}") if k in a and k in b else [f"{path}.{k}: missing side"])]
    if isinstance(a, list) and isinstance(b, list):
        if len(a) != len(b):
            return [f"{path}: length {len(a)} vs {len(b)}"]
        return [d for i, (x, y) in enumerate(zip(a, b)) for d in close(x, y, f"{path}[{i}]")]
    if isinstance(a, (int, float)) and isinstance(b, (int, float)) and not isinstance(a, bool) and not isinstance(b, bool):
        return [] if abs(a - b) < 1e-9 else [f"{path}: {a} vs {b}"]
    return [] if a == b else [f"{path}: {a!r} vs {b!r}"]


if __name__ == "__main__":
    bad = 0
    d = Path(sys.argv[1])
    for i in range(3):
        src, py = d / f"g{i}.sqlite3", d / f"g{i}.py.sqlite3"
        for e in ("", "-wal", "-shm"):
            Path(str(py) + e).unlink(missing_ok=True)
        cpp = json.loads((d / f"g{i}.cpp.json").read_text(encoding="utf-8"))
        # Python grades from scratch on a copy: same papers, results wiped.
        db0 = Database(src); db0.backup_to(py); db0.close()
        db = Database(py)
        db.execute("DELETE FROM results")
        g = G(db)
        exam_id = db.scalar("SELECT id FROM exams")
        include = bool(db.scalar("SELECT grade_review FROM exams"))
        g.exams_grade(exam_id, include)
        mine = {"list": g.results_list(exam_id), "summary": g.results_summary(exam_id), "stats": g.results_question_stats(exam_id)}
        if "student" in cpp:
            mine["student"] = g.results_student(cpp["student"]["paper"]["id"])
            mine["student"].pop("exam", None); cpp["student"].pop("exam", None)
        diffs = close(mine, cpp)
        print(f"config {i}: {len(mine['list'])} results,", "IDENTICAL" if not diffs else f"{len(diffs)} differences")
        for x in diffs[:15]:
            print("  ", x)
        bad += bool(diffs)
    sys.exit(1 if bad else 0)
