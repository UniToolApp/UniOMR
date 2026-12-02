# PyInstaller spec for the UniOMR engine (one-folder build, shipped as a Tauri resource).
# Build:  pyinstaller --noconfirm --clean engine/uniomr-engine.spec
import os
import sys
from pathlib import Path

from PyInstaller.utils.hooks import collect_data_files, collect_dynamic_libs, collect_submodules

root = Path(SPECPATH)
datas = [
    (str(root / "uniomr" / "assets" / "fonts"), "uniomr/assets/fonts"),
    (str(root / "uniomr" / "assets" / "remark_styles.xml"), "uniomr/assets"),
]
datas += [(str(p), "uniomr/db") for p in (root / "uniomr" / "db").glob("[0-9][0-9][0-9]_*.sql")]
datas += collect_data_files("reportlab")
binaries = collect_dynamic_libs("pypdfium2_raw")

# Windows: ship the Microsoft C++ runtime next to the engine ("app-local"
# deployment allowed by the Visual C++ redistributable licence) so it runs on
# clean PCs without the VC++ redistributable installed (OpenCV/NumPy need it).
if sys.platform == "win32":
    sys32 = Path(os.environ.get("SystemRoot", r"C:\Windows")) / "System32"
    for dll in ("vcruntime140.dll", "vcruntime140_1.dll", "msvcp140.dll", "msvcp140_1.dll",
                "msvcp140_2.dll", "concrt140.dll", "vcomp140.dll"):
        if (sys32 / dll).exists():
            binaries.append((str(sys32 / dll), "."))

a = Analysis(
    [str(root / "run_engine.py")],
    pathex=[str(root)],
    binaries=binaries,
    datas=datas,
    # reportlab.graphics.barcode imports its symbologies dynamically.
    hiddenimports=collect_submodules("reportlab.graphics.barcode") + ["pypdfium2_raw", "certifi"],
    excludes=["tkinter", "matplotlib", "IPython", "pytest", "lxml"],  # openpyxl works without lxml
)
pyz = PYZ(a.pure)
# One-folder build: nothing is unpacked at start-up (a one-file build extracts
# ~110 MB to a temp folder on every launch, which is slow, especially with
# antivirus scanning). The folder is shipped as a Tauri resource.
exe = EXE(
    pyz, a.scripts, [],
    exclude_binaries=True,
    name="uniomr-engine",
    console=True,  # stdio transport; Tauri hides the window
    upx=False,
)
coll = COLLECT(exe, a.binaries, a.datas, name="uniomr-engine", upx=False)
