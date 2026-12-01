# Recognition validation

**Scope note:** every result below comes from *synthetic* scans: real sheet
PDFs rasterised and marked in software. They show that the generated sheets
are machine-readable and that the pipeline is robust to the simulated
degradations. **They are not a real-world accuracy figure.** Real accuracy has
to be measured on printed sheets filled by hand and scanned on the
university's scanners (phase 9).

## How synthetic scans are made (`engine/uniomr/testing/synth.py`)

1. Render the real sheet PDF (`render_pdf`), then rasterise it with PDFium at
   the target dpi.
2. Draw marks at the layout's exact bubble coordinates:
   * pencil (grey level ~70 ± 18) or pen (~25);
   * jittered ellipse, 85–100% coverage, random rotation and offset;
   * erasure residue (faint grey ~200);
   * half-filled bubbles.
3. Apply degradations: rotation (any angle, plus 90/180/270), scale, padding
   and translation (paper placed off-centre on the glass), perspective skew,
   lighting gradient (up to 30%), Gaussian noise, blur, and JPEG compression.

## Automated test matrix (`engine/tests/test_recognition.py`)

| Scenario | Expectation | Result |
|---|---|---|
| Empty sheet | all 50 rows `blank`; ID incomplete | pass |
| Fully answered, 200 dpi | 0 errors, 0 reviews, ID and QR serial correct | pass |
| Multiple marks (AB, ABCD) | flagged `multiple`, both letters reported | pass |
| Erased + new answer; erased with no answer | no silent errors (correct or sent to review) | pass |
| Half-filled bubbles | correct or sent to review | pass |
| Rotation −3°, −1°, 0°, 1.5°, 3°, 90°, 180°, 270° × 150/200/300 dpi (24 cases) | 0 errors, 0 reviews, correct rotation and ID | pass |
| Off-centre + 93% scale + 2° + 30% light gradient + noise + blur + JPEG q60 | no silent errors | pass |
| Perspective skew | no silent errors | pass |
| 200 questions × 5 options, 1.2° + noise | no silent errors, ≤ 2 reviews | pass |
| Pen marks | no silent errors | pass |
| Bottom-left marker cut off | `markers_missing` naming `BL` | pass |
| PNG, TIFF and PDF inputs | read correctly | pass |
| Arabic option labels (RTL rows) | no silent errors | pass |
| Very faint pencil mark | flagged `ambiguous`, sent to review | pass |
| Existing (non-UniOMR) sheet with dark letters inside bubbles: clean, 2.5° + noise + light gradient + JPEG, upside down, scaled & shifted, perspective (3 seeds each) | 0 silent errors, correct student ID | pass |
| Unrelated page scanned against an existing-sheet layout | rejected or sent to review | pass |
| QR decoding over 30 different layouts, 150–300 dpi, rotated | every QR decoded with the right layout and serial | pass |

There are also layout tests: all 112 combinations of portrait preset ×
question count × option count compile error-free, bubbles never overlap,
`layout_id` is deterministic, and the RTL geometry is checked. PDF tests check
that markers and bubble outlines are printed exactly where the layout says and
that unfilled bubble interiors stay light. Service tests cover the RPC
methods, export serials, backup and restore, and the stdio protocol.

Run it all with:

```bash
cd engine && python -m pytest -q
```

Current result: 191 passed.

`tests/test_workflow.py` also runs the complete workflow through the RPC layer: Excel import (with
invalid and duplicate rows), exam creation, answer key, enrolment, numbered printing, five synthetic
papers (all-correct, mixed, a faint ambiguous mark, an unknown student ID, a duplicate student),
identical-image rejection, batch processing, review and approval, regrading after a key change,
statistics, calibration and every Excel/PDF report in both languages.

## In-app readability check

The designer's **Readability check** runs three scenarios on the design being
edited: a clean 300 dpi scan, a 2° rotation with noise and uneven light at
200 dpi, and an upside-down 150 dpi scan. Each uses random known answers and a
random student ID. It reports silent errors, review counts, ID correctness and
QR decoding, so a user who shrinks bubbles too far sees the effect before
printing.

## Default thresholds (`ReadParams`)

| Parameter | Default | Meaning |
|---|---|---|
| `pixel_dark_level` | 150 | Normalised intensity below which a pixel counts as ink |
| `filled_threshold` | 0.42 | Dark-pixel ratio at or above which a bubble is marked |
| `empty_threshold` | 0.18 | Ratio at or below which a bubble is blank |
| `dominance_margin` | 0.30 | Lead needed to accept a mark next to an uncertain bubble |
| `review_confidence` | 0.60 | Confidence below which an answer goes to review |
| `max_alignment_error_mm` | 1.5 | Local grid offset that triggers an alignment warning |

These defaults are starting points. They should be recalibrated with real
filled test sheets (phase 9).
