"""Font registration and bidirectional (Arabic/English) text helpers for ReportLab.

ReportLab draws glyphs in the order given, so Arabic text must be *shaped*
(contextual letter forms via ``arabic_reshaper``) and *reordered* for display
(Unicode bidi algorithm via ``python-bidi``) before drawing. Line wrapping is
done on the logical (unshaped) text; each line is then converted separately.
"""

from __future__ import annotations

import re
from functools import lru_cache

from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont

from ..paths import FONTS_DIR

FONT_REGULAR = "UniSans"
FONT_SEMIBOLD = "UniSans-SemiBold"
FONT_BOLD = "UniSans-Bold"

_ARABIC_RE = re.compile(r"[؀-ۿݐ-ݿࢠ-ࣿﭐ-﷿ﹰ-﻿]")
_registered = False
# Runs of Latin letters/digits with in-word separators (dates, e-mails, codes,
# English phrases). Inside Arabic text they are wrapped in an explicit LTR
# embedding so the bidi algorithm cannot reorder "2026-12-01" to "01-12-2026".
_LTR_RUN = re.compile(r"[0-9A-Za-z][0-9A-Za-z\-/:.@_+#%]*(?:[ ]+[0-9A-Za-z][0-9A-Za-z\-/:.@_+#%]*)*")


def register_fonts() -> None:
    """Register the bundled IBM Plex Sans Arabic family (SIL OFL 1.1).

    It covers Arabic and Latin, so one family renders bilingual sheets.
    """
    global _registered
    if _registered:
        return
    pdfmetrics.registerFont(TTFont(FONT_REGULAR, str(FONTS_DIR / "IBMPlexSansArabic-Regular.ttf")))
    pdfmetrics.registerFont(TTFont(FONT_SEMIBOLD, str(FONTS_DIR / "IBMPlexSansArabic-SemiBold.ttf")))
    pdfmetrics.registerFont(TTFont(FONT_BOLD, str(FONTS_DIR / "IBMPlexSansArabic-Bold.ttf")))
    _registered = True


def has_arabic(text: str) -> bool:
    return bool(_ARABIC_RE.search(text or ""))


@lru_cache(maxsize=4096)
def visual(text: str) -> str:
    """Return ``text`` shaped and reordered for left-to-right glyph drawing."""
    if not text or not has_arabic(text):
        return text or ""
    import arabic_reshaper
    from bidi.algorithm import get_display

    text = _LTR_RUN.sub(lambda m: "\u202a" + m.group(0) + "\u202c", text)
    return get_display(arabic_reshaper.reshape(text), base_dir="R")


def width(text: str, font: str, size: float) -> float:
    """Rendered width in points of the *logical* text."""
    return pdfmetrics.stringWidth(visual(text), font, size)


def wrap(text: str, font: str, size: float, max_width_pt: float) -> list[str]:
    """Greedy word wrap of logical text; explicit newlines are kept."""
    lines: list[str] = []
    for para in (text or "").split("\n"):
        words = para.split()
        if not words:
            lines.append("")
            continue
        cur = words[0]
        for w in words[1:]:
            trial = f"{cur} {w}"
            if width(trial, font, size) <= max_width_pt:
                cur = trial
            else:
                lines.append(cur)
                cur = w
        lines.append(cur)
    return lines


def draw(canvas, text: str, x_pt: float, y_pt: float, font: str, size: float, align: str = "left") -> None:
    """Draw logical text with baseline at ``y_pt``.

    ``align`` is left | right | center relative to ``x_pt``.
    """
    s = visual(text)
    canvas.setFont(font, size)
    if align == "right":
        canvas.drawRightString(x_pt, y_pt, s)
    elif align == "center":
        canvas.drawCentredString(x_pt, y_pt, s)
    else:
        canvas.drawString(x_pt, y_pt, s)
