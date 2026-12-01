# UniOMR

An offline desktop application for universities to design OMR bubble sheets,
print them, scan completed papers, and grade examinations. It supports Arabic
(RTL) and English.

* **100% local.** No cloud, accounts, network calls or machine learning. Data
  lives in a local SQLite database.
* **Machine-readable by design.** The sheet designer compiles every template
  into a layout definition with the exact position of every bubble. The PDF is
  drawn from that layout and the classical-CV reader samples from it, so they
  can't disagree.

## Status: all nine phases implemented

| Module | What it does |
|---|---|
| University profile | Names (two languages), college, department, faculty, exam header, contact, logo (PNG/JPG/SVG) |
| Sheet designer & templates | Simple tabs (Elements / Look / Advanced): one-click switches for logo, university name, QR, ID bubbles and every student field; sheet language (Arabic / English / both); margins, header alignment, bubble size, text size, frames and thickness, rounded corners; drag & resize with pink alignment guides (same height / width), Ctrl+wheel zoom, undo/redo, live validation, readability self-check, master or numbered PDF export |
| Existing (old) sheets | Use answer sheets not made by UniOMR: upload a blank copy, drag a rectangle over each block of bubbles (questions, options, ID digits) and line up the live preview; scans are aligned to the blank copy by feature matching (ORB + RANSAC, ECC refinement, per-area template matching) and printed letters inside bubbles are subtracted automatically; badly matching scans go to review |
| Versions & corrections | Exam forms A–D with one key each (read from the sheet); per-question "marks for everyone" / cancel / several correct answers; bonus marks; automatic regrade |
| Updates | In-app list of versions with release notes; download, checksum verification and install of new versions from GitHub Releases |
| Students | Excel/CSV import with Arabic/English header detection, preview, duplicate handling; add/edit/delete |
| Examinations | Created from a template (layout locked), answer key editor (multi-accept, per-question marks, paste), negative marking, unanswered and multiple-mark policies, grading scale, pass mark, enrolment, duplication, exam-specific sheet printing |
| Scan & grade | Import PDF/TIFF/PNG/JPG (multi-page), batch processing with progress and retry, student-ID matching, duplicate image/sheet/student detection, missing-marker detection |
| Model answer sheet | Step 1 of Scan & Grade: scan the sheet filled with the correct answers (ورقة الحل النموذجي); its answers are shown for confirmation and become the answer key for all papers |
| Answer grid | Remark-style table: one row per student, one cell per question, coloured by problem (two or more answers, unclear mark, student-ID problem, blank, corrected); click a cell or type A–E to correct; approve ready papers in one click |
| Manual review | Aligned scan with detected answers highlighted, click-to-correct, student reassignment, approve & next, recognition debug overlay, use a paper as the answer key |
| Results | Scores, grades, ranking, mean/median/std/high/low/pass rate, histogram, question difficulty & discrimination, option distribution, most difficult / most-missed questions, search and department filter |
| Reports | Excel workbook in the layout of Remark Office OMR (student grades, student responses with the answer key, item analysis with point-biserial, test statistics with KR-20/KR-21, grade distribution); PDF result list, individual result sheets, question analysis, statistics (Arabic or English) |
| Settings | Language, theme, backup/restore, activity log, recognition thresholds and calibration from reviewed papers |

What still needs the university: validation on **real** printed, hand-filled and
scanned sheets (see [docs/VALIDATION.md](docs/VALIDATION.md)) and a Windows build
from CI (`.github/workflows/ci.yml` builds the NSIS/MSI installer on a Windows runner).

## Repository layout

```
engine/            Python engine (all logic; no UI)
  uniomr/design/   design model, layout compiler, auto-arrange
  uniomr/pdf/      ReportLab renderer, Arabic shaping, PDFium rasteriser
  uniomr/omr/      recognition (OpenCV)
  uniomr/services/ students, exams, scanning, grading, reports (JSON-RPC methods)
  uniomr/rpc/      stdio server (Tauri) + localhost HTTP bridge (dev only)
  uniomr/db/       SQLite schema and migrations
  tests/           190 tests incl. synthetic scan round trips and a full workflow
app/               React + TypeScript + Tailwind UI
  src-tauri/       Tauri 2 shell (spawns the engine sidecar)
docs/              research, architecture, roadmap & risks, validation
scripts/           engine sidecar build (PyInstaller)
```

## Run as a local website (simplest)

The whole app can run in a normal browser on this computer, with no Tauri build:

```bash
pip install -e engine
```

```bash
./scripts/start-web.sh
```

On Windows, double-click `scripts\start-web.bat`. Both build the UI on first run (needs Node), start the
engine on `http://127.0.0.1:8765` and open the browser. The server binds to localhost only, so it isn't
reachable from other computers and no internet connection is needed. Data is stored in the same app-data
folder as the desktop app (override with `--data-dir`).

## Development

Requirements: Python ≥ 3.10, Node ≥ 20, Rust (for the desktop shell).

```bash
pip install -e "engine[dev]"
```

```bash
cd engine && python -m pytest -q
```

To run the UI in a browser, open two terminals. In the first, start the engine
in dev mode (localhost-only HTTP bridge; data goes to `.uniomr-dev-data/`):

```bash
cd app && npm install && npm run engine:dev
```

In the second, start Vite:

```bash
cd app && npm run dev
```

Then open http://127.0.0.1:5173.

## Typical workflow

1. **University Profile**: enter names and upload the logo.
2. **Templates / Sheet Designer**: create a sheet (questions, options, layout) and run the readability check.
3. **Students**: import the class list from Excel/CSV.
4. **Examinations**: create an exam from the template, enter the answer key and marking policy, enrol students, print the sheets (numbered).
5. **Scan & Grade**: import the scanned PDF/images; papers are recognised and graded automatically; review the flagged ones.
6. **Results / Reports**: analyse and export to Excel or PDF.

To run as a desktop app with the engine from source:

```bash
cd app && UNIOMR_ENGINE_PYTHON=python npm run tauri dev
```

## Building the Windows installer

Run on Windows:

```powershell
pip install -e engine pyinstaller
```

```powershell
./scripts/build-engine.ps1
```

```powershell
cd app; npm install; npm run tauri build
```

`build-engine` freezes the engine into
`app/src-tauri/engine-bin/` (a one-folder build that starts in well under a
second), which Tauri bundles as a resource. The output is an NSIS installer (Arabic and English) and
an MSI. The packaged app stores data in `%APPDATA%\edu.uniomr.desktop\`.

## Printing guidance

Print at **100% / Actual size**, never "Fit to page", on plain white A4. Keep
the four corner squares clean and unfolded: the top-left bullseye tells the
scanner which way up the page is.

## Documentation

* [docs/RESEARCH.md](docs/RESEARCH.md): survey of OMRChecker, OMRFlow,
  FormScanner and AMC, the reuse decision, and dependency licences.
* [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): components, the layout
  contract, the recognition pipeline and the data model.
* [docs/ROADMAP.md](docs/ROADMAP.md): phases, status and technical risks.
* [docs/VALIDATION.md](docs/VALIDATION.md): the recognition test matrix and
  what it does and doesn't prove.
