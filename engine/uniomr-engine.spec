# PyInstaller spec for the UniOMR engine sidecar (one-file executable).
# Build:  pyinstaller --noconfirm --clean engine/uniomr-engine.spec
from pathlib import Path

from PyInstaller.utils.hooks import collect_data_files, collect_dynamic_libs, collect_submodules

root = Path(SPECPATH)
datas = [
    (str(root / "uniomr" / "assets" / "fonts"), "uniomr/assets/fonts"),
]
datas += [(str(p), "uniomr/db") for p in (root / "uniomr" / "db").glob("[0-9][0-9][0-9]_*.sql")]
datas += collect_data_files("reportlab")
binaries = collect_dynamic_libs("pypdfium2_raw")

a = Analysis(
    [str(root / "run_engine.py")],
    pathex=[str(root)],
    binaries=binaries,
    datas=datas,
    # reportlab.graphics.barcode imports its symbologies dynamically.
    hiddenimports=collect_submodules("reportlab.graphics.barcode") + ["pypdfium2_raw"],
    excludes=["tkinter", "matplotlib", "IPython", "pytest", "lxml"],  # openpyxl works without lxml
)
pyz = PYZ(a.pure)
exe = EXE(
    pyz, a.scripts, a.binaries, a.datas, [],
    name="uniomr-engine",
    console=True,  # stdio transport; Tauri hides the window
    upx=False,
)
