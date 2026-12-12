# UniOMR architecture

## Components

```
┌──────────────────────── Windows desktop app (Tauri 2) ────────────────────────┐
│                                                                               │
│  React + TypeScript UI (app/src)          Rust shell (app/src-tauri)          │
│  ├─ pages: dashboard, profile,            ├─ owns the window                  │
│  │  templates, settings                   ├─ spawns ONE engine sidecar        │
│  ├─ designer: live preview, drag,         │   (uniomr-engine.exe --stdio)     │
│  │  inspector, undo/redo, autosave        └─ `engine_call` command: JSON line │
│  └─ lib/engine.ts ── invoke("engine_call") ──► stdin / ◄── stdout             │
│                                                                               │
└───────────────────────────────────────────────┬───────────────────────────────┘
                                                │ newline-delimited JSON-RPC
┌───────────────────────────── Python engine (engine/uniomr) ───────────────────┐
│  rpc/server.py      Dispatcher (serialised), stdio + dev-only localhost HTTP  │
│  services/          profile/templates, students, exams, scanning, grading,    │
│                     reports (one mixin per module)                            │
│  design/            model → compiler (layout + validation) → arrange presets  │
│  pdf/               ReportLab renderer, Arabic shaping, PDFium raster (locked)│
│  omr/reader.py      Classical CV recognition (no ML)                          │
│  testing/synth.py   Synthetic scan generator with ground truth                │
│  db/                SQLite schema + forward-only migrations                   │
└───────────────────────────────────────────────────────────────────────────────┘
          │
          ▼  %APPDATA%\edu.uniomr.desktop\  (uniomr.sqlite3, assets/, exports/, backups/, scans/)
```

