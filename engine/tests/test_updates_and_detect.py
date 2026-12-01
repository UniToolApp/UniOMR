"""In-app updates (GitHub API mocked), automatic ID digits and automatic
bubble counting for regions drawn on existing sheets."""

import hashlib
import io
import json
import time

import pytest

from uniomr import __version__
from uniomr.paths import DataDirs
from uniomr.services import updates as U
from uniomr.services.app import Services
from uniomr.testing.synth import make_foreign_sheet

from test_imported_sheet import call, err, png


def _bump(v: str) -> str:
    a, b, c = U.parse_version(v)
    return f"{a}.{b + 1}.0"


@pytest.fixture
def svc(tmp_path):
    return Services(DataDirs(tmp_path / "d"))


def fake_github(monkeypatch, installer: bytes, good_sum: bool = True):
    new = _bump(__version__)
    name = f"UniOMR_{new}_x64-setup.exe"
    digest = hashlib.sha256(installer if good_sum else b"other").hexdigest()
    releases = [
        {"tag_name": f"v{new}", "name": f"UniOMR v{new}", "published_at": "2026-12-01T10:00:00Z", "html_url": "https://x/new",
         "body": "- **New:** things\n\n<!-- install -->\n---\nInstall text", "draft": False, "prerelease": False,
         "assets": [{"name": name, "size": len(installer), "browser_download_url": "https://dl/exe"},
                    {"name": "SHA256SUMS.txt", "browser_download_url": "https://dl/sums"}]},
        {"tag_name": f"v{__version__}", "name": "current", "published_at": "2026-11-01T10:00:00Z", "html_url": "https://x/cur",
         "body": "UniOMR — offline university OMR answer sheets.\n\n---\nأ", "draft": False, "prerelease": False, "assets": []},
        {"tag_name": "v9.9.9", "name": "draft", "draft": True, "prerelease": False, "assets": [], "body": ""},
    ]

    def get(url, accept=""):
        if url == U.API:
            return json.dumps(releases).encode()
        if url == "https://dl/sums":
            return f"{digest}  {name}\n{'0' * 64}  other.msi\n".encode()
        raise AssertionError(url)

    class Resp(io.BytesIO):
        headers = {"Content-Length": str(len(installer))}

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

    monkeypatch.setattr(U, "_get", get)
    monkeypatch.setattr(U.urllib.request, "urlopen", lambda req, timeout=0: Resp(installer))
    return new, name


def wait_done(svc):
    for _ in range(200):
        st = call(svc, "updates.status")
        if st["state"] in ("ready", "failed"):
            return st
        time.sleep(0.02)
    raise AssertionError("download did not finish")


def test_update_check_lists_releases(svc, monkeypatch):
    new, _ = fake_github(monkeypatch, b"MZ" + b"x" * 5000)
    r = call(svc, "updates.check")
    assert r["current"] == __version__ and r["latest"] == new and r["update_available"]
    assert [x["version"] for x in r["releases"]] == [new, __version__]  # drafts hidden
    assert r["releases"][0]["notes"] == "- **New:** things" and r["releases"][0]["newer"]
    assert r["releases"][1]["notes"] == "" and r["releases"][1]["current"]


def test_update_download_is_verified(svc, monkeypatch, tmp_path):
    data = b"MZ" + b"x" * 300_000
    new, name = fake_github(monkeypatch, data)
    st = call(svc, "updates.download", version=new)
    assert st["state"] in ("downloading", "ready")
    st = wait_done(svc)
    assert st["state"] == "ready" and st["path"].endswith(name)
    assert open(st["path"], "rb").read() == data


def test_update_download_rejects_bad_checksum(svc, monkeypatch):
    new, _ = fake_github(monkeypatch, b"MZ" + b"y" * 1000, good_sum=False)
    call(svc, "updates.download", version=new)
    st = wait_done(svc)
    assert st["state"] == "failed" and "checksum" in st["error"]


def test_update_check_offline(svc, monkeypatch):
    def boom(url, accept=""):
        raise U.urllib.error.URLError("no network")
    monkeypatch.setattr(U, "_get", boom)
    assert err(svc, "updates.check")["code"] == "offline"


def test_id_digits_follow_the_student_list(svc):
    assert call(svc, "students.id_length")["digits"] is None
    d = call(svc, "designer.default_design")
    assert next(b for b in d["blocks"] if b["type"] == "id_grid")["digits"] == 8
    for n in ("202301", "202302", "20230"):
        call(svc, "students.save", student={"student_number": n, "full_name": f"S {n}"})
    info = call(svc, "students.id_length")
    assert info["digits"] == 6 and info["students"] == 3
    d = call(svc, "designer.default_design")
    assert next(b for b in d["blocks"] if b["type"] == "id_grid")["digits"] == 6
    off = call(svc, "designer.toggle", design=d, element="student_id", on=False)["design"]
    on = call(svc, "designer.toggle", design=off, element="student_id", on=True)["design"]
    assert next(b for b in on["blocks"] if b["type"] == "id_grid")["digits"] == 6


def test_detect_region_counts_printed_bubbles(svc):
    blank, design = make_foreign_sheet(200, uneven=True)
    tpl = call(svc, "templates.import_sheet", name="Old", file=png(blank, "blank.png"))
    d = tpl["design"]
    # Drawn roughly, with default counts (10 questions, 8 digits).
    d["regions"] = [
        {"id": "a1", "type": "answers", "x": 28, "y": 58, "w": 23, "h": 136},
        {"id": "id1", "type": "id_grid", "x": 147.5, "y": 57, "w": 33, "h": 60},  # covers 6 of the 8 printed columns
        {"id": "hdr", "type": "answers", "x": 20, "y": 10, "w": 100, "h": 30},  # header text, no bubbles
    ]
    r = call(svc, "designer.detect_region", design=d, region_id="a1")
    assert r["patch"] == {"orientation": "rows", "count": 20, "options": 4}
    r = call(svc, "designer.detect_region", design=d, region_id="id1")
    assert r["patch"] == {"digits": 6}
    r = call(svc, "designer.detect_region", design=d, region_id="hdr")
    assert r["patch"] == {} and r["detected"] is None
