"""Open the database written by uniomr_scan_e2e with the *Python* engine and compare
scan_grid / results_list / results_summary with what the C++ services produced.
Run from engine/ with its venv:  python ../native/tools/scan_parity.py <out_dir>"""
import json, sys
from pathlib import Path

from uniomr.db.database import Database
from uniomr.services.exams import ExamsMixin
from uniomr.services.grading import GradingMixin
from uniomr.services.scanning import GridMixin, ScanningMixin

sys.path.insert(0, str(Path(__file__).parent))
from grading_parity import close  # noqa: E402  (importing runs nothing: guarded below)


class S(ExamsMixin, GradingMixin, ScanningMixin, GridMixin):
    def __init__(self, db):
        self.db = db
    def resolve_layout(self, layout):
        return layout


d = Path(sys.argv[1])
cpp = json.loads((d / "e2e.cpp.json").read_text(encoding="utf-8"))
db = Database(d / "e2e.sqlite3")
s = S(db)
eid = db.scalar("SELECT id FROM exams")
mine = {"grid": s.scan_grid(eid), "list": s.scan_list(eid), "results": s.results_list(eid), "summary": s.results_summary(eid)}
for r in mine["list"] + cpp["list"]:
    r.pop("source_file", None)
for r in mine["results"] + cpp["results"]:
    r.pop("computed_at", None)
diffs = close(mine, cpp)
print("python reads the C++ database: grid/list/results/summary", "IDENTICAL" if not diffs else f"{len(diffs)} differences")
for x in diffs[:15]:
    print("  ", x)
sys.exit(1 if diffs else 0)
