"""Shared helpers for service modules."""

from __future__ import annotations

import base64
import re
from typing import Any


class ServiceError(Exception):
    def __init__(self, code: str, message: str, data: Any = None) -> None:
        super().__init__(message)
        self.code = code
        self.data = data


def b64(data: bytes) -> str:
    return base64.b64encode(data).decode("ascii")


def unb64(text: str) -> bytes:
    try:
        return base64.b64decode(text.split(",", 1)[-1], validate=False)
    except Exception as exc:  # noqa: BLE001
        raise ServiceError("invalid", "Data is not valid base64") from exc


def safe_filename(name: str) -> str:
    name = re.sub(r"[\\/:*?\"<>|\x00-\x1f]+", "_", str(name)).strip(" .")
    return name[:80] or "file"


def clean_str(v: Any, max_len: int = 200) -> str:
    return str(v if v is not None else "").strip()[:max_len]
