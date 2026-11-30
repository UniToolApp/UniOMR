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

## Status: milestone 1 of 9

| Works now | Next |
|---|---|
| University profile and logo (PNG/JPG/SVG) | Phase 4: students (Excel/CSV import), examinations, answer keys |
| Visual sheet designer: drag/resize, inspector, auto-arrange presets, undo/redo, zoom, autosave, live validation | Phase 6–7: scan import UI, manual review, batch processing |
| Print-ready PDF export: master or uniquely numbered sheets, locked layout + `.layout.json` | Phase 8: grading, statistics, Excel/PDF reports |
| Recognition engine core (markers, orientation, perspective, local refinement, bubbles, ID, QR) with synthetic validation | Phase 9: calibration on real scans, Windows installer |
| Dashboard, settings, backup/restore, activity log, light/dark themes | |

The sidebar marks modules that aren't built yet with their phase number. They
open an explanatory page rather than pretending to work.

## Repository layout

```
engine/            Python engine (all logic; no UI)
  uniomr/design/   design model, layout compiler, auto-arrange
  uniomr/pdf/      ReportLab renderer, Arabic shaping, PDFium rasteriser
  uniomr/omr/      recognition (OpenCV)
  uniomr/services/ application services (JSON-RPC methods)
  uniomr/rpc/      stdio server (Tauri) + localhost HTTP bridge (dev only)
  uniomr/db/       SQLite schema and migrations
  tests/           168 tests incl. synthetic scan round trips
app/               React + TypeScript + Tailwind UI
  src-tauri/       Tauri 2 shell (spawns the engine sidecar)
docs/              research, architecture, roadmap & risks, validation
scripts/           engine sidecar build (PyInstaller)
```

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
`app/src-tauri/binaries/uniomr-engine-<target-triple>.exe`, which Tauri
bundles as a sidecar. The output is an NSIS installer (Arabic and English) and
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
