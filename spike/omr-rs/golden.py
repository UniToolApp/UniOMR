"""Reference cases for the Rust reader spike.

Renders UniOMR sheets, marks and degrades them with the engine's own
synthetic-scan generator, writes the scans to disk, and records what the
Python reader (``uniomr.omr.reader.read_sheet``) returns for each file. The
Rust reader must return the same for the same files.

    python spike/omr-rs/golden.py OUT_DIR
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path

import cv2
import numpy as np

from uniomr.design.arrange import default_design, toggle_element
from uniomr.omr.reader import SheetReadError, read_sheet
from uniomr.pdf.renderer import render_pdf
from uniomr.testing.synth import MarkSpec, make_scan, random_spec


def designs() -> dict[str, dict]:
    versioned, _ = toggle_element(default_design(10, 4), "version", True)
    return {
        "q50_o4": default_design(50, 4),
        "q100_o5": default_design(100, 5),
        "q20_o4_en": default_design(20, 4, language="en"),
        "q10_versions": versioned,
        "q40_landscape": default_design(40, 4, orientation="landscape"),
    }


# (name, design, dpi, spec kind, degrade kwargs, file extension)
CONDITIONS = [
    ("clean", 200, {}),
    ("rot1", 200, dict(rotate_deg=1.2, noise=5)),
    ("rot_neg2", 200, dict(rotate_deg=-2)),
    ("rot90", 200, dict(rotate_deg=90, pad=40)),
    ("rot180", 150, dict(rotate_deg=180, pad=40)),
    ("rot270", 300, dict(rotate_deg=270)),
    ("perspective", 200, dict(perspective=0.012)),
    ("gradient_blur", 200, dict(gradient=0.35, blur=3)),
    ("jpeg_noise", 200, dict(noise=8, jpeg_quality=60, rotate_deg=0.5)),
    ("photocopy", 200, dict(photocopy=True, noise=6, rotate_deg=-1)),
    ("150dpi", 150, dict(rotate_deg=0.8)),
    ("300dpi", 300, dict(rotate_deg=-0.6, shift=(12, -8))),
    ("scale_shift", 200, dict(scale=0.97, shift=(20, 15))),
    ("stretch", 200, dict(stretch_y=1.01, rotate_deg=0.7)),
]


def spec_for(layout: dict, kind: str, seed: int) -> MarkSpec:
    if kind == "blank":
        return MarkSpec()
    if kind == "hard":
        s = random_spec(layout, seed=seed, blank_rate=0.15)
        qs = [q["question"] for q in layout["answers"]]
        s.answers[qs[0]] = "AB"  # multiple
        s.erased[qs[1]] = "C"  # erasure residue next to an answer
        s.answers[qs[1]] = "A"
        s.partial[qs[2]] = "B"
        s.faint[qs[3]] = "D"
        s.answers.pop(qs[2], None)
        s.answers.pop(qs[3], None)
        return s
    s = random_spec(layout, seed=seed, blank_rate=0.1)
    if layout.get("version_field"):
        s.version = "B"
    if kind == "pen":
        s.style = "pen"
    if kind == "light":
        s.style = "light"
    return s


def to_json(o):
    if isinstance(o, np.generic):
        return o.item()
    raise TypeError(type(o))


def main(out: Path) -> None:
    out.mkdir(parents=True, exist_ok=True)
    cases = []
    kinds = ["normal", "hard", "pen", "light", "blank"]
    n = 0
    read_s = 0.0
    for dname, design in designs().items():
        _, layout = render_pdf(design, {})
        (out / f"{dname}.layout.json").write_text(json.dumps(layout, ensure_ascii=False, default=to_json), encoding="utf-8")
        for ci, (cname, dpi, kw) in enumerate(CONDITIONS):
            kind = kinds[(ci + len(cases)) % len(kinds)]
            seed = 1000 + n
            spec = spec_for(layout, kind, seed)
            img, lay = make_scan(design, spec, dpi=dpi, serial=n + 1, seed=seed, **kw)
            ext = ".jpg" if "jpeg" in cname else ".png"
            name = f"{dname}__{cname}__{kind}{ext}"
            params = [cv2.IMWRITE_JPEG_QUALITY, 92] if ext == ".jpg" else []
            ok, buf = cv2.imencode(ext, img, params)
            assert ok
            (out / name).write_bytes(buf.tobytes())
            # The layout of a numbered copy differs only in its serial; the
            # reader is given the template layout, as in the app.
            t = time.perf_counter()
            try:
                expected = read_sheet(str(out / name), layout)
            except SheetReadError as e:
                expected = {"error": e.code, "message": str(e), "diagnostics": e.diagnostics}
            read_s += time.perf_counter() - t
            cases.append({"image": name, "layout": f"{dname}.layout.json", "expected": expected})
            n += 1
    (out / "cases.json").write_text(json.dumps(cases, ensure_ascii=False, indent=1, default=to_json), encoding="utf-8")
    (out / "timing.json").write_text(json.dumps({"seconds": read_s}))
    print(f"{len(cases)} cases written to {out}")


if __name__ == "__main__":
    main(Path(sys.argv[1]))
