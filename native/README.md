# UniOMR native (C++ / Qt 6)

A from-scratch native rewrite of UniOMR: no web view, no Python.

| Part | State |
|---|---|
| `core/` – own-sheet reader (markers, perspective warp, illumination, bubble fill, classify, IDs) | ported; **24/24** pages identical to the Python engine on the test corpus |
| `cli/` – `uniomr_cli layout.json img...` prints JSON lines | done |
| `app/` – Qt 6 shell (RTL Arabic, design-system colours, sidebar, scan page reading on all cores) | first page only; the other pages are placeholders |
| Not ported yet | reference/imported sheets (ORB+ECC), QR decode, PDF input, exams/students/results/templates/designer/grading/export pages, installer |

Build: `cmake -S native -B native/build -G Ninja && cmake --build native/build`
(needs Qt 6.4+, OpenCV 4.6+, nlohmann-json). Dev run: `UniOMR layout.json scan*.png`.
