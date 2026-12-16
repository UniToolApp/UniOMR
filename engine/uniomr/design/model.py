"""Sheet *design* documents.

A design is the editable, user-facing description of an answer sheet: page
settings, header options and a list of positioned blocks. It is plain JSON so
the frontend can edit it directly. ``normalize_design`` fills defaults, coerces
types and clamps values to safe ranges; every engine entry point normalises a
design before using it, so a partially-specified design from the UI is always
valid input.

All geometry is in millimetres with the origin at the top-left corner of the
page, x to the right and y downwards.
"""

from __future__ import annotations

import copy
import uuid
from typing import Any

DESIGN_VERSION = 1

PAGE_SIZES_MM = {"A4": (210.0, 297.0)}

BLOCK_TYPES = ("info_field", "answers", "id_grid", "qr", "text", "version_grid", "stamp")

VERSION_LETTERS = "ABCD"

STAMP_LABELS: dict[str, tuple[str, str]] = {
    "committee": ("Examination Committee Stamp", "ختم اللجنة الامتحانية"),
    "department": ("Department Stamp", "ختم القسم"),
    "custom": ("Stamp", "ختم"),
}

LABEL_SETS: dict[str, list[str]] = {
    "latin": ["A", "B", "C", "D", "E"],
    "arabic": ["أ", "ب", "ج", "د", "هـ"],
    "numeric": ["1", "2", "3", "4", "5"],
    # True / false questions: two bubbles.
    "truefalse_ar": ["ص", "خ"],
    "truefalse_en": ["T", "F"],
}
TRUE_FALSE_SETS = ("truefalse_ar", "truefalse_en")

QUESTION_COUNT_PRESETS = (10, 20, 30, 50, 100, 150, 200)

INFO_FIELD_LABELS: dict[str, tuple[str, str]] = {
    # key: (English, Arabic)
    "student_name": ("Student Name", "اسم الطالب"),
    "student_id": ("Student ID", "الرقم الجامعي"),
    "exam_code": ("Exam Code", "رمز الامتحان"),
    "department": ("Department", "القسم"),
    "stage": ("Class / Stage", "المرحلة"),
    "section": ("Section", "الشعبة"),
    "date": ("Date", "التاريخ"),
    "subject": ("Subject", "المادة"),
    "signature": ("Signature", "التوقيع"),
    "custom": ("Field", "حقل"),
}

ID_GRID_TITLES: dict[str, tuple[str, str]] = {
    "student_id": ("Student ID", "الرقم الجامعي"),
    "exam_code": ("Exam Code", "رمز الامتحان"),
}

DEFAULT_INSTRUCTIONS = {
    "en": "How to mark: use a dark pencil (HB/2B) or a black/blue pen. Fill ONE bubble per question completely and darkly, "
          "without going outside the circle. Do not use ticks, crosses or dots. To change an answer, erase it completely. "
          "Do not fold the sheet or write on the corner squares.",
    "ar": "طريقة التظليل: استخدم قلم رصاص داكن (HB أو 2B) أو قلم حبر أزرق/أسود. ظلّل دائرة واحدة فقط لكل سؤال تظليلاً كاملاً وغامقاً "
          "دون الخروج عن حدود الدائرة. لا تستخدم علامة الصح أو علامة × أو النقطة. عند تغيير الإجابة امسح التظليل السابق تماماً. "
          "لا تطوِ الورقة ولا تكتب على المربعات السوداء في الزوايا.",
}


def new_block_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:6]}"


def _num(value: Any, default: float, lo: float, hi: float) -> float:
    try:
        v = float(value)
    except (TypeError, ValueError):
        return default
    if v != v:  # NaN
        return default
    return round(min(max(v, lo), hi), 3)


def _int(value: Any, default: int, lo: int, hi: int) -> int:
    try:
        v = int(round(float(value)))
    except (TypeError, ValueError):
        return default
    return min(max(v, lo), hi)


def _bool(value: Any, default: bool) -> bool:
    if value is None:
        return default
    return bool(value)


def _str(value: Any, default: str = "", max_len: int = 400) -> str:
    if value is None:
        return default
    return str(value)[:max_len]


def _choice(value: Any, options: tuple[str, ...], default: str) -> str:
    return value if value in options else default


def page_size(design: dict) -> tuple[float, float]:
    w, h = PAGE_SIZES_MM[design["page"]["size"]]
    if design["page"]["orientation"] == "landscape":
        return h, w
    return w, h


