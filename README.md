<div align="center">

<img src="docs/assets/banner.svg" alt="UniOMR: design, print, scan and grade bubble sheets, offline" width="100%">

<br>

**A complete exam-marking office that fits on your laptop and needs no internet.**

Design an answer sheet, print it, scan the students' papers and get the marks, the statistics and the reports in minutes. The sheets are read by classical computer vision that knows where every bubble is, so nothing is guessed and nothing leaves the computer. Arabic first, English throughout.

[![Download for Windows](https://img.shields.io/badge/⬇_Download-Windows_installer-2e7d57?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/iraqi-man1/UniOMR-releases/releases/latest)

[![Release](https://img.shields.io/github/v/release/iraqi-man1/UniOMR-releases?label=version&color=2e7d57)](https://github.com/iraqi-man1/UniOMR-releases/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/iraqi-man1/UniOMR-releases/total?color=c8963a)](https://github.com/iraqi-man1/UniOMR-releases/releases)
[![CI](https://github.com/iraqi-man1/UniOMR/actions/workflows/ci.yml/badge.svg)](https://github.com/iraqi-man1/UniOMR/actions/workflows/ci.yml)
![Tauri](https://img.shields.io/badge/Tauri_2-Rust_desktop-FFC131?logo=tauri&logoColor=black)
![React](https://img.shields.io/badge/React_19-TypeScript-3178C6?logo=react&logoColor=white)
![Python](https://img.shields.io/badge/Python-OpenCV_engine-3776AB?logo=python&logoColor=white)
![Offline](https://img.shields.io/badge/100%25-offline-0f4a31)
![Languages](https://img.shields.io/badge/UI-العربية_·_English-blueviolet)

<img src="docs/assets/gifs/scan-and-grade.gif" alt="Pressing Try an example: 24 sheets are read, graded in one click, and the results open with the grade distribution" width="100%">

</div>

---

## Contents

- [UniOMR in motion](#-uniomr-in-motion)
- [What you can do](#-what-you-can-do)
- [How it works](#-how-it-works)
- [Why this technology](#-why-this-technology)
- [Get started](#-get-started)
- [Build it yourself](#️-build-it-yourself)
- [Project structure](#️-project-structure)
- [Documentation](#-documentation)

UniOMR = **Uni**versity + **O**ptical **M**ark **R**ecognition.

---

## ✨ UniOMR in motion

Every clip here is the real app reading real scanned sheets. Nothing is mocked.

<table>
<tr>
<td width="50%"><img src="docs/assets/gifs/answer-grid.gif" alt="The answer grid: clicking a flagged cell shows the scanned bubbles, typing a letter corrects it, Enter jumps to the next problem"><br><b>Fix only what needs a human.</b> One row per student, one cell per question, coloured by problem. Click a cell to see the scanned bubbles, type a letter to correct it, press Enter for the next problem.</td>
<td width="50%"><img src="docs/assets/gifs/designer.gif" alt="The sheet designer with a live A4 preview, zooming in on the bubbles"><br><b>Design the sheet you want.</b> University header and logo, QR code, student-ID grid, multiple-choice and true/false sections. A live A4 preview and a readability check before you print.</td>
</tr>
<tr>
<td><img src="docs/assets/gifs/results.gif" alt="The results page: averages, pass rate, grade distribution and the student list"><br><b>Results the moment you grade.</b> Mean, median, pass rate, the grade distribution, the hardest questions and every student's mark, filterable and sortable.</td>
<td><img src="docs/assets/gifs/reports.gif" alt="The reports page with the Excel workbook and PDF reports"><br><b>Reports ready to hand in.</b> An Excel workbook in the layout of Remark Office OMR (item analysis, KR-20, point-biserial), and PDF result lists and sheets, in Arabic or English.</td>
</tr>
<tr>
<td><img src="docs/assets/gifs/navigation.gif" alt="Moving the navigation bar from the top to the side and to a macOS-style dock"><br><b>Your layout, your way.</b> Put the navigation on top, on either side or as a dock that magnifies under the pointer. Reorder the pages with a long press.</td>
<td><img src="docs/assets/gifs/dark-mode.gif" alt="Switching the results page to the dark theme"><br><b>Easy on the eyes.</b> Light and dark themes, four accent colours, text size and density, all switched instantly with smooth cross-fades.</td>
</tr>
</table>

---

## 📝 What you can do

| Area | What you get |
|---|---|
| **Design sheets** | Drag-and-drop A4 bubble sheets: header and logo, QR, student-ID bubbles, multiple-choice and true/false sections with titles. Alignment guides, undo/redo, a readability self-check, and master or numbered PDF export. |
| **Use existing sheets** | Sheets not made by UniOMR work too: upload a blank copy and drag a box over each block of bubbles. Scans are aligned to it by feature matching. |
| **Scan & grade** | Drop in PDF, TIFF, PNG or JPG files. Recognition runs in the background with live progress; rotated or upside-down pages are handled; duplicates and missing markers are caught. |
| **Answer key** | Scan the model-answer sheet and its answers become the key. Exam versions A–D, several correct answers, "marks for everyone", cancelled questions, bonus marks and negative marking. |
| **Review** | The answer grid shows only what needs a human: two marks, faint marks, blank answers and student-ID problems, each next to the scanned bubbles. |
| **Results** | Scores, grades, ranking, mean, median, standard deviation, pass rate, histogram, question difficulty and discrimination, option distribution and answer-similarity (cheating) checks. |
| **Reports** | Excel workbook identical in layout to Remark Office OMR (grades, responses, item analysis, KR-20/KR-21, grade distribution), plus PDF result lists, individual sheets and statistics. |
| **Students & exams** | Import class lists from Excel or CSV with Arabic or English headers, organise exams in folders by year and term, open several exams as tabs. |
| **Your interface** | Navigation on any edge or as a dock, page order and visibility, focus mode (F11), right-click menus, keyboard shortcuts (`?`), touchpad swipe back and forward. |
| **Your data, safe** | A local SQLite database, backup and restore, an activity log and in-app updates with checksum verification. No cloud, no accounts. |

---

## 🔧 How it works

```mermaid
flowchart LR
    subgraph UI["Desktop app (React + TypeScript)"]
        D[Sheet designer] --> L[Layout<br/>every bubble's position]
        G[Answer grid · results<br/>reports]
    end
    L -- "PDF" --> P[Printed sheets]
    P -- "scanned PDF / images" --> R
    L --> R
    subgraph ENG["Engine (Python, JSON-RPC)"]
        R[Reader<br/>OpenCV] --> S[Grading<br/>key · policies]
        S --> A[Statistics<br/>item analysis]
        A --> X[Excel · PDF]
        DB[(SQLite)]
    end
    S --> G
    A --> G
```

1. **The designer compiles a layout.** Each sheet becomes a precise map of every bubble. The printed PDF is drawn from that map.
2. **The reader samples the same map.** Scans are aligned by the corner markers, the bubbles are measured where the layout says they are, and unclear marks are flagged rather than guessed. The PDF and the reader can't disagree.
3. **The engine grades and analyses.** The answer key and the marking policies give each student's score; the statistics and the reports are computed from the same data, all on this computer.

---

## 💡 Why this technology

| Choice | Why |
|---|---|
| **Tauri 2 (Rust)** | A small, fast Windows installer instead of a heavy browser bundle, with the engine bundled as a sidecar. |
| **React + TypeScript + Tailwind** | A large interface with many pages, kept reliable by types. Every string is translated into Arabic and checked. |
| **Python engine** | All the logic in one tested place (270+ tests, including synthetic scan round trips and a full workflow), reachable over JSON-RPC. |
| **OpenCV, no machine learning** | Classical computer vision is predictable and explainable: the same sheet always gives the same answer, and every decision can be shown. |
| **ReportLab + Arabic shaping** | Sheets and reports with correct right-to-left Arabic text, printed at exact sizes. |
| **Offline first** | No accounts, no cloud, no network calls. Exam data stays on the computer it was scanned on. |

---

## 🚀 Get started

1. **Download** the installer from the [Releases page](https://github.com/iraqi-man1/UniOMR-releases/releases/latest) and run it (Windows 10/11, 64-bit). It isn't code-signed yet, so SmartScreen may ask: choose *More info* then *Run anyway*.
2. **Try an example.** Press **Try an example** on the dashboard: it creates an exam with 24 students, the answer key and 24 filled-in sheets (a few with problems to review), then reads them.
3. **Grade.** Press **Grade**, then open **Results** and **Reports**.
4. **Make it yours.** Enter your university profile, design a sheet, print it at **100 % / Actual size** on plain white A4, and scan your students' papers.

A step-by-step guide with screenshots (Arabic): **[docs/GUIDE.ar.md](docs/GUIDE.ar.md)**. Student list template: [`samples/students-template.xlsx`](samples/students-template.xlsx) · [`.csv`](samples/students-template.csv).

<details>
<summary><b>Keyboard shortcuts</b></summary>

| Action | Keys |
|---|---|
| Search everything | Ctrl+K |
| All shortcuts | `?` |
| Focus mode | F11 · Esc to leave |
| Text size | Ctrl+= · Ctrl+− · Ctrl+0 |
| Back / forward | Alt+← · Alt+→ · two-finger swipe |
| Answer grid: set a letter / add a letter | A–E · Shift+A–E |
| Answer grid: next / previous problem | Enter · Shift+Enter |
| Answer grid: move / blank | arrow keys · Space |
| Designer: select all, undo, redo | Ctrl+A · Ctrl+Z · Ctrl+Y |
| Designer: copy, paste, duplicate, delete | Ctrl+C · Ctrl+V · Ctrl+D · Del |
| Designer: nudge / zoom | arrow keys · Ctrl+wheel |

</details>

What changed in each version: **[CHANGELOG.md](CHANGELOG.md)** and the [release notes](https://github.com/iraqi-man1/UniOMR-releases/releases).

---

## 🛠️ Build it yourself

Requires **Python 3.10+**, **Node 20+** and, for the desktop app, **Rust**.

```bash
pip install -e "engine[dev]"
```

```bash
cd engine && python -m pytest -q
```

### Run in a browser

The whole app runs in a normal browser on this computer, with no Tauri build. On Windows double-click `scripts\start-web.bat`, elsewhere:

```bash
./scripts/start-web.sh
```

It builds the interface on first run, starts the engine on `http://127.0.0.1:8765` (localhost only) and opens the browser.

### Develop the interface

In one terminal start the engine (data goes to `.uniomr-dev-data/`), in a second start Vite, then open http://127.0.0.1:5173:

```bash
cd app && npm install && npm run engine:dev
```

```bash
cd app && npm run dev
```

### Build the Windows installer

On Windows:

```powershell
pip install -e engine pyinstaller
```

```powershell
./scripts/build-engine.ps1
```

```powershell
cd app; npm install; npm run tauri build
```

`build-engine` freezes the engine into `app/src-tauri/engine-bin/`, which Tauri bundles. The output is an NSIS installer (Arabic and English) and an MSI. Data is stored in `%APPDATA%\edu.uniomr.desktop\`. Every push builds the installers in CI, and a new version publishes a release.

---

## 🗂️ Project structure

```
├── engine/               Python engine: all the logic, no UI
│   ├── uniomr/design/    sheet model, layout compiler, auto-arrange
│   ├── uniomr/pdf/       ReportLab renderer, Arabic shaping, PDFium rasteriser
│   ├── uniomr/omr/       recognition (OpenCV)
│   ├── uniomr/services/  students, exams, scanning, grading, reports
│   ├── uniomr/rpc/       stdio server (Tauri) and localhost HTTP bridge
│   ├── uniomr/db/        SQLite schema and migrations
│   └── tests/            270+ tests, synthetic scans and a full workflow
├── app/                  React + TypeScript + Tailwind interface
│   └── src-tauri/        Tauri 2 shell that starts the engine
├── docs/                 guide, architecture, research, roadmap, validation
├── samples/              student-list templates
└── scripts/              engine build, browser mode
```

---

## 📚 Documentation

- [User guide (Arabic)](docs/GUIDE.ar.md)
- [Architecture: the layout contract, the recognition pipeline, the data model](docs/ARCHITECTURE.md)
- [Research: OMRChecker, FormScanner, AMC and the reuse decision; licences](docs/RESEARCH.md)
- [Roadmap and technical risks](docs/ROADMAP.md)
- [Validation: the recognition test matrix](docs/VALIDATION.md)
- Found a problem or have an idea? [Open an issue](https://github.com/iraqi-man1/UniOMR/issues/new/choose).

---

<details>
<summary><b>نبذة بالعربي</b></summary>

<div dir="rtl">

**UniOMR** برنامج لويندوز يشتغل بدون إنترنت لتصحيح الامتحانات الجامعية بأوراق الإجابة (الببلز). تصمّم الورقة بشعار الجامعة، تطبعها، تمسح أوراق الطلاب، والبرنامج يقرأها ويصحّحها ويطلّع النتائج والإحصائيات وتحليل الأسئلة، ومصنّف إكسل بنفس تنسيق Remark، وتقارير PDF بالعربي أو الإنكليزي. كل البيانات تبقى على الحاسبة. التفاصيل الكاملة بالعربي: **[README.ar.md](README.ar.md)**.

</div>
</details>

<div align="center">

**Designed and built by [Ali Ahmed](https://github.com/iraqi-man1)** · Computer engineer from Iraq

</div>
