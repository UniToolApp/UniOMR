"""Per-sheet calibration (light pencil), erasure recognition, ID suggestions,
rescan duplicates, learning from review and item statistics."""

import numpy as np
import pytest

import uniomr.testing.synth as S
from uniomr.design.arrange import default_design
from uniomr.omr.reader import read_sheet
from uniomr.testing.synth import MarkSpec, make_scan


@pytest.fixture(scope="module")
def design():
    return default_design(50, 4)


ANS = {q: "ABCD"[(q * 7) % 4] for q in range(1, 51)}


def _silent_wrong(r, spec):
    return [a["question"] for a in r["answers"] if not a["needs_review"] and a["detected"] != spec.answers.get(a["question"], "")]


def test_light_pencil_is_read_not_left_blank(design):
    spec = MarkSpec(answers=ANS, style="light")
    img, layout = make_scan(design, spec, dpi=200, seed=4)
    r = read_sheet(img, layout)
    assert _silent_wrong(r, spec) == []
    assert sum(a["detected"] != "" for a in r["answers"]) == 50
    assert r["calibration"]["lenient"]


def test_blank_sheet_stays_blank_with_lenient_pass(design):
    img, layout = make_scan(design, MarkSpec(), dpi=200, seed=2)
    r = read_sheet(img, layout)
    assert all(a["detected"] == "" for a in r["answers"])


def test_erasures_next_to_full_marks_are_ignored(design, monkeypatch):
    orig = S.apply_marks

    def marks(img, layout, spec, dpi, seed=0):
        out = orig(img, layout, spec, dpi, seed)
        s, rng = dpi / 25.4, np.random.default_rng(1)
        qb = {q["question"]: q for q in layout["answers"]}
        for q in range(1, 21):  # a half-erased earlier answer beside the new one
            o = qb[q]["options"][("ABCD".index(ANS[q]) + 1) % 4]
            S._blob(out, o["cx"] * s, o["cy"] * s, o["r"] * s, 150, 0.9, rng)
        return out

    monkeypatch.setattr(S, "apply_marks", marks)
    spec = MarkSpec(answers=ANS)
    img, layout = make_scan(design, spec, dpi=200, seed=4)
    r = read_sheet(img, layout)
    assert _silent_wrong(r, spec) == []
    notes = [a.get("note") for a in r["answers"][:20]]
    assert notes.count("erasure_ignored") >= 18
    assert not any(a["needs_review"] for a in r["answers"])


# ------------------------------------------------------------------ services
import base64  # noqa: E402
import json  # noqa: E402
import urllib.request  # noqa: E402

import cv2  # noqa: E402

from uniomr.paths import DataDirs  # noqa: E402
from uniomr.rpc.server import Dispatcher  # noqa: E402
from uniomr.services.app import Services  # noqa: E402


def call(svc, method, **params):
    r = Dispatcher(svc).handle({"id": 1, "method": method, "params": params})
    assert "error" not in r, r["error"]
    return r["result"]


def png(img):
    return {"name": "x.png", "data_base64": base64.b64encode(cv2.imencode(".png", img)[1].tobytes()).decode()}


KEY = "ABCDABCDABCDABCDABCD"


@pytest.fixture()
def env(tmp_path):
    svc = Services(DataDirs(tmp_path))
    tpl = call(svc, "templates.create", name="G", question_count=20, options=4)
    exam = call(svc, "exams.create", name="E", template_id=tpl["id"])
    call(svc, "exams.set_key", id=exam["id"], answers={str(i + 1): KEY[i] for i in range(20)})
    for num, name in (("20240011", "علي"), ("20240522", "زينب"), ("20247733", "حسن")):
        call(svc, "students.save", student={"student_number": num, "full_name": name})
    call(svc, "exams.enrol", id=exam["id"], all_students=True)
    design = json.loads(svc.db.scalar("SELECT design_json FROM sheet_layouts WHERE layout_id = ?", (exam["layout_id"],)))
    return svc, exam, design


def _read(svc, exam, design, spec, seed=0, **kw):
    img, _ = make_scan(design, spec, dpi=200, seed=seed, **kw)
    pid = call(svc, "scan.import", exam_id=exam["id"], files=[png(img)])["added"][0]
    return call(svc, "scan.process", paper_id=pid)["paper"]


def test_student_number_one_digit_off_is_suggested(env):
    svc, exam, design = env
    p = _read(svc, exam, design, MarkSpec(answers={1: "A"}, ids={"student_id": "20240523"}))  # 20240522 with one digit misread
    assert "student_unknown" in p["flags"]
    sug = p["diagnostics"]["id_suggestion"]
    assert sug["student_number"] == "20240522" and sug["reason"] == "one_digit"
    assert call(svc, "scan.accept_suggestions", exam_id=exam["id"])["accepted"] == 1
    assert call(svc, "scan.paper", paper_id=p["id"], include_image=False)["paper"]["full_name"] == "زينب"