* **Offline by construction.** All grading works without a network. The only
  network code is the optional update check (`services/updates.py`): when the
  user opens the Updates page, or leaves "check automatically" on (at most every
  6 hours), it fetches the public release list from the GitHub API. A chosen
  installer is downloaded to `<data>/updates/`, verified against the release's
  `SHA256SUMS.txt`, and started by the shell (`install_update`), which then
  quits so the installer can replace the program files. No exam, student or
  result data is ever sent. Release notes come from `CHANGELOG.md` (CI copies
  the version's section into the GitHub release). The Tauri
  UI talks to the engine only through process stdio. The development HTTP bridge
  (`--http`) binds to 127.0.0.1, rejects non-localhost origins, and isn't used
  in the packaged app. The CSP allows only `self`, `data:`/`blob:` images and
  the Tauri IPC origin.
* **The engine is independent of the frontend.** Every capability is a
  JSON-RPC method (`services/app.py::METHODS`), so the engine can be scripted,
  tested headless (`tests/test_services.py`), or driven by another UI.
* **Concurrency.** PDFium and ReportLab keep process-global state, so the
  dispatcher serialises calls and every PDFium use goes through
  `pdf/raster.py`'s lock.

## The layout contract (most important design decision)

```
design (editable JSON)  ──compile_layout()──►  layout (immutable JSON, layout_id = hash)
        │                                         │                 │
        │                                         ▼                 ▼
        └──────────── render_pdf() ──────► printed sheet      read_sheet()
                                         (draws FROM layout)  (samples FROM layout)
```

* A **design** holds page settings, header and footer options, and positioned
  blocks (`info_field`, `answers`, `id_grid`, `qr`, `text`). All units are mm,
  origin top-left.
* The **compiler** expands blocks into exact geometry. It lists every answer
  bubble `(question, option index, label, cx, cy, r)`, every ID digit bubble,
  the four registration markers, the QR rectangle and the text-field boxes.
  It also validates the design (margins, overlaps, marker keep-out, minimum
  bubble size 2.6 mm, minimum gaps 0.8 mm, duplicate question numbers, and
  so on).
* `layout_id` is the first 12 hex digits of SHA-256 over the canonical
  geometry JSON. Header wording doesn't change it; moving any bubble does.
* **Printing locks the layout.** `sheets.export` stores the layout, design
  and branding snapshot in `sheet_layouts`, and writes `<file>.layout.json`
  next to the PDF. Editing the template afterwards produces a *new* layout_id,
  so sheets already printed stay readable.
* **Every sheet identifies itself.** The QR payload is
  `UOMR|1|<layout_id>|<serial>`, where serial 0 marks a master copy for
  photocopying and 1…n marks numbered sheets. Serials continue across print
  runs of the same layout, which enables duplicate-paper detection.
* Answers are reported with **canonical letters A–E** (by option index),
  whatever the printed label set (Latin, Arabic أ ب ج د هـ, or numeric). Answer
  keys use the same canonical letters.

### Registration markers

Each corner has a 7 mm square, 6 mm from the paper edge, inside the page
margin, so no content can overlap it. Three corners are solid. The top-left
one is a *bullseye*: a black square with a white ring and a black centre. Its
lower ink coverage (~0.73 versus 1.0) identifies it, which resolves 0°, 90°,
180° and 270° orientation with no extra mark.

## Recognition pipeline (`omr/reader.py`)

1. Load: PNG, JPEG, TIFF (including multi-page) or a PDF page rasterised with
   PDFium at 200 dpi.
2. Flatten illumination: divide by a grey-level closing background estimate.
   This is the adaptive part of the thresholding, then Otsu.
3. Find markers: square, solid, convex blobs of the expected size near each
   image corner. Missing or inconsistent markers raise `SheetReadError`
   (`markers_missing`, `markers_inconsistent`, `orientation_unknown`); the
   engine never falls back to guessing.
4. Apply a perspective transform onto the layout's coordinate system
   (8 px/mm).
5. **Local refinement:** for each answer block and ID grid, search ±1.5 mm for
   the offset that best matches the printed bubble outlines. This measures
   true local registration error (printer scaling, paper stretch) and
   compensates for it. The largest offset is reported as `alignment_error_mm`.
6. **Hough alignment check:** the probabilistic Hough transform (Canny edges,
   0.25° resolution, segments of at least 25 mm) finds the printed lines of the
   aligned page. Their length-weighted median deviation from the horizontal or
   vertical axis is the page's residual rotation (`hough_skew_deg`). It does not
   use the markers, so it catches a damaged or mis-detected marker that still
   produced a plausible warp. Above 0.75° the paper is flagged `skew_high` for
   review; with fewer than 8 lines there is no verdict. For imported sheets the
   angle is measured relative to the blank copy's own lines.
7. For each bubble, compute the fraction of dark pixels inside `0.7·r`, which
   excludes the printed outline. Option letters are printed in light grey so
   they stay under the darkness threshold.
8. Classify each row with configurable `filled_threshold`, `empty_threshold`
   and `dominance_margin` into `ok`, `blank`, `multiple` or `ambiguous`, and
   compute a confidence. Ambiguous rows and low-confidence answers are flagged
   `needs_review`. An erased bubble next to a clear mark is accepted only when
   the clear mark dominates by the configured margin.
9. Decode the QR code from its known rectangle and cross-check `layout_id`.

## Data model (`engine/uniomr/db/001_initial.sql`, `002_exams_scanning.sql`)

| Table | Purpose |
|---|---|
| `university_profile` | Single row: names (two languages), college, department, faculty, exam header, contact, logo file |
| `templates` | Editable designs (soft-archived, never hard-deleted) |
| `sheet_layouts` | Immutable compiled layouts keyed by `layout_id`, with design and branding snapshots |
| `print_runs` | Copies and serial ranges per export |
| `students` | `student_number` (unique, matches bubbled ID), name, department, stage, section |
| `exams` | Template/layout, question count, marks, negative marking, unanswered and multi-mark policies, grading scale |
| `exam_students` | Enrolment |
| `answer_keys` | Per question: accepted canonical letters (e.g. `B` or `AC`), optional per-question marks |
| `scan_batches` | Batch imports |
| `scanned_papers` | Source file and page, image SHA-256 (duplicate image), sheet serial (duplicate paper), read ID, status, alignment error, diagnostics |
| `recognized_answers` | Detected letters, per-option fill ratios, confidence, flag, operator-corrected final answer |
| `results` | Correct, incorrect and unanswered counts, score, percentage, grade |
| `settings`, `event_log` | Key/value settings and the error/activity log |

SQLite runs in WAL mode with foreign keys on. Migrations are forward-only and
tracked by `PRAGMA user_version`. Backups use SQLite's online backup API. A
restore first checks the file's integrity and schema, then keeps a safety copy
of the current database.

## Frontend structure (`app/src`)

* `lib/engine.ts`: transport (Tauri `invoke` or the dev `fetch('/rpc')`) and a
  typed API.
* `lib/i18n.tsx`: Arabic and English dictionaries, with `dir` switching on
  `<html>`. Layout uses logical CSS properties (`ms-`, `ps-`, `start-`), so RTL
  needs no mirrored styles. The sheet canvas is always LTR because paper is
  physical.
* `designer/`: the canvas background is the engine's **real PDF render**
  (PNG), so the preview is exactly what prints. A DOM overlay provides
  selection, drag (0.5 mm snap), resize, and keyboard nudging. Undo/redo comes
  from `lib/history.ts`, and autosave is debounced at 900 ms.
* `components/ui/`: shadcn-style primitives (Button with cva variants, Input,
  Select, Switch, Segmented, Dialog on native `<dialog>`, Toast).

## Scanning and grading flow

```
scan.import ──► scanned_papers (pending; image SHA-256 de-duplicated, one row per PDF/TIFF page)
scan.process ─► read_sheet(layout of the exam)
                 ├─ SheetReadError ───────────────► failed (reason recorded; retry possible)
                 ├─ QR names another layout ──────► failed (layout_mismatch)
                 └─ answers + student ID + serial ─► recognized_answers
                      flags: student unknown / not enrolled / unreadable, duplicate student,
                             duplicate serial, ambiguous or low-confidence answers
                      ─► needs_review  or  processed ─► grade_paper ─► results
scan.review ──► operator answers / student ─► approved ─► grade_paper
exams.set_key / exams.update ─► results_recompute (every paper regraded)
```

Grading rules, statistics definitions (difficulty index *p*, upper/lower 27 %
discrimination) and report contents are documented in
`engine/uniomr/services/grading.py` and `reports.py`.

## Existing (non-UniOMR) sheets

`design/imported.py` describes a sheet by a blank reference image plus
rectangular regions (answer blocks, ID grids). A hand-drawn rectangle is never
exact and many printed forms are unevenly spaced (extra gap every 5 rows), so
`omr/snap.py` matches each region to the bubbles printed on the blank copy:
ring-contrast filtering finds the bubble outlines (one radius per region,
interior ignored so printed letters don't pull), the detections are clustered
into exactly the expected rows and columns, and each bubble takes its row's y
and column's x (fallback: windowed snapping with row/column medians). The snap
is stored with a signature of the region's geometry and dropped as soon as the
region changes; without a good snap the even grid inside the rectangle is used.
Snapping runs whenever an imported template is saved (`designer.snap` for the
editor preview). The compiled layout carries
`registration = {"mode": "reference"}`. For such layouts the reader
(`omr/reader.py: align_reference`) aligns each scan to the reference by ORB
feature matching with RANSAC (any rotation, scale, shift, perspective), refines
(a similarity transform is fitted first, because a free homography can lock
onto the repeated bubble pattern; candidates are verified cheaply at 2 px/mm
against the blank sheet and the best one kept; ECC refinement was dropped in
v0.9 — it cost ~1.6 s per page and the region matching below is more
accurate), then refines each region by
normalised template matching within ±3 mm, and tall regions again in ~40 mm
strips within ±1.5 mm (follows paper stretch and uneven scanner feed; bubble
offsets are interpolated between strips). About 0.2 s per page. The weakest region match is a
confidence score: scans below 0.30 are flagged `alignment_poor` for review.
Fill ratios have the blank sheet's own ink (printed letters) subtracted, and
are combined with a per-sheet adaptive score (Otsu split of each bubble's added
darkness versus the blank sheet) so light pencil is read. A second mark much
weaker than the first (erasure residue?) and a lone mark much lighter than the
student's other marks go to review instead of being decided automatically.

## Exam versions and question corrections

* **Versions (forms A-D).** A `version_grid` block prints one row of bubbles
  (A, B, …); the compiled layout carries `version_field` (only when present, so
  older layout ids are unchanged). The reader classifies it like an answer row.
  `exams.versions` is set from the sheet (or by hand, for sheets without the
  field); `answer_keys` is keyed by `(exam_id, version, question_no)`. Each
  paper stores `exam_version` (read, or chosen in review) and is graded with
  that version's key; with several versions and none known the paper is
  flagged `version_missing` and cannot be approved until one is chosen.
* **Corrections.** `answer_keys.policy`: `normal`, `everyone` (faulty question,
  full marks for every student) or `dropped` (cancelled: removed from the score
  and the maximum). Several accepted answers are stored as e.g. `AC`.
  `exams.bonus_marks` is added to every score, capped at the maximum. Every key
  or policy change regrades all papers.
* **Stamps.** `stamp` blocks are empty dashed boxes (committee / department /
  custom caption) and are ignored by recognition.
* **Data safety.** Before a schema migration the database is copied to
  `backups/uniomr-before-upgrade-v<N>-….sqlite3`; the app also makes one
  automatic backup per day (`backup.auto`, newest 7 kept).

## Answer similarity (copying indication)

`services/similarity.py` compares every pair of papers of the same version
with matrix arithmetic (fast for 1000+ papers): identical wrong answers
(EEIC), both-wrong count, differing answers (D), the chance expectation of
EEIC from each question's distribution of wrong options among all students,
a z score, and the Harpp-Hogan index EEIC/D. Flags: strong (H-H >= 1,
z >= 3.5, EEIC >= 8), check (H-H >= 0.8, z >= 3.5, EEIC >= 6). On simulated
classes (80 students, 50 questions) a student copying 70 % of a weak
student's paper is caught 19/20 times with about one false flag per ten
classes. It is presented as an indication, never proof.

## Answer-key groups, folders and the Remark comparison

* `services/groups.py`: an exam's keys are grouped by `exams.key_by` —
  `version` (A-D, read from the sheet's version field), `stage` (1-4, from the
  matched student's stage in the student list, Arabic ordinals or digits) or
  `shift` (M/E, chosen when scans are imported, `scan.import(group=…)`). Group
  ids live where version letters did (answer_keys.version,
  scanned_papers.exam_version, results.exam_version). Switching the grouping
  keeps keys by position (first group's key stays the first group's key).
* `exam_folders` (migration 005) organise exams; deleting a folder keeps its
  exams. Name, folder, year and term changes no longer trigger a regrade.
* `services/remark_compare.py` reads a Remark Office OMR export (xlsx/csv),
  detects the header row and the student-ID / question / score columns
  (overridable), normalises answers (A-E, Arabic letters, 1-5, multiples,
  blanks), matches students by ID and reports answer agreement, identical
  papers, score agreement and every differing question.
