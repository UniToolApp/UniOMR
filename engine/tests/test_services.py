"""Service / RPC layer tests against a temporary data directory."""

import base64
import io
import json
import subprocess
import sys
from pathlib import Path

import pytest
from PIL import Image

from uniomr.paths import DataDirs
from uniomr.rpc.server import Dispatcher
from uniomr.services.app import ServiceError, Services


@pytest.fixture()
def svc(tmp_path):
    return Services(DataDirs(tmp_path / "data"))


def call(svc, method, **params):
    resp = Dispatcher(svc).handle({"id": 1, "method": method, "params": params})
    assert resp["id"] == 1
    return resp


def test_profile_validation_and_save(svc):
    r = call(svc, "profile.save", profile={"university_name": ""})
    assert r["error"]["code"] == "validation" and "university_name" in r["error"]["data"]
    r = call(svc, "profile.save", profile={"university_name": "جامعة بغداد", "college_name": "Engineering"})
    assert r["result"]["university_name"] == "جامعة بغداد"
    assert call(svc, "profile.get")["result"]["college_name"] == "Engineering"


def test_logo_upload_png_and_reject_garbage(svc):
    buf = io.BytesIO()
    Image.new("RGBA", (300, 200), (0, 80, 160, 255)).save(buf, "PNG")
    r = call(svc, "profile.set_logo", data_base64=base64.b64encode(buf.getvalue()).decode(), filename="x.png")
    assert r["result"]["has_logo"] and r["result"]["logo_data_url"].startswith("data:image/png;base64,")
    bad = call(svc, "profile.set_logo", data_base64=base64.b64encode(b"not an image").decode())
    assert bad["error"]["code"] == "invalid"
    assert call(svc, "profile.clear_logo")["result"]["has_logo"] is False


def test_template_crud_and_duplicates(svc):
    t = call(svc, "templates.create", name="Midterm 50Q", question_count=50, options=4)["result"]
    assert t["question_count"] == 50 and t["error_count"] == 0
    assert call(svc, "templates.create", name="Midterm 50Q")["error"]["code"] == "duplicate"
    d = t["design"]
    d["header"]["exam_title"] = "Physics"
    u = call(svc, "templates.update", id=t["id"], design=d)["result"]
    assert u["design"]["header"]["exam_title"] == "Physics"
    dup = call(svc, "templates.duplicate", id=t["id"])["result"]
    assert dup["name"] == "Midterm 50Q (copy)"
    assert len(call(svc, "templates.list")["result"]) == 2
    call(svc, "templates.delete", id=dup["id"])
    assert len(call(svc, "templates.list")["result"]) == 1


def test_export_locks_layout_and_numbers_serials(svc, tmp_path):
    call(svc, "profile.save", profile={"university_name": "Test University"})
    t = call(svc, "templates.create", name="Final", question_count=30, options=5)["result"]
    a = call(svc, "sheets.export", template_id=t["id"], copies=3, numbered=True)["result"]
    assert (a["serial_start"], a["serial_end"]) == (1, 3)
    b = call(svc, "sheets.export", template_id=t["id"], copies=2, numbered=True, out_path=str(tmp_path / "out" / "final"))["result"]
    assert (b["serial_start"], b["serial_end"]) == (4, 5)
    assert Path(b["path"]).name == "final.pdf" and Path(b["path"]).read_bytes().startswith(b"%PDF")
    layout = json.loads(Path(b["layout_path"]).read_text(encoding="utf-8"))
    assert layout["layout_id"] == a["layout_id"] == t["layout_id"]
    assert call(svc, "layouts.get", layout_id=a["layout_id"])["result"]["question_count"] == 30
    stats = call(svc, "dashboard.stats")["result"]
    assert stats["sheets_printed"] == 5 and stats["layouts"] == 1


def test_export_refuses_broken_design(svc):
    t = call(svc, "templates.create", name="Broken")["result"]
    d = t["design"]
    next(b for b in d["blocks"] if b["type"] == "answers")["x"] = -20
    call(svc, "templates.update", id=t["id"], design=d)
    r = call(svc, "sheets.export", template_id=t["id"])
    assert r["error"]["code"] == "design_errors"


def test_designer_preview_and_self_test(svc):
    d = call(svc, "designer.default_design", question_count=20, options=4)["result"]
    p = call(svc, "designer.preview", design=d, dpi=60)["result"]
    assert base64.b64decode(p["png_base64"]).startswith(b"\x89PNG")
    st = call(svc, "designer.self_test", design=d)["result"]
    assert st["passed"], st


def test_backup_and_restore(svc, tmp_path):
    call(svc, "profile.save", profile={"university_name": "Before"})
    bk = call(svc, "backup.create")["result"]
    call(svc, "profile.save", profile={"university_name": "After"})
    assert call(svc, "backup.restore", path=bk["path"])["result"]["restored"]
    assert call(svc, "profile.get")["result"]["university_name"] == "Before"
    junk = tmp_path / "junk.sqlite3"
    junk.write_bytes(b"nope")
    assert "error" in call(svc, "backup.restore", path=str(junk))


def test_unknown_method_and_bad_params(svc):
    assert call(svc, "nope.nothing")["error"]["code"] == "unknown_method"
    assert call(svc, "templates.get", bogus=1)["error"]["code"] == "bad_params"


def test_stdio_protocol(tmp_path):
    proc = subprocess.run(
        [sys.executable, "-m", "uniomr", "--stdio", "--data-dir", str(tmp_path / "d")],
        input='{"id": 7, "method": "system.info"}\nnot json\n',
        capture_output=True, text=True, timeout=60, cwd=Path(__file__).resolve().parents[1],
    )
    lines = [json.loads(l) for l in proc.stdout.strip().splitlines()]
    assert lines[0] == {"event": "ready"}
    # Requests are answered concurrently: match replies by id, not by order.
    by_id = {l.get("id"): l for l in lines[1:]}
    assert by_id[7]["result"]["offline"] is True
    assert by_id[None]["error"]["code"] == "parse_error"


def test_concurrent_calls_are_serialised(svc):
    """PDFium is not thread-safe; the dev HTTP bridge serves requests on
    threads, so the dispatcher must serialise them (regression: SIGTRAP)."""
    import threading

    disp = Dispatcher(svc)
    design = svc.designer_default_design(question_count=20)
    results = []

    def work():
        results.append(disp.handle({"id": 1, "method": "designer.preview", "params": {"design": design, "dpi": 60}}))

    threads = [threading.Thread(target=work) for _ in range(8)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert len(results) == 8 and all("result" in r for r in results)
