"""Scanning: import scanned files, recognise papers, match students, detect
duplicates, manual review and threshold calibration."""

from __future__ import annotations

import hashlib
import shutil
import uuid
import json
from pathlib import Path
from typing import Any

from dataclasses import asdict

import cv2
import numpy as np

from ..db.database import utcnow
from ..omr.reader import PX_PER_MM, ReadParams, SheetReadError, align, read_sheet
from .base import ServiceError, b64, unb64
from .groups import group_ids, key_by, stage_group

IMAGE_EXT = {".png", ".jpg", ".jpeg", ".tif", ".tiff", ".bmp", ".pdf"}
PARAMS_KEY = "omr.params"


def _tiff_pages(data: bytes) -> int | None:
    """Pages of a classic TIFF from its directory chain (no decoding);
    None if the header is not understood."""
    import struct

    if len(data) < 8 or data[:2] not in (b"II", b"MM"):
        return None
    e = "<" if data[:2] == b"II" else ">"
    if struct.unpack(e + "H", data[2:4])[0] != 42:
        return None  # BigTIFF etc.
    off, n, seen = struct.unpack(e + "I", data[4:8])[0], 0, set()
    while off and off not in seen and n < 10000:
        if off + 2 > len(data):
            return None
        seen.add(off)
        entries = struct.unpack(e + "H", data[off : off + 2])[0]
        nxt = off + 2 + 12 * entries
        if nxt + 4 > len(data):
            return None
        n += 1
        off = struct.unpack(e + "I", data[nxt : nxt + 4])[0]
    return n or None


def _page_count(data: bytes, ext: str) -> int:
    """Number of pages, read from the file header where possible (decoding a
    whole scan only to count its pages made importing as slow as reading)."""
    if data[:5] == b"%PDF-":
        from ..pdf.raster import page_count

        return page_count(data)
    if data[:8] == b"\x89PNG\r\n\x1a\n" or data[:3] == b"\xff\xd8\xff" or (data[:2] == b"BM" and len(data) > 54):
        return 1  # single-image formats; a damaged file fails at recognition with a clear message
    if ext in (".tif", ".tiff") or data[:2] in (b"II", b"MM"):
        n = _tiff_pages(data)
        if n:
            return n
        ok, pages = cv2.imdecodemulti(np.frombuffer(data, np.uint8), cv2.IMREAD_GRAYSCALE)
        if ok and pages:
            return len(pages)
    img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_GRAYSCALE)
    if img is None:
        raise ServiceError("bad_image", "File is not a readable image or PDF")
    return 1


def _file_sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def _page_count_file(path: Path, ext: str) -> int:
    """Pages of a stored scan without loading it all (PDF via PDFium on the file)."""
    with open(path, "rb") as fh:
        head = fh.read(16)
    if head[:5] == b"%PDF-":
        from ..pdf.raster import _LOCK

        import pypdfium2 as pdfium

        with _LOCK:
            doc = pdfium.PdfDocument(open(path, "rb"), autoclose=True)  # noqa: SIM115 - Unicode-safe on Windows
            try:
                return len(doc)
            finally:
                doc.close()
    if head[:8] == b"\x89PNG\r\n\x1a\n" or head[:3] == b"\xff\xd8\xff" or head[:2] == b"BM":
        return 1
    return _page_count(path.read_bytes(), ext)


def recognize(source_file: str, page_index: int, layout: dict, params: dict) -> dict:
    """Pure recognition step (no database): safe to run in a worker process."""
    try:
        return {"ok": True, "result": read_sheet(Path(source_file), layout, ReadParams.from_dict(params), page_index=page_index)}
    except SheetReadError as exc:
        return {"ok": False, "code": exc.code, "message": str(exc), "diagnostics": exc.diagnostics}
    except Exception as exc:  # noqa: BLE001 - recorded, never crashes the batch
        return {"ok": False, "code": "internal", "message": f"{type(exc).__name__}: {exc}", "diagnostics": {}}


