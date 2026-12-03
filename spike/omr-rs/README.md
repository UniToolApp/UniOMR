# Rust reader spike

Is it practical to move the engine from Python to Rust without changing how
sheets are read? This spike answers the riskiest part of that question first:
the sheet reader (`engine/uniomr/omr/reader.py`) on the same OpenCV, built
for Windows.

What it covers: UniOMR's own sheets (corner markers): loading, marker search
and orientation, perspective alignment, lighting normalisation, per-block
offset refinement, bubble sampling, answer/ID/version classification and the
QR code. Imported sheets (blank-reference alignment with ORB/RANSAC) and PDF
input are not part of it yet.

How it is checked (`.github/workflows/rust-spike.yml`, Windows and Linux):

1. `build_opencv.py` builds OpenCV 5.1.0 like the engine's
   `opencv-python-headless` wheel (Intel IPP, `ALGO_HINT_ACCURATE`), with only
   the modules the reader needs; statically on Windows.
2. `golden.py` renders sheets, marks and degrades them with the engine's
   synthetic-scan generator (rotation, 90/180/270 turns, perspective, lighting,
   noise, JPEG, photocopy, 150-300 dpi, stretch; pencil, pen, light, erasures,
   multiple and partial marks, blank sheets) and records what the Python
   reader returns for each file.
3. `omr-read` reads the same files with the Rust port.
4. `compare.py` compares every field. Any difference in a decision (answers,
   flags, IDs, version, QR, review state) fails the run; differences in numbers
   alone are reported with the largest one.
