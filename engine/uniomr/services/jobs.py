"""Background grading: a whole batch (hundreds or thousands of sheets) is
recognised in the engine while the UI stays free. The UI polls the status
(progress, counts, latest sheets) from anywhere in the app."""

from __future__ import annotations

import threading
import time
from dataclasses import asdict
from typing import Any

from .base import ServiceError


def _bytes_total(files: list[dict]) -> int:
    """Size of what an import has to read (for the progress percentage)."""
    import os

    n = 0
    for f in files:
        try:
            n += os.path.getsize(f["path"]) if f.get("path") else len(f.get("data_base64") or "") * 3 // 4
        except OSError:
            pass
    return n


class JobsMixin:
    db: Any
    _job: dict | None = None
    _job_lock = threading.Lock()

    def scan_job_start(self, exam_id: int, paper_ids: list[int] | None = None) -> dict:
        """Grade the given papers (default: every pending paper of the exam)."""
        with self._job_lock:
            if self._job and self._job["running"]:
                raise ServiceError("busy", "A grading run is already in progress")
            exam = self._exam_row(exam_id)  # type: ignore[attr-defined]
            if paper_ids is None:
                paper_ids = [r["id"] for r in self.db.all("SELECT id FROM scanned_papers WHERE exam_id = ? AND status = 'pending' ORDER BY id", (exam["id"],))]
            ids = [int(i) for i in paper_ids]
            self._job = {"id": int(time.time() * 1000), "exam_id": exam["id"], "exam_name": exam["name"], "phase": "grade", "total": len(ids), "done": 0,
                         "ok": 0, "review": 0, "failed": 0, "started": time.time(), "finished": None, "running": True, "cancel": False,
                         "recent": [], "error": None}
            job = self._job
        threading.Thread(target=self._job_run, args=(job, ids), name="grading", daemon=True).start()
        return self.scan_job_status()

    def scan_job_import(self, exam_id: int, files: list[dict], group: str | None = None) -> dict:
        """Import scans (large PDFs included) and grade them, all in the
        background: the UI stays free and shows the progress of both steps."""
        with self._job_lock:
            if self._job and self._job["running"]:
                raise ServiceError("busy", "A grading run is already in progress")
            exam = self._exam_row(exam_id)  # type: ignore[attr-defined]
            self._job = {"id": int(time.time() * 1000), "exam_id": exam["id"], "exam_name": exam["name"], "phase": "import",
                         "files": len(files), "files_done": 0, "total": 0, "done": 0, "ok": 0, "review": 0, "failed": 0,
                         "started": time.time(), "finished": None, "running": True, "cancel": False, "recent": [], "error": None,
                         "imported": None, "bytes_done": 0, "bytes_total": _bytes_total(files)}
            job = self._job

        def run() -> None:
            try:
                def prog(i: int, n: int, nbytes: int = 0) -> None:
                    job["files_done"] = i
                    job["bytes_done"] += nbytes
                r = self.scan_import(exam["id"], files, group, progress=prog)  # type: ignore[attr-defined]
                job["files_done"] = len(files)
                job["imported"] = {"added": len(r["added"]), "duplicates": len(r["duplicates"]), "errors": r["errors"][:20]}
                job["phase"] = "grade"
                job["started"] = time.time()
                if r["added"] and not job["cancel"]:
                    self._job_run(job, r["added"])
                    return
            except Exception as exc:  # noqa: BLE001
                job["error"] = str(exc)
                self.db.log("error", "scan", f"Import stopped: {exc}", {})
            job["finished"] = time.time()
            job["running"] = False

        threading.Thread(target=run, name="import", daemon=True).start()
        return self.scan_job_status()

    def scan_job_cancel(self) -> dict:
        if self._job and self._job["running"]:
            self._job["cancel"] = True
        return self.scan_job_status()

    def scan_job_status(self) -> dict:
        j = self._job
        if not j:
            return {"running": False, "total": 0}
        out = {k: v for k, v in j.items() if k != "cancel"}
        out["elapsed"] = round((j["finished"] or time.time()) - j["started"], 2)
        return out

    def _job_run(self, job: dict, ids: list[int]) -> None:
        from .parallel import iter_parallel
        from .scanning import recognize

        try:
            params = asdict(self._params())  # type: ignore[attr-defined]
            layouts: dict = {}
            jobs = []
            for pid in ids:
                paper = self.db.one("SELECT * FROM scanned_papers WHERE id = ?", (pid,))
                if not paper:
                    continue
                if paper["exam_id"] not in layouts:
                    exam = self._exam_row(paper["exam_id"])  # type: ignore[attr-defined]
                    layouts[paper["exam_id"]] = (exam, self._exam_layout(exam))  # type: ignore[attr-defined]
                jobs.append((paper, *layouts[paper["exam_id"]]))
            job["total"] = len(jobs)
            args = [(p["source_file"], p["page_index"], layout, params) for p, _, layout in jobs]
            for i, outcome in iter_parallel(recognize, args, stop=lambda: job["cancel"]):
                paper, exam, _ = jobs[i]
                try:
                    row = self._store_outcome(paper, exam, outcome)["paper"]  # type: ignore[attr-defined]
                except Exception as exc:  # noqa: BLE001 - one bad sheet never stops the run
                    self.db.log("error", "scan", f"Saving a result failed: {exc}", {"paper": paper["id"]})
                    row = {"id": paper["id"], "status": "failed"}
                st = row.get("status")
                job["done"] += 1
                job["failed" if st == "failed" else "review" if st == "needs_review" else "ok"] += 1
                job["recent"] = (job["recent"] + [{k: row.get(k) for k in ("id", "status", "percentage", "full_name", "student_number", "student_number_read")}])[-30:]
        except Exception as exc:  # noqa: BLE001
            job["error"] = str(exc)
            self.db.log("error", "scan", f"Grading run stopped: {exc}", {})
        finally:
            job["finished"] = time.time()
            job["running"] = False