class ScanningMixin:
    db: Any
    dirs: Any

    # ---------------------------------------------------------------- params
    def omr_params_get(self) -> dict:
        row = self.db.one("SELECT value FROM settings WHERE key = ?", (PARAMS_KEY,))
        p = ReadParams.from_dict(json.loads(row["value"]) if row else None)
        from dataclasses import asdict

        return {"params": asdict(p), "defaults": asdict(ReadParams())}

    def omr_params_set(self, params: dict) -> dict:
        p = ReadParams.from_dict(params)
        if not 0 < p.empty_threshold < p.filled_threshold < 1:
            raise ServiceError("validation", "Thresholds must satisfy 0 < empty < filled < 1")
        if not 40 <= p.pixel_dark_level <= 230:
            raise ServiceError("validation", "Dark level must be between 40 and 230")
        if p.unclear_policy not in ("ask", "wrong"):
            raise ServiceError("validation", "Unclear-mark policy must be 'ask' or 'wrong'")
        from dataclasses import asdict

        self.db.execute("INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                        (PARAMS_KEY, json.dumps(asdict(p))))
        return self.omr_params_get()

    def _params(self) -> ReadParams:
        return ReadParams.from_dict(self.omr_params_get()["params"])

    def _exam_params(self, exam: dict) -> ReadParams:
        """The global settings, with thresholds this exam learned from review."""
        p = self._params()
        learned = json.loads(exam.get("learned_json") or "null") or {}
        if learned.get("active"):
            for k in ("filled_threshold", "empty_threshold"):
                if k in learned:
                    setattr(p, k, float(learned[k]))
        return p

    # ---------------------------------------------------------------- import
    def scan_import(self, exam_id: int, files: list[dict], group: str | None = None, progress=None) -> dict:
        """Import files. Each item is ``{"path": ...}`` (desktop) or
        ``{"name": ..., "data_base64": ...}``. Multi-page PDF/TIFF files
        produce one paper per page. Identical images already imported for the
        exam are skipped and reported as duplicates."""
        exam = self._exam_row(exam_id)  # type: ignore[attr-defined]
        group = group if group in group_ids(exam) else None  # e.g. the shift these scans belong to
        folder = self.dirs.scans / f"exam_{exam['id']}"
        folder.mkdir(parents=True, exist_ok=True)
        added, duplicates, errors = [], [], []
        for fi, f in enumerate(files):
            if progress:
                progress(fi, len(files), 0)
            try:
                if f.get("path"):
                    # Large scanner PDFs: hash and copy in chunks (never the whole
                    # file in memory), count pages from the file itself.
                    src = Path(f["path"]).expanduser()
                    name, ext = src.name, src.suffix.lower()
                    if ext not in IMAGE_EXT:
                        raise ServiceError("bad_type", "Supported: PDF, PNG, JPG, TIFF, BMP")
                    # One pass: hash while copying, reporting the bytes done.
                    tmp = folder / f".incoming-{uuid.uuid4().hex}{ext}"
                    h = hashlib.sha256()
                    with open(src, "rb") as fin, open(tmp, "wb") as fout:
                        for chunk in iter(lambda: fin.read(4 << 20), b""):
                            h.update(chunk)
                            fout.write(chunk)
                            if progress:
                                progress(fi, len(files), len(chunk))
                    sha = h.hexdigest()
                    stored = folder / f"{sha[:16]}{ext}"
                    if stored.exists():
                        tmp.unlink(missing_ok=True)
                    else:
                        tmp.replace(stored)
                    pages = _page_count_file(stored, ext)
                else:
                    name, data = str(f.get("name") or "scan"), unb64(f.get("data_base64", ""))
                    ext = Path(name).suffix.lower()
                    if ext not in IMAGE_EXT:
                        raise ServiceError("bad_type", "Supported: PDF, PNG, JPG, TIFF, BMP")
                    pages = _page_count(data, ext)
                    sha = hashlib.sha256(data).hexdigest()
                    stored = folder / f"{sha[:16]}{ext}"
                    if not stored.exists():
                        stored.write_bytes(data)
                for page in range(pages):
                    page_sha = sha if pages == 1 else hashlib.sha256(f"{sha}:{page}".encode()).hexdigest()
                    dup = self.db.one("SELECT id FROM scanned_papers WHERE exam_id = ? AND image_sha256 = ?", (exam["id"], page_sha))
                    if dup:
                        duplicates.append({"file": name, "page": page + 1, "paper_id": dup["id"]})
                        continue
                    pid = self.db.execute(
                        "INSERT INTO scanned_papers(exam_id, source_file, original_name, page_index, image_sha256, status, created_at, exam_version) "
                        "VALUES (?,?,?,?,?,?,?,?)",
                        (exam["id"], str(stored), name[:200], page, page_sha, "pending", utcnow(), group),
                    ).lastrowid
                    added.append(pid)
            except ServiceError as exc:
                errors.append({"file": f.get("path") or f.get("name"), "error": str(exc)})
            except OSError as exc:
                errors.append({"file": f.get("path") or f.get("name"), "error": f"Cannot read file: {exc}"})
        self.db.log("info", "scan", "Scans imported", {"exam": exam["id"], "added": len(added), "duplicates": len(duplicates), "errors": len(errors)})
        return {"added": added, "duplicates": duplicates, "errors": errors}

    # ---------------------------------------------------------------- process
    def _paper_job(self, paper_id: int) -> tuple[dict, dict, dict]:
        paper = self.db.one("SELECT * FROM scanned_papers WHERE id = ?", (int(paper_id),))
        if not paper:
            raise ServiceError("not_found", "Paper not found")
        exam = self._exam_row(paper["exam_id"])  # type: ignore[attr-defined]
        layout = self._exam_layout(exam)  # type: ignore[attr-defined]
        return paper, exam, layout

    def scan_process(self, paper_id: int) -> dict:
        """Recognise one paper (idempotent; used for first run and retries)."""
        paper, exam, layout = self._paper_job(paper_id)
        outcome = recognize(paper["source_file"], paper["page_index"], layout, asdict(self._exam_params(exam)))
        return self._store_outcome(paper, exam, outcome)

    def scan_warm_up(self) -> dict:
        from .parallel import warm_up

        return {"workers": warm_up()}

    def scan_process_many(self, paper_ids: list[int]) -> list[dict]:
        """Recognise several papers in parallel (one worker process per CPU
        core); results are saved here, one after another, in order."""
        from .parallel import run_parallel

        jobs, layouts = [], {}
        for pid in paper_ids:
            paper = self.db.one("SELECT * FROM scanned_papers WHERE id = ?", (int(pid),))
            if not paper:
                raise ServiceError("not_found", "Paper not found")
            if paper["exam_id"] not in layouts:  # one layout per exam, not per paper
                exam = self._exam_row(paper["exam_id"])  # type: ignore[attr-defined]
                layouts[paper["exam_id"]] = (exam, self._exam_layout(exam))  # type: ignore[attr-defined]
            jobs.append((paper, *layouts[paper["exam_id"]]))
        params = {eid: asdict(self._exam_params(ex)) for eid, (ex, _) in layouts.items()}
        outcomes = run_parallel(recognize, [(paper["source_file"], paper["page_index"], layout, params[paper["exam_id"]]) for paper, _, layout in jobs])
        return [self._store_outcome(paper, exam, out)["paper"] for (paper, exam, _), out in zip(jobs, outcomes)]

    def _store_outcome(self, paper: dict, exam: dict, outcome: dict) -> dict:
        if not outcome["ok"]:
            if outcome["code"] == "internal":
                self.db.log("error", "scan", f"Recognition crashed: {outcome['message']}", {"paper": paper["id"]})
            self._fail(paper, outcome["code"], outcome["message"], outcome.get("diagnostics") or {})
            return self.scan_paper(paper["id"], include_image=False)
        result = outcome["result"]

        flags = [w["code"] for w in result["warnings"]]
        if "layout_mismatch" in flags:
            self._fail(paper, "layout_mismatch", "This sheet belongs to a different sheet layout / examination", {"qr": result["qr"]})
            return self.scan_paper(paper["id"], include_image=False)
        serial = (result["qr"] or {}).get("serial") or None
        sid_read = result["ids"].get("student_id", {})
        number = sid_read.get("value") if sid_read.get("complete") else None
        student = self._match_student(number, exam["id"]) if number else None
        # Answer-key group: the version bubbled on the sheet, the student's
        # stage, or the shift chosen at import; kept from an earlier manual
        # choice otherwise. Several groups and none known -> review.
        vread = (result.get("version") or {}).get("value") or None
        ids = group_ids(exam)
        kept = paper["exam_version"] if paper["exam_version"] in ids else None
        if key_by(exam) == "stage":
            exam_version = (stage_group(student.get("stage")) if student else None) or kept
            exam_version = exam_version if exam_version in ids else None
        elif key_by(exam) == "shift":
            exam_version = kept
        else:
            exam_version = (vread if vread in ids else None) or kept
        if len(ids) > 1 and not exam_version:
            flags.append("version_missing")
        if any(w.get("code") == "alignment_poor" for w in result.get("warnings") or []):
            # The page did not line up well with the sheet: every answer may be
            # off by a bubble, so a person has to look at this sheet itself.
            flags.append("check_alignment")
        if sid_read:  # the layout has a student-ID grid
            if not number:
                flags.append("student_id_unreadable")
            elif student is None:
                flags.append("student_unknown")
            elif student.get("_not_enrolled"):
                flags.append("student_not_enrolled")
        # "Count unclear marks as wrong": decide them as no answer now, so they
        # neither score nor send the paper to review (still editable later).
        auto_wrong = (result.get("params") or {}).get("unclear_policy") == "wrong"
        with self.db.transaction() as c:
            c.execute("DELETE FROM recognized_answers WHERE paper_id = ?", (paper["id"],))
            for a in result["answers"]:
                c.execute(
                    "INSERT INTO recognized_answers(paper_id, question_no, detected, fill_ratios_json, confidence, flag, final_answer, corrected) VALUES (?,?,?,?,?,?,?,0)",
                    (paper["id"], a["question"], a["detected"], json.dumps(a["ratios"]), a["confidence"], a["flag"],
                     "" if auto_wrong and a["needs_review"] else None),
                )
            c.execute(
                """UPDATE scanned_papers SET status = 'pending', layout_ref = ?, sheet_serial = ?, student_number_read = ?,
                       student_id = ?, alignment_error_mm = ?, error_message = NULL, diagnostics_json = ?, processed_at = ?, reviewed_at = NULL,
                       exam_version = ?, version_read = ?
                   WHERE id = ?""",
                (exam["layout_ref"], serial, sid_read.get("value"), student["id"] if student else None, result["alignment_error_mm"],
                 json.dumps({k: result[k] for k in ("rotation", "alignment_error_mm", "block_offsets_mm", "skew_residual_mm", "markers", "qr", "warnings")}
                            | {"ids": {k: {kk: v[kk] for kk in ("value", "complete", "flags", "confidence")} for k, v in result["ids"].items()},
                               "version": result.get("version"), "calibration": result.get("calibration"),
                               "erasures": sum(1 for a in result["answers"] if a.get("note") == "erasure_ignored"),
                               "id_suggestion": None if student else self._suggest_student(sid_read.get("value") or "", exam["id"], paper["id"])}),
                 utcnow(), exam_version, (result.get("version") or {}).get("value") or None, paper["id"]),
            )
        flags += self._duplicate_flags(paper["id"], exam["id"], serial, student["id"] if student else None)
        sig = result.get("signature") or []
        self.db.execute("UPDATE scanned_papers SET signature_json = ? WHERE id = ?", (json.dumps(sig), paper["id"]))
        twin = self._rescan_of(paper["id"], exam["id"], sig)
        if twin:
            flags.append("duplicate_scan")
            d = json.loads(self.db.scalar("SELECT diagnostics_json FROM scanned_papers WHERE id = ?", (paper["id"],)) or "{}")
            self.db.execute("UPDATE scanned_papers SET diagnostics_json = ? WHERE id = ?", (json.dumps({**d, "duplicate_of": twin}), paper["id"]))
        needs_review = (not auto_wrong and any(a["needs_review"] for a in result["answers"])) or bool(flags)
        self.db.execute("UPDATE scanned_papers SET status = ?, flags_json = ? WHERE id = ?",
                        ("needs_review" if needs_review else "processed", json.dumps(sorted(set(flags))), paper["id"]))
        self.grade_paper(paper["id"])  # type: ignore[attr-defined]
        return self.scan_paper(paper["id"], include_image=False)

    def _fail(self, paper: dict, code: str, message: str, diagnostics: dict) -> None:
        self.db.execute("DELETE FROM recognized_answers WHERE paper_id = ?", (paper["id"],))
        self.db.execute("DELETE FROM results WHERE paper_id = ?", (paper["id"],))
        self.db.execute(
            "UPDATE scanned_papers SET status = 'failed', error_message = ?, diagnostics_json = ?, flags_json = ?, processed_at = ? WHERE id = ?",
            (message, json.dumps(diagnostics, default=str), json.dumps([code]), utcnow(), paper["id"]),
        )
        self.db.log("warning", "scan", message, {"paper": paper["id"], "code": code})

    def _match_student(self, number: str, exam_id: int) -> dict | None:
        cands = {number, number.lstrip("0") or "0"}
        # This exam's own (temporary) list first, then everyone.
        rows = self.db.all(f"""SELECT s.* FROM students s JOIN exam_students e ON e.student_id = s.id AND e.exam_id = ?
                               WHERE s.student_number IN ({','.join('?' * len(cands))})""", (exam_id, *cands))
        if not rows:
            rows = self.db.all(f"SELECT * FROM students WHERE student_number IN ({','.join('?' * len(cands))})", tuple(cands))
        if not rows:
            # Students registered with leading zeros stripped vs bubbled with padding.
            rows = [r for r in self.db.all("SELECT * FROM students WHERE ltrim(student_number, '0') = ?", (number.lstrip("0"),))]
        if not rows:
            return None
        s = dict(rows[0])
        enrolled_any = self.db.scalar("SELECT 1 FROM exam_students WHERE exam_id = ? LIMIT 1", (exam_id,))
        if enrolled_any and not self.db.scalar("SELECT 1 FROM exam_students WHERE exam_id = ? AND student_id = ?", (exam_id, s["id"])):
            s["_not_enrolled"] = True
        return s

    def _suggest_student(self, raw: str, exam_id: int, paper_id: int) -> dict | None:
        """A student number that matches nobody: is it one digit away from a
        student of this exam (or has unreadable digits that only one student
        fits)? Then suggest that student; the reviewer confirms with a click."""
        raw = (raw or "").strip()
        if len(raw) < 4 or raw.count("?") > 2:
            return None
        enrolled = self.db.all("""SELECT s.id, s.full_name, s.student_number FROM students s
                                  JOIN exam_students e ON e.student_id = s.id WHERE e.exam_id = ?""", (exam_id,))
        pool = enrolled or self.db.all("SELECT id, full_name, student_number FROM students LIMIT 20000")
        taken = {r["student_id"] for r in self.db.all(
            "SELECT student_id FROM scanned_papers WHERE exam_id = ? AND student_id IS NOT NULL AND id != ?", (exam_id, paper_id))}
        best: list[tuple[int, dict]] = []
        for st in pool:
            num = str(st["student_number"] or "")
            for a, b in ((raw, num), (raw.lstrip("0"), num.lstrip("0"))):
                if len(a) != len(b) or not a:
                    continue
                miss = sum(1 for x, y in zip(a, b) if x != "?" and x != y)
                unknown = a.count("?")
                if (miss == 0 and unknown) or (miss == 1 and unknown == 0):
                    best.append((miss, st))
                    break
        if not best:
            return None
        free = [b for b in best if b[1]["id"] not in taken] or best
        if len(free) != 1:
            return None
        miss, st = free[0]
        return {"student_id": st["id"], "full_name": st["full_name"], "student_number": st["student_number"],
                "reason": "one_digit" if miss else "unreadable_digits"}

    def _rescan_of(self, paper_id: int, exam_id: int, sig: list[float]) -> int | None:
        """The same sheet scanned again (a second pass, a re-fed page): every
        bubble as dark as on an earlier paper of this exam. Different
        students, even with the same answers, never match this closely."""
        if len(sig) < 10:
            return None
        a = np.asarray(sig, np.float32)
        for r in self.db.all("""SELECT id, signature_json FROM scanned_papers WHERE exam_id = ? AND id < ? AND signature_json IS NOT NULL
                                AND status != 'failed'""", (exam_id, paper_id)):
            b = np.asarray(json.loads(r["signature_json"]), np.float32)
            if b.shape == a.shape and float(np.abs(a - b).mean()) < 0.025 and float(np.abs(a - b).max()) < 0.35:
                return r["id"]
        return None

    def scan_accept_suggestions(self, exam_id: int, paper_ids: list[int] | None = None) -> dict:
        """Accept the suggested student for papers whose number matched nobody."""
        done = 0
        for p in self.db.all("SELECT id, diagnostics_json FROM scanned_papers WHERE exam_id = ? AND student_id IS NULL", (int(exam_id),)):
            if paper_ids is not None and p["id"] not in {int(i) for i in paper_ids}:
                continue
            sug = (json.loads(p["diagnostics_json"] or "{}") or {}).get("id_suggestion")
            if not sug:
                continue
            self.scan_review(p["id"], student_number=sug["student_number"], approve=False)
            done += 1
        return {"accepted": done}

    def _duplicate_flags(self, paper_id: int, exam_id: int, serial: int | None, student_id: int | None) -> list[str]:
        flags = []
        if serial:
            if self.db.scalar("SELECT 1 FROM scanned_papers WHERE exam_id = ? AND sheet_serial = ? AND id != ? AND status != 'failed'",
                              (exam_id, serial, paper_id)):
                flags.append("duplicate_sheet")
        if student_id:
            if self.db.scalar("SELECT 1 FROM scanned_papers WHERE exam_id = ? AND student_id = ? AND id != ? AND status != 'failed'",
                              (exam_id, student_id, paper_id)):
                flags.append("duplicate_student")
        return flags

    # ---------------------------------------------------------------- queries
    def scan_list(self, exam_id: int, status: str = "") -> list[dict]:
        sql = """SELECT p.id, p.source_file, p.original_name, p.page_index, p.status, p.sheet_serial, p.student_number_read, p.student_id,
                        p.exam_version, p.version_read,
                        p.alignment_error_mm, p.error_message, p.flags_json, p.processed_at, p.created_at,
                        s.full_name, s.student_number, r.score, r.percentage, r.grade,
                        CASE WHEN p.student_id IS NULL THEN json_extract(p.diagnostics_json, '$.id_suggestion.full_name') END AS suggestion_name,
                        CASE WHEN p.student_id IS NULL THEN json_extract(p.diagnostics_json, '$.id_suggestion.student_number') END AS suggestion_number,
                        json_extract(p.diagnostics_json, '$.duplicate_of') AS duplicate_of,
                        (SELECT COUNT(*) FROM recognized_answers a WHERE a.paper_id = p.id AND a.final_answer IS NULL
                           AND a.flag = 'ambiguous') AS unresolved
                 FROM scanned_papers p LEFT JOIN students s ON s.id = p.student_id LEFT JOIN results r ON r.paper_id = p.id
                 WHERE p.exam_id = ?"""
        args: list[Any] = [int(exam_id)]
        if status:
            sql += " AND p.status = ?"
            args.append(status)
        rows = self.db.all(sql + " ORDER BY p.id", tuple(args))
        for r in rows:
            r["flags"] = json.loads(r.pop("flags_json") or "[]")
            r["file_name"] = r.pop("original_name") or Path(r["source_file"]).name
        return rows

    def scan_paper(self, paper_id: int, include_image: bool = True) -> dict:
        paper = self.db.one("""SELECT p.*, s.full_name, s.student_number FROM scanned_papers p
                               LEFT JOIN students s ON s.id = p.student_id WHERE p.id = ?""", (int(paper_id),))
        if not paper:
            raise ServiceError("not_found", "Paper not found")
        paper["flags"] = json.loads(paper.pop("flags_json") or "[]")
        paper["diagnostics"] = json.loads(paper.pop("diagnostics_json") or "null")
        answers = self.db.all("SELECT * FROM recognized_answers WHERE paper_id = ? ORDER BY question_no", (paper["id"],))
        exam = self._exam_row(paper["exam_id"])  # type: ignore[attr-defined]
        paper["version_letters"] = group_ids(exam)
        paper["key_by"] = key_by(exam)
        keys = self._key_map(paper["exam_id"], self._paper_version(paper, exam) or "A")  # type: ignore[attr-defined]
        for a in answers:
            a["ratios"] = json.loads(a.pop("fill_ratios_json"))
            a["key"] = keys.get(a["question_no"], ("", None))[0]
        out = {"paper": paper, "answers": answers,
               "result": self.db.one("SELECT * FROM results WHERE paper_id = ?", (paper["id"],))}
        if include_image:
            out.update(self._paper_image(paper))
        return out

    def _paper_image(self, paper: dict, ppm_out: float = 4.0) -> dict:
        from ..omr.reader import load_gray

        exam = self._exam_row(paper["exam_id"])  # type: ignore[attr-defined]
        layout = self._exam_layout(exam)  # type: ignore[attr-defined]
        try:
            gray = load_gray(Path(paper["source_file"]), paper["page_index"])
        except Exception as exc:  # noqa: BLE001
            return {"image": None, "image_error": str(exc)}
        try:
            warped = align(gray, layout).warped
            aligned = True
        except SheetReadError:
            warped, aligned = gray, False
        scale = ppm_out / PX_PER_MM if aligned else min(1.0, 1400 / max(gray.shape))
        small = cv2.resize(warped, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
        ok, buf = cv2.imencode(".jpg", small, [cv2.IMWRITE_JPEG_QUALITY, 85])
        bubbles = {q["question"]: [[o["cx"], o["cy"], o["r"]] for o in q["options"]] for q in layout["answers"]}
        ids = [{"kind": f["kind"], "columns": [[[o["cx"], o["cy"], o["r"]] for o in col["options"]] for col in f["columns"]]}
               for f in layout["id_fields"]]
        return {"image": b64(buf.tobytes()), "aligned": aligned, "page_mm": [layout["page"]["width"], layout["page"]["height"]],
                "bubbles": bubbles, "id_bubbles": ids}

    # ---------------------------------------------------------------- review
    def scan_review(self, paper_id: int, answers: dict[str, str] | None = None, student_number: str | None = None,
                    approve: bool = True, version: str | None = None) -> dict:
        """Save operator corrections. ``answers``: {question: canonical letters}.
        Approving marks every unresolved row as reviewed with its candidate
        answer only when the operator supplied one; otherwise approval fails."""
        paper = self.db.one("SELECT * FROM scanned_papers WHERE id = ?", (int(paper_id),))
        if not paper:
            raise ServiceError("not_found", "Paper not found")
        if paper["status"] in ("failed", "pending"):
            raise ServiceError("invalid_state", "Process the paper successfully before reviewing it")
        exam = self._exam_row(paper["exam_id"])  # type: ignore[attr-defined]
        layout = self._exam_layout(exam)  # type: ignore[attr-defined]
        n_opts = {q["question"]: len(q["options"]) for q in layout["answers"]}
        review_conf = self._params().review_confidence
        learned_from = 0
        with self.db.transaction() as c:
            for qs, val in (answers or {}).items():
                q = int(qs)
                letters = "".join(sorted(set(str(val or "").upper())))
                if q not in n_opts or any(ch not in "ABCDE"[: n_opts[q]] for ch in letters):
                    raise ServiceError("validation", f"Invalid answer for question {q}")
                row = c.execute("SELECT detected, flag, confidence, fill_ratios_json FROM recognized_answers WHERE paper_id = ? AND question_no = ?",
                                (paper["id"], q)).fetchone()
                if row is not None and (row["flag"] == "ambiguous" or (row["flag"] == "ok" and row["confidence"] < review_conf)):
                    # A person decided an unclear row: remember the bubbles' darkness and the choice.
                    c.execute("INSERT OR REPLACE INTO omr_feedback(exam_id, paper_id, question_no, ratios_json, chosen, created_at) VALUES (?,?,?,?,?,?)",
                              (exam["id"], paper["id"], q, row["fill_ratios_json"], letters, utcnow()))
                    learned_from += 1
                corrected = 1 if row is None or row["flag"] == "ambiguous" or row["detected"] != letters else 0
                c.execute("UPDATE recognized_answers SET final_answer = ?, corrected = ? WHERE paper_id = ? AND question_no = ?",
                          (letters, corrected, paper["id"], q))
            if student_number is not None:
                number = str(student_number).strip()
                st = self._match_student(number, exam["id"]) if number else None
                if number and not st:
                    raise ServiceError("validation", f"No registered student has number {number}")
                c.execute("UPDATE scanned_papers SET student_id = ?, student_number_read = COALESCE(student_number_read, ?) WHERE id = ?",
                          (st["id"] if st else None, number, paper["id"]))
            if version is not None:
                v = str(version).upper()[:1]
                if v and v not in group_ids(exam):
                    raise ServiceError("validation", f"This examination has no version {v}")
                c.execute("UPDATE scanned_papers SET exam_version = ? WHERE id = ?", (v or None, paper["id"]))
            elif student_number is not None and key_by(exam) == "stage":
                st2 = c.execute("SELECT s.stage FROM scanned_papers p JOIN students s ON s.id = p.student_id WHERE p.id = ?",
                                (paper["id"],)).fetchone()
                g = stage_group(st2[0]) if st2 else None
                if g in group_ids(exam):
                    c.execute("UPDATE scanned_papers SET exam_version = ? WHERE id = ?", (g, paper["id"]))
            if approve:
                if len(group_ids(exam)) > 1 and not c.execute("SELECT exam_version FROM scanned_papers WHERE id = ?",
                                                                   (paper["id"],)).fetchone()[0]:
                    raise ServiceError("no_version", "Choose which version (form) of the exam this paper is")
                unresolved = c.execute("SELECT COUNT(*) FROM recognized_answers WHERE paper_id = ? AND flag = 'ambiguous' AND final_answer IS NULL",
                                       (paper["id"],)).fetchone()[0]
                if unresolved:
                    raise ServiceError("unresolved", f"{unresolved} ambiguous answers still need a decision")
                c.execute("UPDATE recognized_answers SET final_answer = COALESCE(final_answer, detected) WHERE paper_id = ?", (paper["id"],))
                c.execute("UPDATE scanned_papers SET status = 'approved', reviewed_at = ? WHERE id = ?", (utcnow(), paper["id"]))
        # Re-evaluate duplicate-student flags with the confirmed student.
        p2 = self.db.one("SELECT * FROM scanned_papers WHERE id = ?", (paper["id"],))
        flags = [f for f in json.loads(p2["flags_json"] or "[]") if f not in ("duplicate_student", "student_unknown", "student_id_unreadable",
                                                                            "student_not_enrolled", "version_missing")]
        if len(group_ids(exam)) > 1 and not p2["exam_version"]:
            flags.append("version_missing")
        flags += [f for f in self._duplicate_flags(p2["id"], exam["id"], None, p2["student_id"])]
        if not p2["student_id"]:
            flags.append("student_unknown")
        self.db.execute("UPDATE scanned_papers SET flags_json = ? WHERE id = ?", (json.dumps(sorted(set(flags))), p2["id"]))
        self.grade_paper(paper["id"])  # type: ignore[attr-defined]
        if learned_from:
            self._learn(exam["id"])
        return self.scan_paper(paper["id"], include_image=False)

    # ---------------------------------------------------------------- learning
    LEARN_MIN = 6

    def _learn(self, exam_id: int) -> dict | None:
        """Learn this exam's mark threshold from the reviewer's decisions on
        unclear rows: how dark the bubbles they chose were, against the ones
        they rejected. Used for papers read from now on."""
        rows = self.db.all("SELECT ratios_json, chosen FROM omr_feedback WHERE exam_id = ?", (exam_id,))
        if len(rows) < self.LEARN_MIN:
            return None
        pos, neg = [], []
        for r in rows:
            for i, v in enumerate(json.loads(r["ratios_json"])):
                (pos if "ABCDE"[i] in r["chosen"] else neg).append(float(v))
        if len(pos) < 3 or len(neg) < 3:
            return None
        lo_pos, hi_neg = float(np.percentile(pos, 10)), float(np.percentile(neg, 90))
        base = self._params()
        exam = self.db.one("SELECT learned_json FROM exams WHERE id = ?", (exam_id,))
        old = json.loads(exam["learned_json"] or "null") or {}
        out = {"samples": len(rows), "active": False, "base": {"filled_threshold": base.filled_threshold, "empty_threshold": base.empty_threshold},
               "at": utcnow(), "dismissed": old.get("dismissed", False)}
        if lo_pos > hi_neg + 0.05:
            filled = round(min(0.6, max(0.2, (lo_pos + hi_neg) / 2)), 3)
            empty = round(min(filled - 0.08, max(0.05, min(base.empty_threshold, hi_neg + 0.02))), 3)
            if abs(filled - base.filled_threshold) >= 0.03 or abs(empty - base.empty_threshold) >= 0.03:
                out.update(filled_threshold=filled, empty_threshold=empty, active=not out["dismissed"])
        self.db.execute("UPDATE exams SET learned_json = ? WHERE id = ?", (json.dumps(out), exam_id))
        return out

    def omr_learned(self, exam_id: int) -> dict:
        exam = self._exam_row(exam_id)  # type: ignore[attr-defined]
        d = json.loads(exam.get("learned_json") or "null") or {}
        n = self.db.scalar("SELECT COUNT(*) FROM omr_feedback WHERE exam_id = ?", (exam["id"],))
        base = self._params()
        return {"samples": n, "needed": self.LEARN_MIN, "active": bool(d.get("active")),
                "filled_threshold": d.get("filled_threshold"), "empty_threshold": d.get("empty_threshold"),
                "base": {"filled_threshold": base.filled_threshold, "empty_threshold": base.empty_threshold},
                "dismissed": bool(d.get("dismissed")),
                "to_reread": self.db.scalar("SELECT COUNT(*) FROM scanned_papers WHERE exam_id = ? AND status = 'needs_review'", (exam["id"],))}

    def omr_learned_set(self, exam_id: int, active: bool) -> dict:
        exam = self._exam_row(exam_id)  # type: ignore[attr-defined]
        d = json.loads(exam.get("learned_json") or "null") or {}
        d.update(active=bool(active) and "filled_threshold" in d, dismissed=not active)
        self.db.execute("UPDATE exams SET learned_json = ? WHERE id = ?", (json.dumps(d), exam["id"]))
        return self.omr_learned(exam["id"])

    def _assign_stage_groups(self, exam_id: int) -> None:
        """Stage-keyed exam: each paper's group from its student's stage."""
        exam = self._exam_row(exam_id)  # type: ignore[attr-defined]
        ids = group_ids(exam)
        for r in self.db.all("""SELECT p.id, p.flags_json, s.stage FROM scanned_papers p JOIN students s ON s.id = p.student_id
                                WHERE p.exam_id = ?""", (exam["id"],)):
            g = stage_group(r["stage"])
            if g in ids:
                flags = [f for f in json.loads(r["flags_json"] or "[]") if f != "version_missing"]
                self.db.execute("UPDATE scanned_papers SET exam_version = ?, flags_json = ? WHERE id = ?", (g, json.dumps(flags), r["id"]))

    def scan_delete(self, paper_ids: list[int]) -> dict:
        with self.db.transaction() as c:
            for p in paper_ids:
                c.execute("DELETE FROM scanned_papers WHERE id = ?", (int(p),))
        return {"deleted": len(paper_ids)}

    def scan_debug_overlay(self, paper_id: int) -> dict:
        """Recognition debugging: aligned page with every bubble's fill ratio drawn."""
        paper = self.db.one("SELECT * FROM scanned_papers WHERE id = ?", (int(paper_id),))
        if not paper:
            raise ServiceError("not_found", "Paper not found")
        exam = self._exam_row(paper["exam_id"])  # type: ignore[attr-defined]
        layout = self._exam_layout(exam)  # type: ignore[attr-defined]
        p = self._params()
        try:
            r = read_sheet(Path(paper["source_file"]), layout, p, page_index=paper["page_index"], debug=True)
        except SheetReadError as exc:
            raise ServiceError(exc.code, str(exc), exc.diagnostics) from exc
        img = cv2.cvtColor(r["_warped"], cv2.COLOR_GRAY2BGR)
        by_q = {a["question"]: a for a in r["answers"]}
        for q in layout["answers"]:
            a = by_q[q["question"]]
            for o, ratio in zip(q["options"], a["ratios"]):
                col = (40, 160, 40) if ratio >= p.filled_threshold else (0, 140, 255) if ratio > p.empty_threshold else (170, 170, 170)
                c = (int(o["cx"] * PX_PER_MM), int(o["cy"] * PX_PER_MM))
                cv2.circle(img, c, int(o["r"] * PX_PER_MM), col, 1)
                cv2.putText(img, f"{int(ratio * 100)}", (c[0] - 7, c[1] + int(o["r"] * PX_PER_MM) + 9), cv2.FONT_HERSHEY_PLAIN, 0.7, col, 1)
        ok, buf = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 85])
        return {"image": b64(buf.tobytes()), "markers": r["markers"], "rotation": r["rotation"],
                "alignment_error_mm": r["alignment_error_mm"], "block_offsets_mm": r["block_offsets_mm"], "params": r["params"]}

    # ---------------------------------------------------------------- calibration
    def omr_calibrate(self, exam_id: int) -> dict:
        """Suggest thresholds from reviewed papers (operator-confirmed answers
        are ground truth): fill ratios of marked vs unmarked bubbles."""
        rows = self.db.all("""SELECT a.fill_ratios_json, COALESCE(a.final_answer, a.detected) AS ans
                              FROM recognized_answers a JOIN scanned_papers p ON p.id = a.paper_id
                              WHERE p.exam_id = ? AND p.status IN ('approved', 'processed')""", (int(exam_id),))
        marked, empty = [], []
        for r in rows:
            for i, v in enumerate(json.loads(r["fill_ratios_json"])):
                (marked if "ABCDE"[i] in (r["ans"] or "") else empty).append(v)
        if len(marked) < 20 or len(empty) < 20:
            raise ServiceError("insufficient", "Calibration needs at least 20 marked and 20 empty bubbles from processed or reviewed papers")
        m, e = np.array(marked), np.array(empty)
        lo_marked, hi_empty = float(np.percentile(m, 1)), float(np.percentile(e, 99))
        gap = lo_marked - hi_empty
        current = self._params()
        suggestion = None
        if gap > 0.08:
            suggestion = {"empty_threshold": round(hi_empty + gap * 0.25, 3), "filled_threshold": round(lo_marked - gap * 0.25, 3)}
        return {
            "marked": {"count": len(m), "p1": round(lo_marked, 3), "median": round(float(np.median(m)), 3)},
            "empty": {"count": len(e), "p99": round(hi_empty, 3), "median": round(float(np.median(e)), 3)},
            "separation": round(gap, 3),
            "current": {"empty_threshold": current.empty_threshold, "filled_threshold": current.filled_threshold},
            "suggestion": suggestion,
            "histogram": {
                "bins": [round(x, 2) for x in np.linspace(0, 1, 21)],
                "marked": np.histogram(m, bins=20, range=(0, 1))[0].tolist(),
                "empty": np.histogram(e, bins=20, range=(0, 1))[0].tolist(),
            },
        }


