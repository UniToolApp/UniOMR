"""Compare the Rust reader's results (rust.json) with the Python engine's
(cases.json), field by field.

    python spike/omr-rs/compare.py CASES_DIR

Exit status 1 when any decision differs (answers, flags, IDs, version, QR,
review state, errors). Differences in numbers alone (fill ratios,
confidences, offsets) are listed but do not fail the run when no decision
changed; the report gives the largest one.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

DECISION_KEYS = {"detected", "candidate", "indices", "flag", "needs_review", "note", "value", "complete", "flags",
                 "rotation", "qr", "layout_id", "error", "code", "warnings"}


def walk(a, b, path, out):
    if isinstance(a, dict) and isinstance(b, dict):
        for k in sorted(set(a) | set(b)):
            if k in ("message", "seconds"):
                continue
            if k not in a or k not in b:
                out.append((path + [k], a.get(k, "<missing>"), b.get(k, "<missing>")))
            else:
                walk(a[k], b[k], path + [k], out)
    elif isinstance(a, list) and isinstance(b, list) and len(a) == len(b):
        for i, (x, y) in enumerate(zip(a, b)):
            walk(x, y, path + [i], out)
    elif a != b or type(a) is not type(b) and not (isinstance(a, (int, float)) and isinstance(b, (int, float))):
        out.append((path, a, b))


def is_decision(path) -> bool:
    return any(isinstance(p, str) and p in DECISION_KEYS for p in path)


def main(d: Path) -> int:
    cases = json.loads((d / "cases.json").read_text(encoding="utf-8"))
    rust = {r["image"]: r for r in json.loads((d / "rust.json").read_text(encoding="utf-8"))}
    py_time = json.loads((d / "timing.json").read_text(encoding="utf-8")) if (d / "timing.json").exists() else {}
    decision_cases, numeric_cases, identical = [], [], 0
    max_num = 0.0
    lines = []
    for c in cases:
        r = rust[c["image"]]
        diffs: list = []
        walk(c["expected"], r["result"], [], diffs)
        dec = [x for x in diffs if is_decision(x[0])]
        num = [x for x in diffs if not is_decision(x[0])]
        for _, a, b in num:
            if isinstance(a, (int, float)) and isinstance(b, (int, float)):
                max_num = max(max_num, abs(a - b))
        if dec:
            decision_cases.append(c["image"])
        elif num:
            numeric_cases.append(c["image"])
        else:
            identical += 1
        for p, a, b in (dec + num)[:12]:
            lines.append(f"  {c['image']}: {'/'.join(map(str, p))}: python={json.dumps(a)[:120]} rust={json.dumps(b)[:120]}")
    n = len(cases)
    rust_s = sum(r["seconds"] for r in rust.values())
    print(f"cases: {n}")
    print(f"identical:                 {identical}")
    print(f"numbers differ, same decisions: {len(numeric_cases)} (largest difference {max_num:.4g})")
    print(f"decisions differ:          {len(decision_cases)}")
    if py_time:
        print(f"python read time: {py_time['seconds']:.2f}s ({1000 * py_time['seconds'] / n:.0f} ms/sheet)")
    print(f"rust read time:   {rust_s:.2f}s ({1000 * rust_s / n:.0f} ms/sheet)")
    if lines:
        print("differences:")
        print("\n".join(lines[:200]))
    return 1 if decision_cases else 0


if __name__ == "__main__":
    sys.exit(main(Path(sys.argv[1])))
