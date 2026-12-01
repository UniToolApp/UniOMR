# Roadmap, status and technical risks

## Phases

| # | Phase | Status |
|---|---|---|
| 1 | Project setup, architecture, database, desktop shell | Done (Tauri shell verified on Linux; Windows build in CI) |
| 2 | University profile and branding | Done |
| 3 | Sheet designer and PDF generation | Done |
| 4 | Examinations, students, answer keys | Done: Excel/CSV import, exams locked to a layout, key editor, policies, grading scale, enrolment, duplication |
| 5 | OMR recognition engine | Done: markers, orientation, perspective, local refinement, classification, QR, configurable thresholds, calibration, debug overlay |
| 6 | Single-sheet scanning and manual review | Done: review screen with overlay, corrections, student reassignment, approval |
| 7 | Batch scanning | Done: multi-file / multi-page import, progress, stop, retry failed, duplicate image / sheet serial / student detection |
| 8 | Grading, analytics, reports | Done: policy-driven scoring with automatic regrade, ranking, statistics, question analysis, Excel + 4 PDF reports |
| 9 | Testing, optimisation, packaging | Done in software (175 automated tests, browser end-to-end run, frozen sidecar smoke test, CI installer build). **Open: validation on real scanned sheets and code signing.** |

Performance: recognition takes about 0.1–0.25 s per page (A4, 150–300 dpi) on
one core. Batches run in parallel worker processes (one per core, minus one
for the UI): 2.4x faster on a 4-core machine, identical results. The engine is
a one-folder build that starts in ~0.35 s (the earlier one-file build needed
2–5 s to unpack on every launch).

## Technical risks

| Risk | Impact | Mitigation in place | Still to do |
|---|---|---|---|
| **Printer scaling** ("Fit to page" shrinks the sheet 3–6%) | Bubbles drift from expected positions | Markers are printed with the content, so a uniform scale is absorbed by the homography. Local refinement measures and corrects residual offsets up to 1.5 mm. The export dialog tells users to print at 100%. | Test on the university's actual printers. |
| **Scanner variety** (resolution, JPEG artefacts, auto-crop, grey paper) | Missed or false marks | Illumination flattening, size-adaptive marker search, tests at 150/200/300 dpi with noise, blur, gradient and JPEG quality 60. | Calibrate thresholds on real scans from target scanners (phase 9). |
| **Light pencil, partial fills, erasures** | Wrong answers if guessed | Two-threshold classification plus a dominance margin. Anything uncertain goes to manual review, never a silent guess. Existing sheets also use a per-sheet adaptive score (reads light pencil) and send uneven double marks / unusually light marks to review. The tests assert *no silent errors* for erasures, partial fills and light pencil; a 36-paper stress run (1440 answers, mixed pencil/pen/light, 6 degradations, regions drawn 2.5 mm off) gives 0 silent errors with 2.7 % sent to review. | Tune `pixel_dark_level` and thresholds with real pencil samples; add a per-batch calibration sheet. |
| **Student identification** | Results attached to the wrong student | ID read digit by digit; any blank or ambiguous digit marks the ID incomplete for review. | Phase 6/7: match against the enrolled list, flag unknown or duplicate IDs, and optionally cross-check the handwritten ID box during review. |
| **Duplicate papers** | Double counting | Unique serial per numbered sheet (QR), image SHA-256 column with a unique constraint per exam. | Phase 7 UI for resolving duplicates. |
| **Damaged or covered corner marker** | Page can't be registered | Explicit `markers_missing` error naming the corner. | Fallback registration from bubble-grid outlines (refinement already measures them). |
| **Dense sheets** (150–200 questions with 5 options) | Small bubbles (2.6–3.2 mm) | Compiler warns under 3.4 mm and errors under 2.6 mm. Auto-arrange picks the largest bubbles that fit. | Offer two-page and landscape templates for 200 questions. |
| **Phone photos** (strong perspective, shadows) | Misregistration | Full perspective transform and illumination flattening. | Out of scope for v1 (flatbed only); evaluate later. |
| **Windows packaging** | Install friction | PyInstaller one-file sidecar (verified on Linux), Tauri NSIS/MSI config, per-user install. | Build and smoke-test on Windows; code signing certificate. |
