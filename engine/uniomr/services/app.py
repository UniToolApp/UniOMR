"""Application services exposed to the desktop UI through JSON-RPC.

Each public method of :class:`Services` that is listed in ``METHODS`` is an
RPC endpoint. Methods take/return JSON-compatible values only. Validation
errors raise :class:`ServiceError`, which the RPC layer turns into a
structured error for the UI.
"""

from __future__ import annotations

import base64
import io
import json
import re
from datetime import datetime
from pathlib import Path
from typing import Any

from .. import __version__
from ..db.database import Database, utcnow
from ..design.arrange import add_block, arrange, default_design, element_state, toggle_element
from ..design.compiler import has_errors
from ..design.imported import compile_any, is_imported, normalize_any
from ..design.model import QUESTION_COUNT_PRESETS
from ..paths import DataDirs
from ..pdf.renderer import SheetRenderError, render_pdf, render_preview_png
from .base import ServiceError, b64, safe_filename
from .exams import ExamsMixin
from .grading import GradingMixin
from .curve import CurveMixin
from .demo import DemoMixin
from .jobs import JobsMixin
from .analysis import AnalysisMixin
from .remark_compare import RemarkCompareMixin
from .similarity import SimilarityMixin
from .updates import UpdatesMixin
from .reports import ReportsMixin
from .scanning import GridMixin, ScanningMixin
from .students import StudentsMixin
from .mobile import MobileMixin

PROFILE_FIELDS = {
    "university_name": 160,
    "university_name_alt": 160,
    "college_name": 160,
    "department_name": 160,
    "faculty_info": 300,
    "exam_header": 200,
    "contact_info": 300,
}
LOGO_MAX_PX = 1600
LOGO_MAX_BYTES = 8 * 1024 * 1024


def _b64(data: bytes) -> str:
    return b64(data)


def _safe_filename(name: str) -> str:
    return safe_filename(name)


