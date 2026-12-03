"""Build the OpenCV the Rust reader links against, matching the engine's
opencv-python-headless wheel (5.1.0, Intel IPP, ALGO_HINT_ACCURATE) and with
only the modules the reader uses.

    python spike/omr-rs/build_opencv.py PREFIX [--shared]

Then ``--env`` prints the OPENCV_* variables the ``opencv`` crate needs:

    python spike/omr-rs/build_opencv.py PREFIX --env >> $GITHUB_ENV
"""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

VERSION = "5.1.0"
MODULES = ["core", "imgproc", "imgcodecs", "features", "flann", "geometry", "objdetect"]
# Link order for static builds: dependents first.
LINK_ORDER = ["objdetect", "features", "flann", "geometry", "imgcodecs", "imgproc", "core"]

FLAGS = [
    "-DCMAKE_BUILD_TYPE=Release",
    "-DBUILD_LIST=" + ",".join(MODULES),
    "-DOPENCV_ALGO_HINT_DEFAULT=ALGO_HINT_ACCURATE",
    "-DWITH_IPP=ON",
    "-DBUILD_TESTS=OFF", "-DBUILD_PERF_TESTS=OFF", "-DBUILD_EXAMPLES=OFF", "-DBUILD_opencv_apps=OFF",
    "-DBUILD_DOCS=OFF", "-DBUILD_JAVA=OFF", "-DBUILD_opencv_python3=OFF", "-DBUILD_opencv_world=OFF",
    "-DWITH_FFMPEG=OFF", "-DWITH_GTK=OFF", "-DWITH_QT=OFF", "-DWITH_WIN32UI=OFF", "-DWITH_OPENCL=OFF",
    "-DWITH_ITT=OFF", "-DWITH_PROTOBUF=OFF", "-DWITH_OPENEXR=OFF", "-DWITH_WEBP=OFF", "-DWITH_OPENJPEG=OFF",
    "-DWITH_JASPER=OFF", "-DWITH_EIGEN=OFF", "-DWITH_LAPACK=OFF", "-DWITH_AVIF=OFF", "-DWITH_JPEGXL=OFF",
    "-DWITH_DSHOW=OFF", "-DWITH_MSMF=OFF", "-DWITH_OBSENSOR=OFF", "-DWITH_VTK=OFF", "-DWITH_GSTREAMER=OFF",
    "-DWITH_1394=OFF", "-DWITH_V4L=OFF",
    "-DBUILD_ZLIB=ON", "-DBUILD_PNG=ON", "-DBUILD_JPEG=ON", "-DBUILD_TIFF=ON",
    "-DBUILD_WITH_STATIC_CRT=OFF",  # /MD, like Rust's default MSVC target
    "-DOPENCV_GENERATE_PKGCONFIG=ON",
    "-DCPU_BASELINE=SSE3",
]


def run(cmd: list[str], cwd: Path | None = None) -> None:
    print("+", " ".join(cmd), flush=True)
    subprocess.run(cmd, cwd=cwd, check=True)


def build(prefix: Path, shared: bool) -> None:
    work = prefix.parent / "opencv-work"
    src = work / "src"
    if not src.exists():
        work.mkdir(parents=True, exist_ok=True)
        run(["git", "clone", "--depth", "1", "--branch", VERSION, "https://github.com/opencv/opencv", str(src)])
    bld = work / "build"
    gen = ["-G", "Visual Studio 17 2022", "-A", "x64"] if os.name == "nt" else ["-G", "Ninja"]
    run(["cmake", "-S", str(src), "-B", str(bld), *gen, *FLAGS, f"-DBUILD_SHARED_LIBS={'ON' if shared else 'OFF'}",
         f"-DCMAKE_INSTALL_PREFIX={prefix}"])
    run(["cmake", "--build", str(bld), "--config", "Release", "--parallel", str(os.cpu_count() or 2)])
    run(["cmake", "--install", str(bld), "--config", "Release"])


def env(prefix: Path) -> None:
    libs = [p for p in prefix.rglob("*") if p.suffix in (".lib", ".a", ".so") and p.is_file()]
    inc = prefix / "include" / "opencv5" if (prefix / "include" / "opencv5").exists() else prefix / "include"
    dirs = sorted({str(p.parent) for p in libs})

    def stem(p: Path) -> str:
        s = p.name.split(".")[0]
        return s[3:] if s.startswith("lib") and p.suffix != ".lib" else s

    kind = "dylib" if any(p.suffix == ".so" for p in libs) else "static"
    if kind == "dylib":  # third-party code is inside the shared libraries
        libs = [p for p in libs if p.suffix == ".so" and p.name.startswith("libopencv_")]
    names = {stem(p): p for p in libs}
    ordered = []
    for m in LINK_ORDER:
        ordered += [n for n in names if n.startswith(f"opencv_{m}")]
    ordered += sorted(n for n in names if not n.startswith("opencv_"))
    link = [f"{kind}={n}" for n in ordered]
    if os.name == "nt":
        link += ["user32", "ole32", "advapi32", "comdlg32", "gdi32"]
    else:
        link += ["dl", "m", "pthread"]
    print(f"OPENCV_INCLUDE_PATHS={inc}")
    print(f"OPENCV_LINK_PATHS={','.join(dirs)}")
    print(f"OPENCV_LINK_LIBS={','.join(link)}")
    print("OPENCV_DISABLE_PROBES=pkg_config,cmake,vcpkg_cmake,vcpkg")
    if kind == "dylib":
        print(f"LD_LIBRARY_PATH={':'.join(dirs)}")


if __name__ == "__main__":
    prefix = Path(sys.argv[1]).resolve()
    if "--env" in sys.argv:
        env(prefix)
    else:
        build(prefix, "--shared" in sys.argv)