class GridMixin:
    """Remark-style answer grid: one row per paper, one cell per question,
    coloured by exception type, editable by the grader."""

    db: Any
    dirs: Any

    def scan_grid(self, exam_id: int, paper_ids: list[int] | None = None) -> dict:
        exam = self._exam_row(exam_id)  # type: ignore[attr-defined]
        layout = self._exam_layout(exam)  # type: ignore[attr-defined]
        params = self._params()  # type: ignore[attr-defined]
        letters = group_ids(exam)
        vkeys = {v: self._key_map(exam["id"], v) for v in letters}  # type: ignore[attr-defined]
        keys = vkeys["A"]
        questions = [{"q": q["question"], "options": len(q["options"]), "key": keys.get(q["question"], ("", None))[0]}
                     for q in layout["answers"]]
        papers = self.scan_list(exam["id"])  # type: ignore[attr-defined]
        if paper_ids is not None:  # just these rows (after an edit)
            want = {int(i) for i in paper_ids}
            papers = [p for p in papers if p["id"] in want]
        answers: dict[int, dict[int, dict]] = {}
        if paper_ids is not None:
            ids = [p["id"] for p in papers]
            rows = self.db.all(f"SELECT * FROM recognized_answers WHERE paper_id IN ({','.join('?' * len(ids))})", tuple(ids)) if ids else []
        else:
            rows = self.db.all("SELECT a.* FROM recognized_answers a JOIN scanned_papers p ON p.id = a.paper_id WHERE p.exam_id = ?", (exam["id"],))
        for r in rows:
            answers.setdefault(r["paper_id"], {})[r["question_no"]] = r
        rows = []
        for p in papers:
            cells = []
            pa = answers.get(p["id"], {})
            for q in questions:
                r = pa.get(q["q"])
                if r is None:
                    cells.append({"v": None, "k": "none"})
                    continue
                unclear_read = r["flag"] == "ambiguous" or (r["flag"] == "ok" and r["confidence"] < params.review_confidence)
                if r["final_answer"] is not None:
                    v = r["final_answer"]
                    kind = "edited" if r["corrected"] else ("blank" if v == "" else "multiple" if len(v) > 1 else "ok")
                    if kind == "blank" and unclear_read:  # decided automatically ("count unclear as wrong")
                        cells.append({"v": "", "k": "blank", "u": 1, "c": (r["detected"] or "ABCDE"[int(np.argmax(json.loads(r["fill_ratios_json"]) or [0]))])})
                        continue
                elif r["flag"] == "ambiguous":
                    v, kind = None, "unclear"
                else:
                    v = r["detected"]
                    kind = {"blank": "blank", "multiple": "multiple"}.get(r["flag"], "ok")
                    if kind == "ok" and r["confidence"] < params.review_confidence:
                        kind = "unclear"
                cell = {"v": v, "k": kind}
                if r["flag"] == "ambiguous" and r["final_answer"] is None:
                    ratios = json.loads(r["fill_ratios_json"])
                    cell["c"] = "ABCDE"[int(np.argmax(ratios))] if ratios else ""
                cells.append(cell)
            id_problem = next((f for f in p["flags"] if f.startswith("student_") or f == "duplicate_student"), None)
            rows.append({**{k: p[k] for k in ("id", "status", "flags", "file_name", "page_index", "student_number_read", "student_id",
                                              "full_name", "student_number", "score", "percentage", "grade", "error_message", "sheet_serial",
                                              "exam_version")},
                         "id_problem": id_problem, "cells": cells})
        return {"exam_id": exam["id"], "questions": questions, "rows": rows, "versions": letters, "key_by": key_by(exam),
                "keys": {v: {str(q): k[0] for q, k in m.items()} for v, m in vkeys.items()}}

    def scan_rematch(self, exam_id: int) -> dict:
        """Match graded sheets to students again (after the student list of the
        exam was uploaded or changed). Manual choices are kept."""
        exam = self._exam_row(exam_id)  # type: ignore[attr-defined]
        params = self._params()  # type: ignore[attr-defined]
        matched = 0
        for p in self.db.all("SELECT * FROM scanned_papers WHERE exam_id = ? AND status IN ('processed', 'needs_review')", (exam["id"],)):
            number = p["student_number_read"] or ""
            flags = [f for f in json.loads(p["flags_json"] or "[]") if f not in ("student_unknown", "student_not_enrolled")]
            if "student_id_unreadable" in flags or not number or "?" in number:
                continue
            if p["student_id"]:
                cur = self.db.scalar("SELECT student_number FROM students WHERE id = ?", (p["student_id"],))
                if p["reviewed_at"] or (cur and cur.lstrip("0") != number.lstrip("0")):
                    continue  # chosen by hand
            st = self._match_student(number, exam["id"])
            d = json.loads(p["diagnostics_json"] or "{}") or {}
            d["id_suggestion"] = None if st else self._suggest_student(number, exam["id"], p["id"])  # type: ignore[attr-defined]
            self.db.execute("UPDATE scanned_papers SET diagnostics_json = ? WHERE id = ?", (json.dumps(d), p["id"]))
            if st is None:
                flags.append("student_unknown")
            elif st.get("_not_enrolled"):
                flags.append("student_not_enrolled")
            open_ = self.db.scalar("""SELECT COUNT(*) FROM recognized_answers WHERE paper_id = ? AND final_answer IS NULL
                                      AND (flag = 'ambiguous' OR (flag = 'ok' AND confidence < ?))""", (p["id"], params.review_confidence))
            self.db.execute("UPDATE scanned_papers SET student_id = ?, flags_json = ?, status = ? WHERE id = ?",
                            (st["id"] if st else None, json.dumps(sorted(set(flags))), "needs_review" if flags or open_ else "processed", p["id"]))
            if st:
                matched += 1
            self.grade_paper(p["id"])  # type: ignore[attr-defined]
        return {"matched": matched}

    def scan_apply_unclear(self, exam_id: int) -> dict:
        """Apply the current unclear-mark policy to papers already read (not
        approved ones): "wrong" decides open unclear answers as no answer;
        "ask" reopens the ones that were decided automatically."""
        exam = self._exam_row(exam_id)  # type: ignore[attr-defined]
        params = self._params()  # type: ignore[attr-defined]
        unclear = "(flag = 'ambiguous' OR (flag = 'ok' AND confidence < ?))"
        changed = 0
        for p in self.db.all("SELECT * FROM scanned_papers WHERE exam_id = ? AND status IN ('processed', 'needs_review')", (exam["id"],)):
            with self.db.transaction() as c:
                if params.unclear_policy == "wrong":
                    n = c.execute(f"UPDATE recognized_answers SET final_answer = '' WHERE paper_id = ? AND final_answer IS NULL AND {unclear}",
                                  (p["id"], params.review_confidence)).rowcount
                else:
                    n = c.execute(f"UPDATE recognized_answers SET final_answer = NULL WHERE paper_id = ? AND final_answer = '' AND corrected = 0 AND {unclear}",
                                  (p["id"], params.review_confidence)).rowcount
                open_ = c.execute(f"SELECT COUNT(*) FROM recognized_answers WHERE paper_id = ? AND final_answer IS NULL AND {unclear}",
                                  (p["id"], params.review_confidence)).fetchone()[0]
                flags = json.loads(p["flags_json"] or "[]")
                c.execute("UPDATE scanned_papers SET status = ? WHERE id = ?", ("needs_review" if open_ or flags else "processed", p["id"]))
            if n:
                changed += 1
                self.grade_paper(p["id"])  # type: ignore[attr-defined]
        return {"papers_changed": changed, "policy": params.unclear_policy}

    def scan_set_cells(self, paper_id: int, answers: dict[str, str] | None = None, student_number: str | None = None,
                       version: str | None = None) -> dict:
        """Edit cells (and the student / exam version) of one paper without approving it."""
        self.scan_review(paper_id, answers=answers or {}, student_number=student_number, approve=False, version=version)  # type: ignore[attr-defined]
        grid = self.scan_grid(self.db.scalar("SELECT exam_id FROM scanned_papers WHERE id = ?", (int(paper_id),)), [int(paper_id)])
        return grid["rows"][0]

    def scan_approve(self, exam_id: int, paper_ids: list[int] | None = None) -> dict:
        """Approve papers that have no unresolved answers and an identified
        student. Returns which were approved and why others were skipped."""
        exam = self._exam_row(exam_id)  # type: ignore[attr-defined]
        rows = self.db.all("SELECT id, student_id, status, exam_version FROM scanned_papers WHERE exam_id = ? AND status = 'needs_review'", (exam["id"],))
        if paper_ids is not None:
            wanted = {int(i) for i in paper_ids}
            rows = [r for r in rows if r["id"] in wanted]
        approved, skipped = [], []
        for r in rows:
            unresolved = self.db.scalar("SELECT COUNT(*) FROM recognized_answers WHERE paper_id = ? AND flag = 'ambiguous' AND final_answer IS NULL", (r["id"],))
            pflags = json.loads(self.db.scalar("SELECT flags_json FROM scanned_papers WHERE id = ?", (r["id"],)) or "[]")
            if unresolved:
                skipped.append({"id": r["id"], "reason": "unresolved"})
            elif "check_alignment" in pflags:
                skipped.append({"id": r["id"], "reason": "check_alignment"})
            elif not r["student_id"]:
                skipped.append({"id": r["id"], "reason": "no_student"})
            elif len(group_ids(exam)) > 1 and not r["exam_version"]:
                skipped.append({"id": r["id"], "reason": "no_version"})
            else:
                self.scan_review(r["id"], approve=True)  # type: ignore[attr-defined]
                approved.append(r["id"])
        return {"approved": approved, "skipped": skipped}

    def scan_read_key(self, exam_id: int, file: dict) -> dict:
        """Read the model-answer sheet (ورقة الحل النموذجي). Returns the
        detected key without saving it; the UI confirms, then calls
        ``exams.set_key``."""
        import hashlib

        from .base import unb64

        exam = self._exam_row(exam_id)  # type: ignore[attr-defined]
        layout = self._exam_layout(exam)  # type: ignore[attr-defined]
        if file.get("path"):
            src = Path(file["path"]).expanduser()
            name, data = src.name, src.read_bytes()
        else:
            name, data = str(file.get("name") or "key"), unb64(file.get("data_base64", ""))
        ext = Path(name).suffix.lower()
        if ext not in IMAGE_EXT:
            raise ServiceError("bad_type", "Supported: PDF, PNG, JPG, TIFF, BMP")
        folder = self.dirs.scans / f"exam_{exam['id']}"
        folder.mkdir(parents=True, exist_ok=True)
        stored = folder / f"key-{hashlib.sha256(data).hexdigest()[:12]}{ext}"
        stored.write_bytes(data)
        try:
            r = read_sheet(stored, layout, self._params())  # type: ignore[attr-defined]
        except SheetReadError as exc:
            raise ServiceError(exc.code, str(exc), exc.diagnostics) from exc
        n_opts = {q["question"]: len(q["options"]) for q in layout["answers"]}
        out = []
        for a in r["answers"]:
            item = {"question": a["question"], "answer": a["detected"], "flag": a["flag"], "options": n_opts[a["question"]]}
            if a["flag"] == "ambiguous":
                item["answer"] = None
                item["candidate"] = a["candidate"]
            out.append(item)
        self.db.log("info", "scan", "Model answer sheet read", {"exam": exam["id"], "file": name})
        return {"answers": out, "version": (r.get("version") or {}).get("value") or None,
                "unresolved": sum(1 for a in out if a["answer"] is None),
                "blank": sum(1 for a in out if a["answer"] == ""), "multiple": sum(1 for a in out if a["answer"] and len(a["answer"]) > 1),
                "file_name": name}
