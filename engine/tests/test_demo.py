"""The built-in example exam reads and grades on a fresh installation."""

import time

from uniomr.paths import DataDirs
from uniomr.rpc.server import Dispatcher
from uniomr.services.app import Services


def test_demo_exam_end_to_end(tmp_path):
    d = Dispatcher(Services(DataDirs(tmp_path)))

    def call(m, **p):
        r = d.handle({"id": 1, "method": m, "params": p})
        assert "error" not in r, r["error"]
        return r["result"]

    call("profile.save", profile={"university_name": "جامعة تجريبية", "college": "كلية العلوم"})
    demo = call("demo.create")
    assert len(demo["files"]) == 24 and demo["questions"] == 30
    key = call("scan.read_key", exam_id=demo["exam_id"], file={"path": demo["key_file"]})
    assert all(a["answer"] for a in key["answers"])
    call("scan.import", exam_id=demo["exam_id"], files=[{"path": f} for f in demo["files"]])
    for p in call("scan.list", exam_id=demo["exam_id"]):
        call("scan.process", paper_id=p["id"])
    papers = call("scan.list", exam_id=demo["exam_id"])
    assert not [p for p in papers if p["status"] == "failed"], papers
    review = [p for p in papers if p["status"] == "needs_review"]
    # Two papers need a person: the unknown student ID and the faint, unclear mark
    # (unclear marks are asked about by default, never decided silently).
    assert len(review) == 2, [(p.get("original_name"), p["status"]) for p in papers]
    g = call("exams.grade", id=demo["exam_id"], include_review=True)
    assert g["graded"] == 24 and g["mean"] is not None
