"""Filesystem locations used by the engine.

All data lives on the local machine. The data directory can be overridden with
the ``UNIOMR_DATA_DIR`` environment variable (the desktop shell passes the
platform app-data directory this way).
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

PACKAGE_DIR = Path(__file__).resolve().parent
ASSETS_DIR = PACKAGE_DIR / "assets"
FONTS_DIR = ASSETS_DIR / "fonts"


def default_data_dir() -> Path:
    env = os.environ.get("UNIOMR_DATA_DIR")
    if env:
        return Path(env).expanduser().resolve()
    if sys.platform.startswith("win"):
        base = Path(os.environ.get("APPDATA", Path.home() / "AppData" / "Roaming"))
    elif sys.platform == "darwin":
        base = Path.home() / "Library" / "Application Support"
    else:
        base = Path(os.environ.get("XDG_DATA_HOME", Path.home() / ".local" / "share"))
    return base / "UniOMR"


class DataDirs:
    """Resolved sub-directories of the data directory."""

    def __init__(self, root: Path | None = None) -> None:
        self.root = Path(root) if root else default_data_dir()
        self.db_file = self.root / "uniomr.sqlite3"
        self.assets = self.root / "assets"
        self.exports = self.root / "exports"
        self.backups = self.root / "backups"
        self.logs = self.root / "logs"
        self.scans = self.root / "scans"

    def ensure(self) -> "DataDirs":
        for d in (self.root, self.assets, self.exports, self.backups, self.logs, self.scans):
            d.mkdir(parents=True, exist_ok=True)
        return self