# --------------------------------------------------------------------- blocks
def normalize_block(b: dict) -> dict | None:
    t = b.get("type")
    if t not in BLOCK_TYPES:
        return None
    out: dict[str, Any] = {
        "id": _str(b.get("id"), "", 40) or new_block_id(t),
        "type": t,
        "x": _num(b.get("x"), 20, -50, 500),
        "y": _num(b.get("y"), 60, -50, 500),
    }
    if b.get("locked"):  # editor-only: a locked element can't be dragged (no effect on the layout)
        out["locked"] = True
    if t == "info_field":
        key = _choice(b.get("key"), tuple(INFO_FIELD_LABELS), "custom")
        out.update(
            key=key,
            label=_str(b.get("label"), "", 60),
            w=_num(b.get("w"), 85, 20, 400),
            h=_num(b.get("h"), 9, 6, 40),
        )
    elif t == "answers":
        label_set = _choice(b.get("label_set"), tuple(LABEL_SETS), "latin")
        options = 2 if label_set in TRUE_FALSE_SETS else _int(b.get("options"), 4, 2, 5)
        out.update(
            question_start=_int(b.get("question_start"), 1, 1, 999),
            question_count=_int(b.get("question_count"), 50, 1, 300),
            options=options,
            label_set=label_set,
            columns=_int(b.get("columns"), 3, 1, 8),
            bubble_d=_num(b.get("bubble_d"), 4.6, 2.0, 8.0),
            bubble_gap=_num(b.get("bubble_gap"), 2.0, 0.4, 8.0),
            row_pitch=_num(b.get("row_pitch"), 6.4, 2.5, 15.0),
            column_gap=_num(b.get("column_gap"), 6.0, 1.0, 30.0),
            number_w=_num(b.get("number_w"), 8.0, 4.0, 20.0),
            label_style=_choice(b.get("label_style"), ("inside", "header"), "inside"),
            # Reading direction of a row: question number then options.
            # "auto" = right-to-left when Arabic option labels are used.
            direction=_choice(b.get("direction"), ("auto", "ltr", "rtl"), "auto"),
            # Optional section heading printed above the block, e.g.
            # "القسم الأول: صح أو خطأ".
            title=_str(b.get("title"), "", 80).strip(),
        )
    elif t == "id_grid":
        kind = _choice(b.get("kind"), tuple(ID_GRID_TITLES), "student_id")
        out.update(
            kind=kind,
            digits=_int(b.get("digits"), 8 if kind == "student_id" else 4, 1, 14),
            bubble_d=_num(b.get("bubble_d"), 4.2, 2.0, 8.0),
            col_pitch=_num(b.get("col_pitch"), 6.0, 3.0, 15.0),
            row_pitch=_num(b.get("row_pitch"), 5.6, 2.5, 15.0),
            write_boxes=_bool(b.get("write_boxes"), True),
        )
    elif t == "version_grid":
        out.update(
            versions=_int(b.get("versions"), 2, 2, 4),
            bubble_d=_num(b.get("bubble_d"), 5.0, 3.0, 8.0),
            bubble_gap=_num(b.get("bubble_gap"), 4.0, 1.0, 12.0),
        )
    elif t == "stamp":
        out.update(
            kind=_choice(b.get("kind"), tuple(STAMP_LABELS), "committee"),
            label=_str(b.get("label"), "", 60),
            w=_num(b.get("w"), 40, 20, 120),
            h=_num(b.get("h"), 30, 15, 80),
        )
    elif t == "qr":
        out.update(size=_num(b.get("size"), 20, 12, 60), show_serial=_bool(b.get("show_serial"), True))
    elif t == "text":
        out.update(
            w=_num(b.get("w"), 80, 10, 400),
            h=_num(b.get("h"), 20, 5, 300),
            text=_str(b.get("text"), "", 1200),
            font_size=_num(b.get("font_size"), 8, 5, 24),
            show_marking_example=_bool(b.get("show_marking_example"), True),
        )
    return out


