"""Answer-key groups of an examination.

An exam with one answer key has the single group "A". With several keys, the
groups are, by ``exams.key_by``:

* ``version``: the version (form) bubbled on the sheet — A, B, C, D;
* ``stage``: the student's stage in the student list — 1, 2, 3, 4
  (e.g. first- and second-year students sitting the same paper);
* ``shift``: morning / evening sessions — M, E, chosen when scans are imported.

Group ids are stored where version letters were (answer_keys.version,
scanned_papers.exam_version, results.exam_version).
"""

from __future__ import annotations

import re

KEY_BY = ("version", "stage", "shift")
IDS = {"version": "ABCD", "stage": "1234", "shift": "ME"}
MAX = {"version": 4, "stage": 4, "shift": 2}

_ORDINALS = {
    "1": ("اول", "أول", "الاولى", "الأولى", "اولى", "أولى", "first"),
    "2": ("ثاني", "الثانية", "ثانية", "second"),
    "3": ("ثالث", "الثالثة", "ثالثة", "third"),
    "4": ("رابع", "الرابعة", "رابعة", "fourth"),
}


def key_by(exam: dict) -> str:
    k = exam.get("key_by") or "version"
    return k if k in KEY_BY else "version"


def group_ids(exam: dict) -> list[str]:
    n = int(exam.get("versions") or 1)
    if n <= 1:
        return ["A"]
    k = key_by(exam)
    return list(IDS[k][: min(n, MAX[k])])


def default_group(exam: dict) -> str:
    return group_ids(exam)[0]


def stage_group(stage: str | None) -> str | None:
    """'المرحلة الثالثة' / '3' / 'Third year' -> '3'."""
    s = (stage or "").strip().lower()
    if not s:
        return None
    m = re.search(r"[1-9]", s.translate(str.maketrans("٠١٢٣٤٥٦٧٨٩", "0123456789")))
    if m:
        return m.group(0)
    for g, words in _ORDINALS.items():
        if any(w in s for w in words):
            return g
    return None
