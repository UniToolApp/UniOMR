"""Score curves, key-suspect detection, per-student ZIP and the class presentation PDF."""

import io
import zipfile

import pytest

from uniomr.paths import DataDirs
from uniomr.rpc.server import Dispatcher
from uniomr.services.app import Services
from uniomr.services.curve import clean_curve, curve_pct


def test_curve_math():
    assert curve_pct(40, {"kind": "add", "value": 5}, 80, 50) == 45
    assert curve_pct(98, {"kind": "add", "value": 5}, 98, 50) == 100
    assert curve_pct(40, {"kind": "top", "target": 100}, 80, 50) == 50
    assert curve_pct(49, {"kind": "sqrt"}, 80, 50) == 70
    assert curve_pct(46, {"kind": "pass_floor", "within": 5}, 80, 50) == 50
    assert curve_pct(44, {"kind": "pass_floor", "within": 5}, 80, 50) == 44
    assert clean_curve({"kind": "none"}) is None


@pytest.fixture(scope="module")
def graded(tmp_path_factory):
    d = Dispatcher(Services(DataDirs(tmp_path_factory.mktemp("c"))))

    def call(m, **p):
        r = d.handle({"id": 1, "method": m, "params": p})
        assert "error" not in r, r["error"]
        return r["result"]

    demo = call("demo.create")
    call("scan.read_key", exam_id=demo["exam_id"], file={"path": demo["key_file"]})
    call("scan.import", exam_id=demo["exam_id"], files=[{"path": f} for f in demo["files"]])
    for p in call("scan.list", exam_id=demo["exam_id"]):
        call("scan.process", paper_id=p["id"])
    call("exams.grade", id=demo["exam_id"], include_review=True)
    return call, demo["exam_id"]


def test_curve_preview_and_apply(graded):
    call, ex = graded
    before = call("results.summary", exam_id=ex)
    assert before["box"]["min"] <= before["box"]["median"] <= before["box"]["max"]
    pv = call("results.curve_preview", exam_id=ex, curve={"kind": "add", "value": 10})
    assert pv["after"]["mean"] >= pv["before"]["mean"]
    assert all(s["after"] >= s["before"] for s in pv["students"])
    after = call("results.curve_set", exam_id=ex, curve={"kind": "top", "target": 100})
    assert after["highest"] == 100 and after["curve"]["kind"] == "top"
    # preview still starts from the raw scores
    pv2 = call("results.curve_preview", exam_id=ex, curve=None)
    assert pv2["before"]["mean"] == before["mean"]
    off = call("results.curve_set", exam_id=ex, curve=None)
    assert off["mean"] == before["mean"] and off["curve"] is None


def test_key_suspect(graded):
    call, ex = graded
    key = call("exams.get_key", id=ex)
    q = key["questions"][0]
    right = q["correct"]
    wrong = next(L for L in "ABCD" if L != right)
    call("exams.set_key", id=ex, answers={str(q["question"]): wrong})
    sus = call("results.key_suspects", exam_id=ex)
    assert any(s["question"] == q["question"] and s["letter"] == right for s in sus), sus
    call("exams.set_key", id=ex, answers={str(q["question"]): right})
    assert not any(s["question"] == q["question"] for s in call("results.key_suspects", exam_id=ex))


def test_students_zip_and_presentation(graded):
    call, ex = graded
    z = call("reports.students_zip", exam_id=ex, lang="ar", return_data=True)
    import base64
    names = zipfile.ZipFile(io.BytesIO(base64.b64decode(z["data_base64"]))).namelist()
    assert len(names) == 24 and all(n.endswith(".pdf") for n in names)
    for lang in ("ar", "en"):
        p = call("reports.pdf", exam_id=ex, kind="presentation", lang=lang, return_data=True)
        assert p["bytes"] > 2000
