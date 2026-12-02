"""In-app updates from the project's GitHub Releases.

The only network access UniOMR makes, and only when the user opens the
Updates page or leaves "check automatically" switched on: the release list
from the public GitHub API, or, when that fails (GitHub's per-hour limit for
unauthenticated calls is shared by everyone behind the same provider address),
from the public releases feed. Downloads are verified against the
release's ``SHA256SUMS.txt`` before the installer may run. Running the
installer and closing the app is done by the desktop shell (Rust).
"""

from __future__ import annotations

import hashlib
import html
import json
import re
import socket
import ssl
import threading
import time
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Any

from .. import __version__
from .base import ServiceError

# The source repository is private; installers and release notes are
# published to this public repository, which is what installed copies read.
REPO = "iraqi-man1/UniOMR-releases"
API = f"https://api.github.com/repos/{REPO}/releases?per_page=30"
# GitHub's release list can lag behind for a long time after a release is
# published, while /releases/latest is current; the check reads both.
API_LATEST = f"https://api.github.com/repos/{REPO}/releases/latest"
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
    if body.startswith("## ✨"):  # the release page's "What's new" heading
        body = body.split("\n", 1)[1].strip() if "\n" in body else ""
    # Releases before v0.6.0 carry only the generic install text.
    return "" if body.startswith("UniOMR — offline") else body


FEED = f"https://github.com/{REPO}/releases.atom"
RAW_CHANGELOG = f"https://raw.githubusercontent.com/{REPO}/{{tag}}/CHANGELOG.md"
DOWNLOAD = f"https://github.com/{REPO}/releases/download/v{{v}}/{{name}}"
CACHE_SECONDS = 600


def _ssl_context() -> ssl.SSLContext:
    """The system's trusted certificates plus Mozilla's bundle (certifi):
    a frozen Python on some Windows machines lacks the root that GitHub's
    certificate chains to. Verification is never switched off."""
    ctx = ssl.create_default_context()
    try:
        import certifi

        ctx.load_verify_locations(certifi.where())
    except (ImportError, OSError, ssl.SSLError):
        pass
    return ctx


def _open(url: str, accept: str = "application/vnd.github+json", timeout: float = TIMEOUT):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": accept})
    return urllib.request.urlopen(req, timeout=timeout, context=_ssl_context())  # noqa: S310 - fixed https URLs


def _get(url: str, accept: str = "application/vnd.github+json") -> bytes:
    with _open(url, accept) as r:
        return r.read()


def explain(exc: BaseException) -> tuple[str, str]:
    """(code, plain-language reason) for a failed request."""
    if isinstance(exc, urllib.error.HTTPError):
        if exc.code in (403, 429) and (exc.headers.get("X-RateLimit-Remaining") == "0" or exc.code == 429):
            return "rate_limited", "GitHub's limit of update checks from this internet connection was reached; it resets within an hour"
        return "http_error", f"GitHub answered with an error (HTTP {exc.code})"
    reason = getattr(exc, "reason", exc)
    if isinstance(reason, ssl.SSLCertVerificationError) or isinstance(exc, ssl.SSLCertVerificationError):
        return "certificate", ("The secure connection to GitHub could not be verified. Check that the computer's date and time are "
                               "correct; antivirus 'HTTPS scanning' can also cause this")
    if isinstance(reason, ssl.SSLError):
        return "tls", "The secure connection to GitHub failed (a firewall, proxy or antivirus may be interfering)"
    if isinstance(reason, socket.gaierror):
        return "dns", "The name github.com could not be resolved: no internet connection, or DNS is blocked"
    if isinstance(reason, (TimeoutError, socket.timeout)) or isinstance(exc, (TimeoutError, socket.timeout)):
        return "timeout", "GitHub did not answer in time (slow or filtered connection)"
    if isinstance(reason, (ConnectionRefusedError, ConnectionResetError)):
        return "blocked", "The connection to GitHub was refused or reset (firewall or proxy)"
    return "offline", f"Cannot reach GitHub ({type(reason).__name__}: {reason})"


def _html_to_text(html_text: str) -> str:
    t = re.split(r"<hr\s*/?>", html_text, maxsplit=1)[0]
    t = re.sub(r"<li>\s*", "- ", t)
    t = re.sub(r"<(strong|b)>(.*?)</\1>", r"**\2**", t, flags=re.S)
    t = re.sub(r"<h\d[^>]*>", "### ", t)
    t = re.sub(r"<br\s*/?>|</p>|</li>|</h\d>", "\n", t)
    t = html.unescape(re.sub(r"<[^>]+>", "", t))
    return "\n".join(line.strip() for line in t.splitlines() if line.strip())


def changelog_sections(text: str) -> dict[str, str]:
    out, cur, buf = {}, None, []
    for line in text.splitlines():
        m = re.match(r"^## v(\d+\.\d+\.\d+)\s*$", line.strip())
        if m:
            if cur:
                out[cur] = "\n".join(buf).strip()
            cur, buf = m.group(1), []
        elif cur:
            buf.append(line)
    if cur:
        out[cur] = "\n".join(buf).strip()
    return out


def _release(version: str, name: str, date: str | None, notes: str, url: str, installer: dict | None) -> dict:
    current = parse_version(__version__)
    return {"version": version, "name": name or f"v{version}", "date": date, "notes": notes, "url": url,
            "newer": parse_version(version) > current, "current": parse_version(version) == current, "installer": installer}