# --------------------------------------------------------------------- design
def normalize_design(d: dict | None) -> dict:
    d = copy.deepcopy(d) if d else {}
    page = d.get("page") or {}
    header = d.get("header") or {}
    footer = d.get("footer") or {}
    fid = d.get("fiducials") or {}
    style = d.get("style") or {}
    out = {
        "version": DESIGN_VERSION,
        "language": _choice(d.get("language"), ("bilingual", "ar", "en"), "bilingual"),
        "page": {
            "size": _choice(page.get("size"), tuple(PAGE_SIZES_MM), "A4"),
            "orientation": _choice(page.get("orientation"), ("portrait", "landscape"), "portrait"),
            "margin": _num(page.get("margin"), 15, 13, 40),
        },
        "header": {
            "enabled": _bool(header.get("enabled"), True),
            "height": _num(header.get("height"), 30, 14, 80),
            "show_logo": _bool(header.get("show_logo"), True),
            "logo_side": _choice(header.get("logo_side"), ("start", "end", "both"), "start"),
            "show_university": _bool(header.get("show_university"), True),
            "show_university_alt": _bool(header.get("show_university_alt"), True),
            "show_college": _bool(header.get("show_college"), True),
            "show_department": _bool(header.get("show_department"), True),
            "show_faculty": _bool(header.get("show_faculty"), False),
            "show_exam_header": _bool(header.get("show_exam_header"), True),
            "exam_title": _str(header.get("exam_title"), "", 160),
            "academic_year": _str(header.get("academic_year"), "", 40),
            "exam_date": _str(header.get("exam_date"), "", 40),
            "direction": _choice(header.get("direction"), ("rtl", "ltr"), "rtl"),
            "text_align": _choice(header.get("text_align"), ("center", "start", "end"), "center"),
        },
        "footer": {
            "enabled": _bool(footer.get("enabled"), True),
            "text": _str(footer.get("text"), "", 200),
            "show_contact": _bool(footer.get("show_contact"), True),
            "show_layout_id": _bool(footer.get("show_layout_id"), True),
        },
        # Visual style (does not change bubble geometry, so the layout id is unaffected).
        "style": {
            "frames": _bool(style.get("frames"), True),
            "frame_width": _choice(style.get("frame_width"), ("thin", "normal", "thick"), "normal"),
            "rounded": _bool(style.get("rounded"), True),
            "font_size": _choice(style.get("font_size"), ("small", "normal", "large"), "normal"),
            # Largest bubble auto-arrange may use ("auto" = as large as fits).
            "bubble_size": _choice(style.get("bubble_size"), ("auto", "small", "medium", "large"), "auto"),
            # Overall look and its colour (frames, titles, header). Bubbles and
            # registration marks always stay black, so reading is unaffected.
            "theme": _choice(style.get("theme"), SHEET_THEMES, "classic"),
            "color": _choice(style.get("color"), tuple(SHEET_COLORS), "ink"),
        },
        # Last auto-arrange position, reused when elements are switched on/off.
        "preset": _choice(d.get("preset"), ("top", "bottom", "left", "right"), "top"),
        "fiducials": {
            # Corner registration markers. Inset is measured from the paper edge.
            "size": _num(fid.get("size"), 7, 5, 12),
            "inset": _num(fid.get("inset"), 6, 4, 15),
        },
        "blocks": [],
    }
    seen: set[str] = set()
    for b in d.get("blocks") or []:
        nb = normalize_block(b) if isinstance(b, dict) else None
        if not nb:
            continue
        while nb["id"] in seen:
            nb["id"] = new_block_id(nb["type"])
        seen.add(nb["id"])
        out["blocks"].append(nb)
    # Keep fiducials inside the margin band so content never touches them.
    m = out["page"]["margin"]
    f = out["fiducials"]
    if f["inset"] + f["size"] > m - 1.0:
        f["inset"] = round(max(4.0, m - 1.0 - f["size"]), 3)
        if f["inset"] + f["size"] > m - 1.0:
            f["size"] = round(m - 1.0 - f["inset"], 3)
    return out


def info_label(block: dict, language: str) -> str:
    if block.get("label"):
        return block["label"]
    en, ar = INFO_FIELD_LABELS.get(block.get("key", "custom"), ("Field", "حقل"))
    if language == "en":
        return en
    if language == "ar":
        return ar
    return f"{ar} / {en}"


def id_grid_title(block: dict, language: str) -> str:
    en, ar = ID_GRID_TITLES[block["kind"]]
    if language == "en":
        return en
    if language == "ar":
        return ar
    return f"{ar} / {en}"


def stamp_label(block: dict, language: str) -> str:
    if block.get("label"):
        return block["label"]
    en, ar = STAMP_LABELS[block["kind"]]
    return en if language == "en" else ar if language == "ar" else f"{ar} / {en}"


def version_title(language: str) -> str:
    return "Exam form" if language == "en" else "النموذج" if language == "ar" else "النموذج / Form"


FRAME_WIDTHS = {"thin": 0.35, "normal": 0.6, "thick": 1.1}
SHEET_THEMES = ("classic", "modern", "elegant", "minimal", "bold")
# RGB 0..1. Dark enough to print well in grey on a black-and-white printer.
SHEET_COLORS = {
    "ink": (0.12, 0.12, 0.14),
    "navy": (0.11, 0.23, 0.46),
    "green": (0.07, 0.38, 0.24),
    "maroon": (0.50, 0.11, 0.15),
    "purple": (0.33, 0.18, 0.52),
    "teal": (0.03, 0.40, 0.42),
    "gold": (0.55, 0.40, 0.08),
}
FONT_SCALES = {"small": 0.88, "normal": 1.0, "large": 1.15}
