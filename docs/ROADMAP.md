# Roadmap, status and technical risks

## Phases

| # | Phase | Status |
|---|---|---|
| 1 | Project setup, architecture, database, desktop shell | **Done.** Full schema for all phases, engine RPC, and a Tauri shell that compiles on Linux (Windows installer build still pending). |
| 2 | University profile and branding | **Done.** Bilingual fields, PNG/JPG/SVG logo (SVG rasterised in the UI), live header preview. |
| 3 | Sheet designer and PDF generation | **Done.** Visual designer, presets, validation, master/numbered PDF export, layout locking, readability self-check. |
| 4 | Examinations, students and answer keys | Next. Tables exist; UI and services to build. |
| 5 | OMR recognition engine | **Core done early** to prove the sheets are machine-readable: marker detection, orientation, perspective, local refinement, classification, QR. Still to do: calibration from real test sheets and a debug-overlay UI. |
| 6 | Single-sheet scanning and manual review | Planned. Review UI over `read_sheet` results; `debug_overlay()` exists. |
| 7 | Batch scanning | Planned. Multi-page PDF/TIFF import, progress, retry, duplicate detection (image hash plus QR serial). |
| 8 | Grading, analytics, reports (Excel/PDF) | Planned. |
| 9 | Testing on real scans, optimisation, Windows installer and code signing | Planned. |

## Milestone 1 deliverable (this change)

* University profile, sheet designer and PDF generation, working end to end
  in the UI.
* A printed sheet carries four registration markers (one bullseye for
  orientation), a QR code with `layout_id` and serial, and student-ID digit
  bubbles.
* The machine-readable layout is stored in SQLite and written next to every
  PDF.
* Proof of machine readability: 168 automated tests, including round trips
  through PDF → raster → synthetic marks → degradations → recognition.

## Technical risks

| Risk | Impact | Mitigation in place | Still to do |
|---|---|---|---|
| **Printer scaling** ("Fit to page" shrinks the sheet 3–6%) | Bubbles drift from expected positions | Markers are printed with the content, so a uniform scale is absorbed by the homography. Local refinement measures and corrects residual offsets up to 1.5 mm. The export dialog tells users to print at 100%. | Test on the university's actual printers. |
| **Scanner variety** (resolution, JPEG artefacts, auto-crop, grey paper) | Missed or false marks | Illumination flattening, size-adaptive marker search, tests at 150/200/300 dpi with noise, blur, gradient and JPEG quality 60. | Calibrate thresholds on real scans from target scanners (phase 9). |
| **Light pencil, partial fills, erasures** | Wrong answers if guessed | Two-threshold classification plus a dominance margin. Anything uncertain goes to manual review, never a silent guess. The tests assert *no silent errors* for erasures and partial fills. | Tune `pixel_dark_level` and thresholds with real pencil samples; add a per-batch calibration sheet. |
| **Student identification** | Results attached to the wrong student | ID read digit by digit; any blank or ambiguous digit marks the ID incomplete for review. | Phase 6/7: match against the enrolled list, flag unknown or duplicate IDs, and optionally cross-check the handwritten ID box during review. |
| **Duplicate papers** | Double counting | Unique serial per numbered sheet (QR), image SHA-256 column with a unique constraint per exam. | Phase 7 UI for resolving duplicates. |
| **Damaged or covered corner marker** | Page can't be registered | Explicit `markers_missing` error naming the corner. | Fallback registration from bubble-grid outlines (refinement already measures them). |
| **Dense sheets** (150–200 questions with 5 options) | Small bubbles (2.6–3.2 mm) | Compiler warns under 3.4 mm and errors under 2.6 mm. Auto-arrange picks the largest bubbles that fit. | Offer two-page and landscape templates for 200 questions. |
| **Phone photos** (strong perspective, shadows) | Misregistration | Full perspective transform and illumination flattening. | Out of scope for v1 (flatbed only); evaluate later. |
| **Windows packaging** | Install friction | PyInstaller one-file sidecar (verified on Linux), Tauri NSIS/MSI config, per-user install. | Build and smoke-test on Windows; code signing certificate. |
