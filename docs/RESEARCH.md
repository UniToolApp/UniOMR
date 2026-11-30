# Open-source OMR survey and reuse decision

_Survey date: 30 Nov 2026. Licences were verified from the sources named below.
Re-verify the licence file at the exact commit or version before you vendor any
code._

## Candidates

| Project | What it is | Licence | Stack | Fit for UniOMR |
|---|---|---|---|---|
| **OMRChecker** (Udayraj123) | Python/OpenCV reader for *existing* sheets, driven by a hand-written `template.json` and optional marker images | MIT per the repository index; older forks say GPL-3.0, and the project was relicensed in 2024 (confirm the LICENSE at the pinned commit) | Python, OpenCV | Good algorithm reference. It is built to infer the geometry of sheets someone else designed (cropping, feature matching, per-field thresholds). UniOMR generates its own sheets, so it knows every bubble's exact geometry and doesn't need most of that machinery. Its template format can't express our ID grids, serials or immutable layout locking. |
| **OMRFlow** (sajidbuet) | Full answer-sheet workflow: template design, scanning, review, scoring | MIT | Python | Closest in scope, but pre-1.0 (`0.1.0-alpha.2`). The authors say operational output still needs checking, and its design and data model are its own. Worth tracking, not a stable base for a university product. |
| **FormScanner** | Desktop OMR for multiple-choice forms | GPL-3.0 | Java/Swing | Copyleft and a different stack. It would force GPL on the whole app and doesn't fit Tauri/React. |
| **Auto Multiple Choice (AMC)** | LaTeX-based exam generation and correction | GPL-2.0-or-later | Perl, LaTeX, Linux-centric | Mature, but built around LaTeX authoring and Linux, so it can't be packaged as a simple Windows installer. Copyleft. |
| Audiveris, oemer, homr | *Optical music recognition* | — | — | Not relevant (same acronym, different problem). |

Sources: OMRChecker (github.com/Udayraj123/OMRChecker, ecosyste.ms index);
OMRFlow (github.com/sajidbuet/OMRFlow wiki); FormScanner (sourceforge.net/projects/formscanner);
AMC (Debian copyright file, launchpad.net/amc).

## Decision

**Build a purpose-made engine on mature libraries; do not fork an existing OMR
application.**

The deciding factor is that UniOMR **generates the sheets it reads**. The
designer emits a machine-readable *layout definition* with the exact
millimetre position of every bubble. The PDF renderer draws from that layout,
and the reader samples from it. That removes the hardest problem the existing
tools solve, which is guessing geometry. What is left (marker detection,
perspective correction, darkness measurement, classification) is a small,
well-understood classical-CV pipeline. Owning it lets us test it end to end
against our own sheets and keep the licence permissive.

Ideas borrowed from OMRChecker and the OMR literature: global-plus-local
thresholding, per-row relative darkness, and flagging instead of guessing.

## Libraries reused (all offline)

| Purpose | Library | Licence |
|---|---|---|
| Image processing / CV | OpenCV (`opencv-python-headless`) | Apache-2.0 |
| Arrays | NumPy | BSD-3-Clause |
| PDF generation | ReportLab (incl. built-in QR widget) | BSD |
| PDF rasterisation (scan import, previews) | pypdfium2 / PDFium | Apache-2.0 / BSD-3-Clause |
| Arabic shaping | arabic-reshaper | MIT |
| Unicode bidi | python-bidi | LGPL-3.0 (imported as an unmodified library) |
| Images (logo normalisation) | Pillow | MIT-CMU (HPND) |
| Excel (phase 8) | openpyxl | MIT |
| Database | SQLite (Python stdlib `sqlite3`) | Public domain |
| QR decoding | OpenCV `QRCodeDetector` | Apache-2.0 |
| Engine packaging | PyInstaller | GPL-2.0 with bootloader exception (output may be distributed under any licence) |
| Desktop shell | Tauri 2 + plugins (dialog, shell) | MIT / Apache-2.0 |
| UI | React, Tailwind CSS, lucide-react, class-variance-authority, clsx, tailwind-merge | MIT / ISC |
| Font | IBM Plex Sans Arabic (Arabic + Latin) | SIL OFL 1.1 (`engine/uniomr/assets/fonts/OFL.txt`) |

PyMuPDF was rejected for PDF rasterisation because it is AGPL-3.0.
`shadcn/ui` is a copy-in pattern, not a dependency: the primitives in
`app/src/components/ui` follow its conventions (cva variants, `cn()` helper).
Radix UI was left out because native `<dialog>`, `<select>` and ARIA switches
cover the current needs.