class Services(MobileMixin, StudentsMixin, ExamsMixin, GradingMixin, CurveMixin, ScanningMixin, GridMixin, ReportsMixin, UpdatesMixin, SimilarityMixin, AnalysisMixin, RemarkCompareMixin, JobsMixin, DemoMixin):
    def __init__(self, dirs: DataDirs | None = None) -> None:
        self.dirs = (dirs or DataDirs()).ensure()
        self._backup_before_upgrade()
        self.db = Database(self.dirs.db_file)
        if not self.db.one("SELECT id FROM university_profile WHERE id = 1"):
            self.db.execute("INSERT INTO university_profile(id, updated_at) VALUES (1, ?)", (utcnow(),))

    # ================================================================ system
    def system_info(self) -> dict:
        return {
            "engine_version": __version__,
            "schema_version": self.db.schema_version,
            "data_dir": str(self.dirs.root),
            "database": str(self.dirs.db_file),
            "offline": True,
            "workers": __import__("uniomr.services.parallel", fromlist=["worker_count"]).worker_count(),
            "question_count_presets": list(QUESTION_COUNT_PRESETS),
        }

    def dashboard_stats(self) -> dict:
        s = self.db.scalar
        avg = s("SELECT AVG(percentage) FROM results")
        recent_templates = self.db.all(
            "SELECT id, name, updated_at FROM templates WHERE archived = 0 ORDER BY updated_at DESC LIMIT 5"
        )
        recent_exams = self.db.all("SELECT id, name, exam_date, status, created_at FROM exams ORDER BY created_at DESC LIMIT 5")
        prof = self.profile_get(include_logo=False)
        return {
            "templates": s("SELECT COUNT(*) FROM templates WHERE archived = 0"),
            "layouts": s("SELECT COUNT(*) FROM sheet_layouts"),
            "sheets_printed": s("SELECT COALESCE(SUM(copies), 0) FROM print_runs"),
            "exams": s("SELECT COUNT(*) FROM exams"),
            "students": s("SELECT COUNT(*) FROM students"),
            "scanned_papers": s("SELECT COUNT(*) FROM scanned_papers"),
            "average_percentage": round(avg, 2) if avg is not None else None,
            "recent_templates": recent_templates,
            "recent_exams": recent_exams,
            "profile_complete": bool(prof["university_name"]),
            "recent_scans": self.db.all(
                """SELECT p.id, p.exam_id, e.name AS exam_name, p.status, p.original_name, COALESCE(p.processed_at, p.created_at) AS at,
                          s.full_name, s.student_number FROM scanned_papers p JOIN exams e ON e.id = p.exam_id
                          LEFT JOIN students s ON s.id = p.student_id ORDER BY p.id DESC LIMIT 6"""),
            "review_queue": self.db.all(
                """SELECT e.id, e.name, SUM(p.status = 'needs_review') AS review, SUM(p.status = 'failed') AS failed
                   FROM scanned_papers p JOIN exams e ON e.id = p.exam_id GROUP BY e.id
                   HAVING review > 0 OR failed > 0 ORDER BY review DESC LIMIT 6"""),
        }

    def nav_badges(self) -> dict:
        """Small counts for the navigation (cheap, polled by the UI)."""
        row = self.db.one("""SELECT SUM(status = 'needs_review') AS review, SUM(status = 'failed') AS failed,
                                    SUM(status = 'pending') AS pending FROM scanned_papers""") or {}
        return {k: int(row.get(k) or 0) for k in ("review", "failed", "pending")}

    # ================================================================ profile
    def _logo_path(self) -> Path | None:
        row = self.db.one("SELECT logo_file FROM university_profile WHERE id = 1")
        if row and row["logo_file"]:
            p = self.dirs.assets / row["logo_file"]
            if p.exists():
                return p
        return None

    def profile_get(self, include_logo: bool = True) -> dict:
        row = self.db.one("SELECT * FROM university_profile WHERE id = 1") or {}
        out = {k: row.get(k, "") or "" for k in PROFILE_FIELDS}
        out["updated_at"] = row.get("updated_at")
        logo = self._logo_path()
        out["has_logo"] = logo is not None
        if include_logo and logo:
            out["logo_data_url"] = "data:image/png;base64," + _b64(logo.read_bytes())
        return out

    def profile_save(self, profile: dict) -> dict:
        if not isinstance(profile, dict):
            raise ServiceError("invalid", "Profile must be an object")
        values = {}
        errors = {}
        for key, max_len in PROFILE_FIELDS.items():
            v = str(profile.get(key, "") or "").strip()
            if len(v) > max_len:
                errors[key] = f"At most {max_len} characters"
            values[key] = v
        if not values["university_name"]:
            errors["university_name"] = "University name is required"
        if errors:
            raise ServiceError("validation", "Please correct the highlighted fields", errors)
        sets = ", ".join(f"{k} = :{k}" for k in values)
        self.db.execute(f"UPDATE university_profile SET {sets}, updated_at = :ts WHERE id = 1", {**values, "ts": utcnow()})
        return self.profile_get()

    def profile_set_logo(self, data_base64: str, filename: str = "") -> dict:
        """Store a logo. PNG/JPEG are accepted (the UI rasterises SVG to PNG
        before sending, so no SVG parser is needed in the engine)."""
        from PIL import Image, UnidentifiedImageError

        try:
            raw = base64.b64decode(data_base64.split(",", 1)[-1], validate=False)
        except Exception as exc:
            raise ServiceError("invalid", "Logo data is not valid base64") from exc
        if len(raw) > LOGO_MAX_BYTES:
            raise ServiceError("too_large", "Logo file is larger than 8 MB")
        try:
            img = Image.open(io.BytesIO(raw))
            img.load()
        except (UnidentifiedImageError, OSError) as exc:
            raise ServiceError("invalid", "Logo must be a PNG, JPG or SVG image") from exc
        if img.format not in ("PNG", "JPEG"):
            raise ServiceError("invalid", f"Unsupported image format {img.format}; use PNG, JPG or SVG")
        img = img.convert("RGBA")
        img.thumbnail((LOGO_MAX_PX, LOGO_MAX_PX))
        bbox = img.getchannel("A").getbbox()  # trim fully transparent margins
        if bbox:
            img = img.crop(bbox)
        out = io.BytesIO()
        img.save(out, format="PNG", optimize=True)
        name = "logo.png"
        (self.dirs.assets / name).write_bytes(out.getvalue())
        self.db.execute("UPDATE university_profile SET logo_file = ?, updated_at = ? WHERE id = 1", (name, utcnow()))
        self.db.log("info", "profile", "Logo updated", {"source": filename})
        return self.profile_get()

    def profile_clear_logo(self) -> dict:
        p = self._logo_path()
        if p:
            p.unlink(missing_ok=True)
        self.db.execute("UPDATE university_profile SET logo_file = NULL, updated_at = ? WHERE id = 1", (utcnow(),))
        return self.profile_get()

    # ================================================================ templates
    def _template_row(self, template_id: int) -> dict:
        row = self.db.one("SELECT * FROM templates WHERE id = ? AND archived = 0", (int(template_id),))
        if not row:
            raise ServiceError("not_found", "Template not found")
        return row

    def _template_out(self, row: dict, with_design: bool = True) -> dict:
        design = json.loads(row["design_json"])
        layout, issues = compile_any(design)
        out = {
            "id": row["id"],
            "name": row["name"],
            "description": row["description"],
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
            "layout_id": layout["layout_id"],
            "question_count": layout["question_count"],
            "max_options": layout["max_options"],
            "orientation": layout["page"]["orientation"],
            "imported": is_imported(design),
            "error_count": sum(i["level"] == "error" for i in issues),
            "printed": bool(self.db.scalar("SELECT 1 FROM sheet_layouts WHERE layout_id = ?", (layout["layout_id"],))),
        }
        if with_design:
            out["design"] = design
        return out

    def _check_name(self, name: str, exclude_id: int | None = None) -> str:
        name = str(name or "").strip()
        if not name:
            raise ServiceError("validation", "Template name is required", {"name": "Required"})
        if len(name) > 120:
            raise ServiceError("validation", "Template name is too long", {"name": "At most 120 characters"})
        dup = self.db.scalar(
            "SELECT id FROM templates WHERE name = ? AND archived = 0 AND id IS NOT ?", (name, exclude_id)
        )
        if dup:
            raise ServiceError("duplicate", "A template with this name already exists", {"name": "Already used"})
        return name

    def templates_list(self) -> list[dict]:
        rows = self.db.all("SELECT * FROM templates WHERE archived = 0 ORDER BY updated_at DESC")
        return [self._template_out(r, with_design=False) for r in rows]

    def templates_get(self, id: int) -> dict:
        return self._template_out(self._template_row(id))

    def templates_create(self, name: str, description: str = "", design: dict | None = None,
                         question_count: int = 50, options: int = 4, orientation: str = "portrait",
                         language: str = "bilingual") -> dict:
        name = self._check_name(name)
        if design is None:
            design = default_design(int(question_count), int(options), orientation, language, self._student_id_digits())
        design = self._snapped(normalize_any(design))
        now = utcnow()
        cur = self.db.execute(
            "INSERT INTO templates(name, description, design_json, created_at, updated_at) VALUES (?,?,?,?,?)",
            (name, str(description or "")[:500], json.dumps(design, ensure_ascii=False), now, now),
        )
        return self.templates_get(cur.lastrowid)

    def templates_update(self, id: int, name: str | None = None, description: str | None = None, design: dict | None = None) -> dict:
        row = self._template_row(id)
        new_name = self._check_name(name, row["id"]) if name is not None else row["name"]
        new_desc = str(description)[:500] if description is not None else row["description"]
        new_design = json.dumps(self._snapped(normalize_any(design)), ensure_ascii=False) if design is not None else row["design_json"]
        self.db.execute(
            "UPDATE templates SET name = ?, description = ?, design_json = ?, updated_at = ? WHERE id = ?",
            (new_name, new_desc, new_design, utcnow(), row["id"]),
        )
        return self.templates_get(row["id"])

    def templates_duplicate(self, id: int, name: str | None = None) -> dict:
        row = self._template_row(id)
        base = name or f"{row['name']} (copy)"
        candidate, n = base, 2
        while self.db.scalar("SELECT 1 FROM templates WHERE name = ? AND archived = 0", (candidate,)):
            candidate, n = f"{base} {n}", n + 1
        return self.templates_create(candidate, row["description"], json.loads(row["design_json"]))

    def templates_delete(self, id: int) -> dict:
        row = self._template_row(id)
        used = self.db.scalar("SELECT COUNT(*) FROM exams WHERE template_id = ?", (row["id"],))
        # Templates are archived, never hard-deleted: printed sheets keep their
        # immutable layout snapshot in sheet_layouts either way.
        self.db.execute("UPDATE templates SET archived = 1, updated_at = ? WHERE id = ?", (utcnow(), row["id"]))
        return {"archived": True, "used_by_exams": used}

    # ================================================================ imported sheets
    def _sheet_image_path(self, name: str) -> Path:
        return self.dirs.assets / "sheets" / Path(name).name

    def resolve_layout(self, layout: dict) -> dict:
        """Attach the on-disk path of an imported sheet's blank reference image."""
        reg = layout.get("registration")
        if reg and reg.get("mode") == "reference":
            reg["image_path"] = str(self._sheet_image_path(reg["image"]))
        return layout

    def templates_import_sheet(self, name: str, file: dict, description: str = "") -> dict:
        """Create a template from a blank copy of an existing (non-UniOMR)
        answer sheet: PDF (first page) or image. The user then draws regions."""
        import hashlib

        from PIL import Image

        from ..pdf.raster import render_page
        from .base import unb64

        name = self._check_name(name)
        if file.get("path"):
            src = Path(file["path"]).expanduser()
            fname, data = src.name, src.read_bytes()
        else:
            fname, data = str(file.get("name") or "sheet"), unb64(file.get("data_base64", ""))
        try:
            if data[:5] == b"%PDF-":
                img = render_page(data, 0, 200, grayscale=True).convert("L")
            else:
                img = Image.open(io.BytesIO(data))
                img.load()
                img = img.convert("L")
        except Exception as exc:  # noqa: BLE001
            raise ServiceError("invalid", "The file is not a readable image or PDF") from exc
        if max(img.size) > 3600:  # keep ~200-300 dpi for A4
            img.thumbnail((3600, 3600))
        if min(img.size) < 500:
            raise ServiceError("invalid", "The image resolution is too low; scan the blank sheet at 150-300 dpi")
        w, h = img.size
        # Page size in mm: A4 for A4-like aspect, otherwise assume 200 dpi.
        aspect = h / w
        if abs(aspect - 297 / 210) < 0.06:
            pw, ph = 210.0, 297.0
        elif abs(aspect - 210 / 297) < 0.06:
            pw, ph = 297.0, 210.0
        else:
            pw, ph = round(w / 200 * 25.4, 1), round(h / 200 * 25.4, 1)
        out = io.BytesIO()
        img.save(out, "PNG", optimize=True)
        png = out.getvalue()
        sha = hashlib.sha256(png).hexdigest()[:16]
        target = self._sheet_image_path(f"sheet-{sha}.png")
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(png)
        design = {"kind": "imported", "image": target.name, "image_sha": sha, "img_w": w, "img_h": h,
                  "page_w": pw, "page_h": ph, "regions": []}
        self.db.log("info", "templates", "Imported existing sheet", {"file": fname})
        return self.templates_create(name, description, design)

    def _snapped(self, design: dict) -> dict:
        """Imported sheets: match drawn regions to the printed bubbles."""
        if not is_imported(design) or not design.get("image"):
            return design
        from ..omr.snap import snap_design

        p = self._sheet_image_path(design["image"])
        return snap_design(design, str(p))[0] if p.exists() else design

    def designer_snap(self, design: dict, force: bool = False) -> dict:
        """Snap the regions of an imported sheet to its printed bubbles and
        report per-region quality (editor preview)."""
        from ..omr.snap import snap_design

        d = normalize_any(design)
        if not is_imported(d):
            raise ServiceError("invalid", "Not an imported sheet")
        p = self._sheet_image_path(d["image"])
        if not p.exists():
            raise ServiceError("not_found", "The blank sheet image is missing")
        d, report = snap_design(d, str(p), force=bool(force))
        return {"design": d, "regions": report}

    def templates_sheet_image(self, id: int) -> dict:
        row = self._template_row(id)
        d = json.loads(row["design_json"])
        if not is_imported(d):
            raise ServiceError("invalid", "Not an imported sheet")
        p = self._sheet_image_path(d["image"])
        if not p.exists():
            raise ServiceError("not_found", "The blank sheet image is missing")
        return {"png_base64": b64(p.read_bytes()), "img_w": d["img_w"], "img_h": d["img_h"], "page_w": d["page_w"], "page_h": d["page_h"]}

    def _imported_self_test(self, design: dict, seed: int) -> dict:
        import cv2

        from ..omr.reader import SheetReadError, read_sheet
        from ..testing.synth import apply_marks, degrade, random_spec

        layout, issues = compile_any(design)
        if has_errors(issues):
            raise ServiceError("design_errors", "Fix the region errors before running the readability check")
        self.resolve_layout(layout)
        from ..omr.reader import imread_gray

        blank = imread_gray(layout["registration"]["image_path"])
        if blank is None:
            raise ServiceError("not_found", "The blank sheet image is missing")
        dpi = blank.shape[1] / layout["page"]["width"] * 25.4
        scenarios = [("clean_300dpi", {}), ("rotated_noisy_200dpi", dict(rotate_deg=2.0, noise=6, gradient=0.2, jpeg_quality=70)),
                     ("upside_down_150dpi", dict(rotate_deg=180))]
        out = []
        for i, (name, kw) in enumerate(scenarios):
            spec = random_spec(layout, seed=seed + i)
            img = degrade(apply_marks(blank, layout, spec, dpi, seed + i), seed=seed + i, **kw)
            try:
                r = read_sheet(img, layout)
            except SheetReadError as exc:
                out.append({"scenario": name, "ok": False, "error": str(exc)})
                continue
            wrong = sum(1 for a in r["answers"] if not a["needs_review"] and a["detected"] != spec.answers.get(a["question"], ""))
            sid = r["ids"].get("student_id", {}).get("value")
            out.append({"scenario": name, "ok": wrong == 0, "questions": len(r["answers"]), "silent_errors": wrong,
                        "needs_review": sum(1 for a in r["answers"] if a["needs_review"]),
                        "student_id_ok": (sid == spec.ids.get("student_id")) if "student_id" in spec.ids else None, "qr_ok": None})
        return {"layout_id": layout["layout_id"], "scenarios": out, "passed": all(x["ok"] for x in out)}

    # ================================================================ designer
    def designer_default_design(self, question_count: int = 50, options: int = 4, orientation: str = "portrait", language: str = "bilingual") -> dict:
        return default_design(int(question_count), int(options), orientation, language, self._student_id_digits())

    def _student_id_digits(self) -> int | None:
        """Digits of the student-ID grid, from the student list: the length of
        the longest student number (most universities use one fixed length)."""
        lens = [len(r["n"]) for r in self.db.all("SELECT TRIM(student_number) AS n FROM students") if r["n"] and r["n"].isdigit()]
        return min(14, max(lens)) if lens else None

    def students_id_length(self) -> dict:
        lens = [len(r["n"]) for r in self.db.all("SELECT TRIM(student_number) AS n FROM students") if r["n"] and r["n"].isdigit()]
        counts: dict[int, int] = {}
        for n in lens:
            counts[n] = counts.get(n, 0) + 1
        return {"digits": self._student_id_digits(), "students": len(lens),
                "lengths": [{"digits": k, "count": v} for k, v in sorted(counts.items())]}

    def designer_detect_region(self, design: dict, region_id: str) -> dict:
        """Imported sheet: count the printed bubbles inside a drawn region and
        set its number of questions / options / ID digits accordingly."""
        from ..omr.reader import PX_PER_MM, SheetReadError, _reference
        from ..omr.snap import detect_grid

        d = normalize_any(design)
        if not is_imported(d):
            raise ServiceError("invalid", "Not an imported sheet")
        r = next((x for x in d["regions"] if x["id"] == region_id), None)
        if r is None:
            raise ServiceError("not_found", "Region not found")
        p = self._sheet_image_path(d["image"])
        try:
            ref = _reference({"registration": {"image_path": str(p), "image": d["image"]},
                              "page": {"width": d["page_w"], "height": d["page_h"]}}, PX_PER_MM)["canon_norm"]
        except SheetReadError as exc:
            raise ServiceError("not_found", "The blank sheet image is missing") from exc
        g = detect_grid(ref, r, PX_PER_MM)
        patch: dict = {}
        if g:
            rows, cols = g["rows"], g["cols"]
            if r["type"] == "answers":
                if 2 <= cols <= 5 and rows >= cols:
                    patch = {"orientation": "rows", "count": rows, "options": cols}
                elif 2 <= rows <= 5 and cols > rows:
                    patch = {"orientation": "columns", "count": cols, "options": rows}
            elif rows == 10 and 1 <= cols <= 14:
                patch = {"digits": cols}
        return {"detected": g, "patch": patch}
    def designer_compile(self, design: dict) -> dict:
        layout, issues = compile_any(design)
        return {"layout": layout, "issues": issues, "design": normalize_any(design)}

    def designer_preview(self, design: dict, dpi: int = 110) -> dict:
        dpi = max(50, min(int(dpi), 220))
        try:
            png, layout, issues = render_preview_png(design, self.profile_get(include_logo=False), self._logo_path(), dpi)
        except SheetRenderError as exc:
            raise ServiceError("render", str(exc)) from exc
        return {"png_base64": _b64(png), "dpi": dpi, "layout": layout, "issues": issues}

    def designer_preview_filled(self, design: dict, dpi: int = 130, seed: int = 7) -> dict:
        """The sheet as a student would hand it in: answers, student ID and
        exam version shaded with a pencil-like mark (for checking the design
        before printing hundreds of copies)."""
        import cv2
        import numpy as np

        from ..testing.synth import MarkSpec, apply_marks

        dpi = max(60, min(int(dpi), 200))
        try:
            png, layout, issues = render_preview_png(design, self.profile_get(include_logo=False), self._logo_path(), dpi)
        except SheetRenderError as exc:
            raise ServiceError("render", str(exc)) from exc
        img = cv2.imdecode(np.frombuffer(png, np.uint8), cv2.IMREAD_GRAYSCALE)
        rng = np.random.default_rng(seed)
        spec = MarkSpec(style="pencil")
        for q in layout["answers"]:
            if rng.random() > 0.06:  # a few questions left blank, as in real papers
                spec.answers[q["question"]] = "ABCDE"[int(rng.integers(len(q["options"])))]
        for f in layout["id_fields"]:
            spec.ids[f["kind"]] = "".join(str(int(rng.integers(10))) for _ in range(f["digits"]))
        if layout.get("version_field"):
            spec.version = layout["version_field"]["options"][0]["value"]
        marked = apply_marks(img, layout, spec, dpi, seed)
        s = dpi / 25.4
        for f in layout["id_fields"]:  # handwritten digits in the write-in boxes
            for col, ch in zip(f["columns"], spec.ids.get(f["kind"], "")):
                if "write_box" in col:
                    bx, by, bw, bh = col["write_box"]
                    cv2.putText(marked, ch, (int((bx + bw * 0.22) * s), int((by + bh * 0.8) * s)), cv2.FONT_HERSHEY_SCRIPT_SIMPLEX,
                                bh * s / 34, 60, max(1, int(s * 0.25)), cv2.LINE_AA)
        ok, buf = cv2.imencode(".png", marked)
        return {"png_base64": _b64(buf.tobytes()), "dpi": dpi, "layout_id": layout["layout_id"],
                "answered": len(spec.answers), "questions": len(layout["answers"])}

    def designer_arrange(self, design: dict, position: str = "top") -> dict:
        try:
            d, notes = arrange(design, position)
        except ValueError as exc:
            raise ServiceError("invalid", str(exc)) from exc
        return {"design": d, "notes": notes}

    def designer_elements(self, design: dict) -> dict:
        return element_state(design)

    def designer_toggle(self, design: dict, element: str, on: bool) -> dict:
        try:
            d, notes = toggle_element(design, element, bool(on), self._student_id_digits())
        except ValueError as exc:
            raise ServiceError("invalid", str(exc)) from exc
        return {"design": d, "notes": notes, "elements": element_state(d)}

    def designer_add_block(self, design: dict, block_type: str, attrs: dict | None = None) -> dict:
        try:
            return add_block(design, block_type, **(attrs or {}))
        except ValueError as exc:
            raise ServiceError("invalid", str(exc)) from exc

    def designer_self_test(self, design: dict, seed: int = 1) -> dict:
        if is_imported(design):
            return self._imported_self_test(design, seed)
        return self._designer_self_test(design, seed)

    def _designer_self_test(self, design: dict, seed: int = 1) -> dict:
        """Readability check: print the sheet virtually, fill it with known
        random answers, scan it under several conditions and read it back."""
        from ..omr.reader import SheetReadError, read_sheet
        from ..testing.synth import make_scan, random_spec

        layout, issues = compile_any(design)
        if has_errors(issues):
            raise ServiceError("design_errors", "Fix the design errors before running the readability check")
        scenarios = [
            ("clean_300dpi", dict(dpi=300)),
            ("rotated_noisy_200dpi", dict(dpi=200, rotate_deg=2.0, noise=6, gradient=0.2, jpeg_quality=70)),
            ("upside_down_150dpi", dict(dpi=150, rotate_deg=180)),
        ]
        out = []
        for i, (name, kw) in enumerate(scenarios):
            spec = random_spec(layout, seed=seed + i)
            dpi = kw.pop("dpi")
            try:
                img, lay = make_scan(design, spec, dpi=dpi, seed=seed + i, **kw)
                r = read_sheet(img, lay)
            except SheetReadError as exc:
                out.append({"scenario": name, "ok": False, "error": str(exc)})
                continue
            wrong = sum(1 for a in r["answers"] if not a["needs_review"] and a["detected"] != spec.answers.get(a["question"], ""))
            review = sum(1 for a in r["answers"] if a["needs_review"])
            sid = r["ids"].get("student_id", {}).get("value")
            out.append({
                "scenario": name, "ok": wrong == 0, "questions": len(r["answers"]), "silent_errors": wrong,
                "needs_review": review,
                "student_id_ok": (sid == spec.ids.get("student_id")) if "student_id" in spec.ids else None,
                "qr_ok": bool(r["qr"] and r["qr"].get("layout_id") == layout["layout_id"]) if layout.get("qr") else None,
            })
        return {"layout_id": layout["layout_id"], "scenarios": out, "passed": all(s["ok"] for s in out)}

    # ================================================================ export
    def _lock_layout(self, layout: dict, design: dict, template_id: int | None) -> int:
        row = self.db.one("SELECT id FROM sheet_layouts WHERE layout_id = ?", (layout["layout_id"],))
        if row:
            return row["id"]
        cur = self.db.execute(
            "INSERT INTO sheet_layouts(layout_id, template_id, layout_json, design_json, profile_json, created_at) VALUES (?,?,?,?,?,?)",
            (
                layout["layout_id"], template_id, json.dumps(layout, ensure_ascii=False),
                json.dumps(design, ensure_ascii=False), json.dumps(self.profile_get(include_logo=False), ensure_ascii=False), utcnow(),
            ),
        )
        return cur.lastrowid

    def sheets_export(self, template_id: int, copies: int = 1, numbered: bool = False,
                      out_path: str | None = None, return_data: bool = False, version: str = "") -> dict:
        """Generate the print-ready PDF for a template.

        * ``numbered`` = False: ``copies`` identical master pages (serial 0),
          suitable for photocopying.
        * ``numbered`` = True: every page gets a unique serial in its QR code,
          continuing after the last serial printed for this layout.

        The compiled layout is locked into ``sheet_layouts`` and also written
        next to the PDF as ``*.layout.json``.
        """
        row = self._template_row(template_id)
        if is_imported(json.loads(row["design_json"])):
            raise ServiceError("imported_sheet", "This is an existing sheet: print it from its original source, not from UniOMR")
        design = normalize_any(json.loads(row["design_json"]))
        copies = int(copies)
        if not 1 <= copies <= 5000:
            raise ServiceError("validation", "Copies must be between 1 and 5000")
        layout, issues = compile_any(design, {"id": row["id"], "name": row["name"]})
        if has_errors(issues):
            raise ServiceError("design_errors", "The template has layout errors; fix them in the designer first",
                               [i for i in issues if i["level"] == "error"])
        layout_ref = self._lock_layout(layout, design, row["id"])
        serial_start = 0
        if numbered:
            last = self.db.scalar("SELECT MAX(serial_end) FROM print_runs WHERE layout_ref = ? AND serial_start > 0", (layout_ref,))
            serial_start = (last or 0) + 1
        try:
            pdf, layout = render_pdf(design, self.profile_get(include_logo=False), self._logo_path(), copies, serial_start,
                                     {"id": row["id"], "name": row["name"]}, version=str(version or ""))
        except SheetRenderError as exc:
            raise ServiceError("render", str(exc)) from exc
        if out_path:
            path = Path(out_path).expanduser()
            if path.suffix.lower() != ".pdf":
                path = path.with_suffix(".pdf")
        else:
            stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
            path = self.dirs.exports / f"{_safe_filename(row['name'])}-{layout['layout_id']}-{stamp}.pdf"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(pdf)
        layout_file = path.with_suffix(".layout.json")
        layout_file.write_text(json.dumps(layout, ensure_ascii=False, indent=2), encoding="utf-8")
        serial_end = serial_start + copies - 1 if serial_start else 0
        self.db.execute(
            "INSERT INTO print_runs(layout_ref, copies, serial_start, serial_end, file_path, created_at) VALUES (?,?,?,?,?,?)",
            (layout_ref, copies, serial_start, serial_end, str(path), utcnow()),
        )
        self.db.log("info", "export", "Sheet PDF exported", {"template": row["id"], "layout": layout["layout_id"], "copies": copies})
        out = {
            "path": str(path), "layout_path": str(layout_file), "layout_id": layout["layout_id"],
            "pages": copies, "serial_start": serial_start, "serial_end": serial_end, "bytes": len(pdf),
            "file_name": path.name,
        }
        if return_data:
            out["pdf_base64"] = _b64(pdf)
        return out

    def layouts_list(self) -> list[dict]:
        return self.db.all(
            """SELECT l.layout_id, l.template_id, t.name AS template_name, l.created_at,
                      COALESCE(SUM(p.copies), 0) AS copies_printed
               FROM sheet_layouts l LEFT JOIN templates t ON t.id = l.template_id
               LEFT JOIN print_runs p ON p.layout_ref = l.id
               GROUP BY l.id ORDER BY l.created_at DESC"""
        )

    def layouts_get(self, layout_id: str) -> dict:
        row = self.db.one("SELECT layout_json FROM sheet_layouts WHERE layout_id = ?", (str(layout_id),))
        if not row:
            raise ServiceError("not_found", "Layout not found")
        return json.loads(row["layout_json"])

    # ================================================================ backup
    def backup_create(self, dest_path: str | None = None) -> dict:
        if dest_path:
            dest = Path(dest_path).expanduser()
        else:
            dest = self.dirs.backups / f"uniomr-backup-{datetime.now().strftime('%Y%m%d-%H%M%S')}.sqlite3"
        self.db.backup_to(dest)
        self.db.log("info", "backup", "Backup created", {"path": str(dest)})
        return {"path": str(dest), "bytes": dest.stat().st_size}

    def _backup_before_upgrade(self) -> None:
        """Copy the database before a new version upgrades its schema."""
        import sqlite3

        from ..db.database import _migrations

        if not self.dirs.db_file.exists():
            return
        try:
            src = sqlite3.connect(str(self.dirs.db_file))
            current = src.execute("PRAGMA user_version").fetchone()[0]
            if 0 < current < max(v for v, _ in _migrations()):
                dest = self.dirs.backups / f"uniomr-before-upgrade-v{current}-{datetime.now().strftime('%Y%m%d-%H%M%S')}.sqlite3"
                with sqlite3.connect(str(dest)) as dst:
                    src.backup(dst)
            src.close()
        except sqlite3.Error:
            pass  # never block start-up; the migration itself is transactional

    def backup_auto(self, keep: int = 7) -> dict:
        """Daily automatic backup (called by the app at start-up): at most one
        per day, only when there is data, keeping the newest ``keep``."""
        has_data = self.db.scalar("SELECT (SELECT COUNT(*) FROM exams) + (SELECT COUNT(*) FROM students)")
        today = datetime.now().strftime("%Y%m%d")
        autos = sorted(self.dirs.backups.glob("uniomr-auto-*.sqlite3"))
        if not has_data or any(p.name.startswith(f"uniomr-auto-{today}") for p in autos):
            return {"created": None}
        dest = self.dirs.backups / f"uniomr-auto-{today}-{datetime.now().strftime('%H%M%S')}.sqlite3"
        self.db.backup_to(dest)
        autos = sorted(self.dirs.backups.glob("uniomr-auto-*.sqlite3"))
        for old in autos[:-keep]:
            old.unlink(missing_ok=True)
        return {"created": str(dest)}

    def backup_list(self) -> list[dict]:
        files = sorted(self.dirs.backups.glob("*.sqlite3"), key=lambda p: p.stat().st_mtime, reverse=True)
        return [{"path": str(p), "name": p.name, "bytes": p.stat().st_size,
                 "created": datetime.fromtimestamp(p.stat().st_mtime).isoformat(timespec="seconds")} for p in files]

    def backup_restore(self, path: str) -> dict:
        p = Path(path).expanduser()
        if not p.exists():
            raise ServiceError("not_found", "Backup file not found")
        try:
            self.db.restore_from(p)
        except ValueError as exc:
            raise ServiceError("invalid_backup", str(exc)) from exc
        self.db.log("warning", "backup", "Database restored from backup", {"path": str(p)})
        return {"restored": True}

    # ================================================================ settings
    def settings_get(self) -> dict:
        return {r["key"]: json.loads(r["value"]) for r in self.db.all("SELECT key, value FROM settings")}

    def settings_set(self, key: str, value: Any) -> dict:
        if not re.fullmatch(r"[a-z][a-z0-9_.]{0,63}", str(key)):
            raise ServiceError("invalid", "Invalid settings key")
        self.db.execute("INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                        (key, json.dumps(value, ensure_ascii=False)))
        return self.settings_get()

    def logs_recent(self, limit: int = 100) -> list[dict]:
        return self.db.all("SELECT * FROM event_log ORDER BY id DESC LIMIT ?", (max(1, min(int(limit), 1000)),))


METHODS = {
    "system.info": "system_info",
    "dashboard.stats": "dashboard_stats",
    "nav.badges": "nav_badges",
    "profile.get": "profile_get",
    "profile.save": "profile_save",
    "profile.set_logo": "profile_set_logo",
    "profile.clear_logo": "profile_clear_logo",
    "templates.list": "templates_list",
    "templates.get": "templates_get",
    "templates.create": "templates_create",
    "templates.update": "templates_update",
    "templates.duplicate": "templates_duplicate",
    "templates.delete": "templates_delete",
    "designer.default_design": "designer_default_design",
    "designer.compile": "designer_compile",
    "designer.preview": "designer_preview",
    "designer.arrange": "designer_arrange",
    "designer.add_block": "designer_add_block",
    "templates.import_sheet": "templates_import_sheet",
    "templates.sheet_image": "templates_sheet_image",
    "designer.elements": "designer_elements",
    "designer.toggle": "designer_toggle",
    "designer.snap": "designer_snap",
    "designer.preview_filled": "designer_preview_filled",
    "updates.check": "updates_check",
    "backup.auto": "backup_auto",
    "results.similarity": "results_similarity",
    "compare.remark": "compare_remark",
    "exams.years": "exams_years",
    "folders.list": "folders_list",
    "folders.save": "folders_save",
    "folders.delete": "folders_delete",
    "results.groups": "results_groups",
    "reports.export": "reports_export",
    "reports.export_columns": "reports_export_columns",
    "updates.download": "updates_download",
    "updates.status": "updates_status",
    "designer.detect_region": "designer_detect_region",
    "students.id_length": "students_id_length",
    "scan.grid": "scan_grid",
    "scan.set_cells": "scan_set_cells",
    "scan.approve": "scan_approve",
    "scan.read_key": "scan_read_key",
    "designer.self_test": "designer_self_test",
    "sheets.export": "sheets_export",
    "layouts.list": "layouts_list",
    "layouts.get": "layouts_get",
    "backup.create": "backup_create",
    "backup.list": "backup_list",
    "backup.restore": "backup_restore",
    "settings.get": "settings_get",
    "settings.set": "settings_set",
    "logs.recent": "logs_recent",
    # phase 4: students & examinations
    "students.list": "students_list",
    "students.facets": "students_facets",
    "students.save": "students_save",
    "students.delete": "students_delete",
    "students.import": "students_import",
    "exams.list": "exams_list",
    "exams.get": "exams_get",
    "exams.create": "exams_create",
    "exams.update": "exams_update",
    "exams.delete": "exams_delete",
    "exams.duplicate": "exams_duplicate",
    "exams.get_key": "exams_get_key",
    "exams.set_key": "exams_set_key",
    "exams.key_from_paper": "exams_key_from_paper",
    "exams.enrol": "exams_enrol",
    "exams.unenrol": "exams_unenrol",
    "exams.export_sheets": "exams_export_sheets",
    # phases 5-7: scanning, review, calibration
    "scan.import": "scan_import",
    "scan.process": "scan_process",
    "scan.process_many": "scan_process_many",
    "scan.apply_unclear": "scan_apply_unclear",
    "exams.clear_students": "exams_clear_students",
    "exams.grade": "exams_grade",
    "scan.rematch": "scan_rematch",
    "scan.job_start": "scan_job_start",
    "demo.create": "demo_create",
    "scan.job_import": "scan_job_import",
    "scan.job_status": "scan_job_status",
    "scan.job_cancel": "scan_job_cancel",
    "scan.warm_up": "scan_warm_up",
    "scan.list": "scan_list",
    "scan.paper": "scan_paper",
    "scan.review": "scan_review",
    "scan.delete": "scan_delete",
    "scan.debug_overlay": "scan_debug_overlay",
    "omr.params_get": "omr_params_get",
    "omr.params_set": "omr_params_set",
    "omr.calibrate": "omr_calibrate",
    "omr.learned": "omr_learned",
    "omr.learned_set": "omr_learned_set",
    "scan.accept_suggestions": "scan_accept_suggestions",
    "mobile.start": "mobile_start",
    "mobile.status": "mobile_status",
    "mobile.stop": "mobile_stop",
    # phase 8: results & reports
    "results.list": "results_list",
    "results.summary": "results_summary",
    "results.questions": "results_question_stats",
    "results.student": "results_student",
    "results.recompute": "results_recompute",
    "reports.excel": "reports_excel",
    "reports.pdf": "reports_pdf",
    "reports.students_zip": "reports_students_zip",
    "results.curve_preview": "results_curve_preview",
    "results.curve_set": "results_curve_set",
    "results.key_suspects": "results_key_suspects",
}