def _from_api(rel: dict) -> dict | None:
    if not isinstance(rel, dict) or rel.get("draft") or rel.get("prerelease") or not rel.get("tag_name"):
        return None
    version = str(rel.get("tag_name") or "").lstrip("v")
    assets = rel.get("assets") or []
    exe = next((a for a in assets if str(a.get("name", "")).lower().endswith("-setup.exe")), None)
    sums = next((a for a in assets if a.get("name") == "SHA256SUMS.txt"), None)
    return _release(version, rel.get("name"), rel.get("published_at"), release_notes(rel.get("body") or ""), rel.get("html_url"),
                    {"name": exe["name"], "size": exe.get("size"), "url": exe["browser_download_url"],
                     "sha_url": sums["browser_download_url"] if sums else None} if exe else None)


def releases_from_api() -> list[dict]:
    data = json.loads(_get(API))
    out = [r for r in (_from_api(x) for x in (data if isinstance(data, list) else [])) if r]
    try:  # the list may not show the newest releases yet
        latest = _from_api(json.loads(_get(API_LATEST)))
        if latest and all(r["version"] != latest["version"] for r in out):
            out.append(latest)
    except (urllib.error.URLError, OSError, ValueError):
        pass
    return out


def releases_from_feed() -> list[dict]:
    """Fallback without the API (no per-hour limit): the public releases Atom
    feed, the CHANGELOG of the newest release, and the fixed download links
    CI publishes (UniOMR_<v>_x64-setup.exe + SHA256SUMS.txt)."""
    root = ET.fromstring(_get(FEED, "application/atom+xml"))
    ns = {"a": "http://www.w3.org/2005/Atom"}
    out = []
    for e in root.findall("a:entry", ns):
        link = e.find("a:link", ns)
        url = link.get("href") if link is not None else ""
        tag = url.rsplit("/", 1)[-1] if "/releases/tag/" in url else (e.findtext("a:id", "", ns).rsplit("/", 1)[-1])
        if not re.fullmatch(r"v?\d+\.\d+\.\d+", tag or ""):
            continue
        version = tag.lstrip("v")
        name = f"UniOMR_{version}_x64-setup.exe"
        notes = release_notes(_html_to_text(e.findtext("a:content", "", ns)))
        out.append(_release(version, e.findtext("a:title", "", ns), e.findtext("a:updated", None, ns), notes, url,
                            {"name": name, "size": None, "url": DOWNLOAD.format(v=version, name=name),
                             "sha_url": DOWNLOAD.format(v=version, name="SHA256SUMS.txt")}))
    if out:
        newest = max(out, key=lambda r: parse_version(r["version"]))
        try:  # richer notes from the newest release's CHANGELOG.md
            sections = changelog_sections(_get(RAW_CHANGELOG.format(tag=f"v{newest['version']}"), "text/plain").decode("utf-8", "replace"))
            for r in out:
                if r["version"] in sections:
                    r["notes"] = sections[r["version"]]
        except (urllib.error.URLError, OSError, ValueError):
            pass
    return out


class UpdatesMixin:
    dirs: Any
    _update_state: dict | None = None
    _update_cache: tuple[float, dict] | None = None

    def updates_check(self, force: bool = False, source: str = "") -> dict:
        """Release list: GitHub API first, then the releases feed. The result
        is cached for 10 minutes (GitHub limits unauthenticated API calls per
        internet connection, often shared by many customers of a provider)."""
        errors = []
        releases = None
        sources = (("api", releases_from_api), ("feed", releases_from_feed))
        if source in ("api", "feed"):  # diagnostics / CI: one source only, never cached
            sources, force = tuple(x for x in sources if x[0] == source), True
        if not force and self._update_cache and time.time() - self._update_cache[0] < CACHE_SECONDS:
            return self._update_cache[1]
        for source, fn in sources:
            try:
                releases = fn()
                break
            except (urllib.error.URLError, OSError, ValueError, ET.ParseError) as exc:
                code, reason = explain(exc) if not isinstance(exc, (ValueError, ET.ParseError)) else ("invalid", "Unexpected reply from GitHub")
                errors.append({"source": source, "code": code, "reason": reason, "detail": f"{type(exc).__name__}: {exc}"[:300]})
        if releases is None:
            self.db.log("warning", "updates", "Update check failed", {"errors": errors})  # type: ignore[attr-defined]
            # The most informative reason: the API's (rate limit, certificate) unless the feed says more.
            main = next((e for e in errors if e["code"] not in ("offline", "http_error")), errors[0])
            raise ServiceError(main["code"], main["reason"], {"errors": errors, "releases_page": f"https://github.com/{REPO}/releases"})
        releases.sort(key=lambda r: parse_version(r["version"]), reverse=True)
        latest = releases[0] if releases else None
        out = {"current": __version__, "latest": latest["version"] if latest else None,
               "update_available": bool(latest and latest["newer"]), "releases": releases,
               "source": source, "releases_page": f"https://github.com/{REPO}/releases"}
        if len(sources) > 1:
            self._update_cache = (time.time(), out)
        return out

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
                with _open(inst["url"], "application/octet-stream", timeout=60) as r, open(part, "wb") as f:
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
            except (urllib.error.URLError, OSError) as exc:
                state.update(state="failed", error=explain(exc)[1])
            except Exception as exc:  # noqa: BLE001 - reported to the UI
                state.update(state="failed", error=f"Download failed: {exc}")

        threading.Thread(target=work, name="update-download", daemon=True).start()
        return dict(state)

    def updates_status(self) -> dict:
        return dict(self._update_state or {"state": "idle"})
