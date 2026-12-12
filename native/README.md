# UniOMR native (C++ / Qt 6)

A from-scratch native rewrite of UniOMR: no web view, no Python.

| Part | State |
|---|---|
| `core/` – own-sheet reader (markers, perspective warp, illumination, bubble fill, classify, IDs) | ported; **24/24** pages identical to the Python engine on the test corpus |
| `cli/` – `uniomr_cli layout.json img...` prints JSON lines | done |
| `core/` – SQLite layer with the Python engine's migrations (same file opens in both), students (+ Excel/CSV import), exams, answer keys, enrolment, folders | done (phase 1); verified against the Python engine and a real 778-row student file |
| `app/` – Qt 6 shell: scan, **students** and **exams** pages (settings, answer-key editor, enrolment) | other pages are placeholders |
| Not ported yet | reference/imported sheets (ORB+ECC), QR decode, PDF input, grading/results/export, templates/designer, exam creation from a template, installer |

Build: `cmake -S native -B native/build -G Ninja && cmake --build native/build`
(needs Qt 6.4+, OpenCV 4.6+, nlohmann-json). Dev run: `UniOMR layout.json scan*.png`.