def test_far_number_gets_no_suggestion(env):
    svc, exam, design = env
    p = _read(svc, exam, design, MarkSpec(answers={1: "A"}, ids={"student_id": "99990000"}))
    assert p["diagnostics"]["id_suggestion"] is None


def test_same_sheet_scanned_twice_is_flagged(env):
    svc, exam, design = env
    spec = MarkSpec(answers={i + 1: KEY[i] for i in range(20)}, ids={"student_id": "20240011"})
    first = _read(svc, exam, design, spec, seed=1)
    again = _read(svc, exam, design, spec, seed=1, rotate_deg=1.0)  # the same paper, fed again slightly turned
    assert "duplicate_scan" not in first["flags"]
    assert "duplicate_scan" in again["flags"] and again["diagnostics"]["duplicate_of"] == first["id"]
    other = _read(svc, exam, design, MarkSpec(answers={i + 1: KEY[i] for i in range(20)}, ids={"student_id": "20247733"}), seed=7)
    assert "duplicate_scan" not in other["flags"]  # same answers, another student


def test_learns_threshold_from_review(env):
    svc, exam, design = env
    assert call(svc, "omr.learned", exam_id=exam["id"])["active"] is False
    # The reviewer keeps choosing marks of about 0.3 darkness over ones of about 0.05.
    for k in range(7):
        p = _read(svc, exam, design, MarkSpec(answers={1: "A"}, ids={"student_id": "20240011"}), seed=20 + k)
        svc.db.execute("UPDATE recognized_answers SET flag = 'ambiguous', fill_ratios_json = ? WHERE paper_id = ? AND question_no = 2",
                       (json.dumps([0.31 + k / 100, 0.04, 0.06, 0.05]), p["id"]))
        call(svc, "scan.review", paper_id=p["id"], answers={"2": "A"}, approve=False)
    L = call(svc, "omr.learned", exam_id=exam["id"])
    assert L["active"] and L["samples"] == 7 and 0.15 < L["filled_threshold"] < 0.3
    assert svc._exam_params(svc._exam_row(exam["id"])).filled_threshold == L["filled_threshold"]
    off = call(svc, "omr.learned_set", exam_id=exam["id"], active=False)
    assert off["active"] is False and svc._exam_params(svc._exam_row(exam["id"])).filled_threshold == 0.42


def test_reliability_and_distractors(env):
    svc, exam, design = env
    rng = np.random.default_rng(3)
    for k in range(12):
        ability = k / 11
        ans = {i + 1: (KEY[i] if rng.random() < 0.2 + 0.75 * ability else ("D" if i == 0 else "ABCD"[(("ABCD".index(KEY[i])) + 1) % 4]))
               for i in range(20)}
        _read(svc, exam, design, MarkSpec(answers=ans), seed=40 + k)
    call(svc, "exams.grade", id=exam["id"], include_review=True)
    rel = call(svc, "results.summary", exam_id=exam["id"])["reliability"]
    assert rel and 0.5 < rel["kr20"] <= 1 and rel["items"] == 20
    q1 = call(svc, "results.questions", exam_id=exam["id"])[0]
    kinds = {o["letter"]: o["distractor"] for o in q1["options"]}
    assert kinds["A"] is None and kinds["C"] == "dead"


def test_phone_upload_arrives_as_scan(env):
    svc, exam, design = env
    st = call(svc, "mobile.start", exam_id=exam["id"], port=0)
    try:
        assert st["active"] and st["qr_svg"].startswith("<svg")
        base = f"http://127.0.0.1:{st['port']}/m/{st['url'].rsplit('/', 1)[1]}"
        page = urllib.request.urlopen(base).read().decode()
        assert "صوّر" in page and "E" in page
        img, _ = make_scan(design, MarkSpec(answers={1: "A"}), dpi=150)
        body = cv2.imencode(".jpg", img)[1].tobytes()
        r = json.loads(urllib.request.urlopen(urllib.request.Request(base + "/up?name=p1.jpg", data=body, method="POST")).read())
        assert r["ok"] and r["added"] == 1 and r["count"] == 1
        # A photo without the sheet is turned back at once (retake), unless sent anyway.
        blank = cv2.imencode(".jpg", np.full((1600, 1200), 235, np.uint8))[1].tobytes()
        r = json.loads(urllib.request.urlopen(urllib.request.Request(base + "/up?name=x.jpg", data=blank, method="POST")).read())
        assert not r["ok"] and r["issue"] == "no_sheet" and r["count"] == 1
        assert "IBM" not in page and urllib.request.urlopen(base + "/font/r").read()[:4] in (b"\x00\x01\x00\x00", b"true", b"OTTO")
        with pytest.raises(urllib.error.HTTPError):
            urllib.request.urlopen(f"http://127.0.0.1:{st['port']}/m/wrong-token")
        s2 = call(svc, "mobile.status")
        assert s2["count"] == 1 and s2["received"][0]["thumb"]
        assert len(call(svc, "scan.list", exam_id=exam["id"])) == 1
    finally:
        call(svc, "mobile.stop")
