"""In-app updates from the project's GitHub Releases.

The only network access UniOMR makes, and only when the user opens the
Updates page or leaves "check automatically" switched on: one request to the
public GitHub API for the release list. Downloads are verified against the
release's ``SHA256SUMS.txt`` before the installer may run. Running the
installer and closing the app is done by the desktop shell (Rust).
"""

from __future__ import annotations

import hashlib
import json
import re
import threading
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

from .. import __version__
from .base import ServiceError

REPO = "iraqi-man1/ROO-ENG"
API = f"https://api.github.com/repos/{REPO}/releases?per_page=30"
UA = "UniOMR-updater"
TIMEOUT = 15


def parse_version(v: str) -> tuple[int, ...]:
    nums = re.findall(r"\d+", v or "")[:3]
    return tuple(int(x) for x in nums) + (0,) * (3 - len(nums))


def release_notes(body: str) -> str:
    """The changelog part of a release description (above the install notes)."""
    body = (body or "").replace("\r\n", "\n")
    for marker in ("<!-- install -->", "\n---\n"):
        if marker in body:
            body = body.split(marker, 1)[0]
    body = body.strip()
    # Releases before v0.6.0 carry only the generic install text.
    return "" if body.startswith("UniOMR — offline") else body


def _get(url: str, accept: str = "application/vnd.github+json") -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": accept})
    with urllib.request.urlopen(req, timeout=TIMEOUT) as r:  # noqa: S310 - fixed https URLs
        return r.read()


class UpdatesMixin:
    dirs: Any
    _update_state: dict | None = None

    def updates_check(self) -> dict:
        try:
            data = json.loads(_get(API))
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            raise ServiceError("offline", "Cannot reach GitHub; check the internet connection and try again") from exc
        except ValueError as exc:
            raise ServiceError("invalid", "Unexpected reply from GitHub") from exc
        current = parse_version(__version__)
        releases = []
        for rel in data if isinstance(data, list) else []:
            if rel.get("draft") or rel.get("prerelease"):
                continue
            version = str(rel.get("tag_name") or "").lstrip("v")
            assets = rel.get("assets") or []
            exe = next((a for a in assets if str(a.get("name", "")).lower().endswith("-setup.exe")), None)
            sums = next((a for a in assets if a.get("name") == "SHA256SUMS.txt"), None)
            releases.append({
                "version": version,
                "name": rel.get("name") or f"v{version}",
                "date": rel.get("published_at"),
                "notes": release_notes(rel.get("body") or ""),
                "url": rel.get("html_url"),
                "newer": parse_version(version) > current,
                "current": parse_version(version) == current,
                "installer": {"name": exe["name"], "size": exe.get("size"), "url": exe["browser_download_url"],
                              "sha_url": sums["browser_download_url"] if sums else None} if exe else None,
            })
        releases.sort(key=lambda r: parse_version(r["version"]), reverse=True)
        latest = releases[0] if releases else None
        return {"current": __version__, "latest": latest["version"] if latest else None,
                "update_available": bool(latest and latest["newer"]), "releases": releases}

    # ------------------------------------------------------------ download
    def _updates_dir(self) -> Path:
        p = Path(self.dirs.root) / "updates"
        p.mkdir(parents=True, exist_ok=True)
        return p

    def updates_download(self, version: str) -> dict:
        st = self._update_state
        if st and st.get("state") in ("downloading", "verifying"):
            return dict(st)
        rel = next((r for r in self.updates_check()["releases"] if r["version"] == version), None)
        if not rel or not rel["installer"]:
            raise ServiceError("not_found", "This version has no Windows installer")
        inst = rel["installer"]
        if not re.fullmatch(r"[\w.\-]+\.exe", inst["name"]):
            raise ServiceError("invalid", "Unexpected installer file name")
        target = self._updates_dir() / inst["name"]
        state = {"state": "downloading", "version": version, "received": 0, "total": inst.get("size") or 0, "path": None, "error": None}
        self._update_state = state

        def work():
            try:
                expected = None
                if inst["sha_url"]:
                    for line in _get(inst["sha_url"], "application/octet-stream").decode("utf-8", "replace").splitlines():
                        parts = line.split()
                        if len(parts) == 2 and parts[1].lstrip("*") == inst["name"]:
                            expected = parts[0].lower()
                if not expected:
                    raise ServiceError("invalid", "The release has no checksum for the installer")
                part = target.with_suffix(".part")
                h = hashlib.sha256()
                req = urllib.request.Request(inst["url"], headers={"User-Agent": UA, "Accept": "application/octet-stream"})
                with urllib.request.urlopen(req, timeout=TIMEOUT) as r, open(part, "wb") as f:  # noqa: S310
                    state["total"] = int(r.headers.get("Content-Length") or state["total"] or 0)
                    while chunk := r.read(256 * 1024):
                        f.write(chunk)
                        h.update(chunk)
                        state["received"] += len(chunk)
                state["state"] = "verifying"
                if h.hexdigest() != expected:
                    part.unlink(missing_ok=True)
                    raise ServiceError("invalid", "The download is damaged (checksum mismatch); try again")
                part.replace(target)
                state.update(state="ready", path=str(target))
            except ServiceError as exc:
                state.update(state="failed", error=str(exc))
            except Exception as exc:  # noqa: BLE001 - reported to the UI
                state.update(state="failed", error=f"Download failed: {exc}")

        threading.Thread(target=work, name="update-download", daemon=True).start()
        return dict(state)

    def updates_status(self) -> dict:
        return dict(self._update_state or {"state": "idle"})
