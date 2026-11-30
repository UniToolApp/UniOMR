"""Layout compiler and designer arrangement tests."""

import pytest

from uniomr.design.arrange import arrange, autofit_answers, default_design
from uniomr.design.compiler import compile_layout, has_errors
from uniomr.design.model import QUESTION_COUNT_PRESETS, normalize_design


@pytest.mark.parametrize("count", QUESTION_COUNT_PRESETS)
@pytest.mark.parametrize("options", [2, 3, 4, 5])
@pytest.mark.parametrize("position", ["top", "bottom", "left", "right"])
def test_portrait_presets_compile_without_errors(count, options, position):
    design, notes = arrange(default_design(count, options), position)
    layout, issues = compile_layout(design)
    assert not has_errors(issues), [i for i in issues if i["level"] == "error"]
    assert layout["question_count"] == count
    assert [q["question"] for q in layout["answers"]] == list(range(1, count + 1))
    assert all(len(q["options"]) == options for q in layout["answers"])


def test_bubbles_never_overlap_and_stay_on_page():
    design = default_design(200, 5)
    layout, _ = compile_layout(design)
    W, H = layout["page"]["width"], layout["page"]["height"]
    pts = [(o["cx"], o["cy"], o["r"]) for q in layout["answers"] for o in q["options"]]
    pts += [(o["cx"], o["cy"], o["r"]) for f in layout["id_fields"] for c in f["columns"] for o in c["options"]]
    for x, y, r in pts:
        assert r <= x <= W - r and r <= y <= H - r
    pts.sort()
    for i, (x, y, r) in enumerate(pts):
        for x2, y2, r2 in pts[i + 1 : i + 12]:
            assert ((x - x2) ** 2 + (y - y2) ** 2) ** 0.5 >= r + r2 + 0.79


def test_layout_id_is_deterministic_and_geometry_sensitive():
    d = default_design(30, 4)
    a, _ = compile_layout(d)
    b, _ = compile_layout(d)
    assert a["layout_id"] == b["layout_id"]
    d2 = normalize_design(d)
    ans = next(x for x in d2["blocks"] if x["type"] == "answers")
    ans["x"] += 0.5
    c, _ = compile_layout(d2)
    assert c["layout_id"] != a["layout_id"]
    # Header text is not geometry: changing it keeps the layout id.
    d3 = normalize_design(d)
    d3["header"]["exam_title"] = "Changed"
    assert compile_layout(d3)[0]["layout_id"] == a["layout_id"]


def test_validation_catches_overlap_margin_and_small_bubbles():
    d = default_design(20, 4)
    ans = next(x for x in d["blocks"] if x["type"] == "answers")
    grid = next(x for x in d["blocks"] if x["type"] == "id_grid")
    ans["x"], ans["y"] = grid["x"], grid["y"]
    codes = {i["code"] for i in compile_layout(d)[1]}
    assert "overlap" in codes
    ans["x"] = 1
    codes = {i["code"] for i in compile_layout(d)[1]}
    assert "outside_content" in codes
    ans["bubble_d"] = 2.0
    assert "bubble_too_small" in {i["code"] for i in compile_layout(d)[1]}


def test_rtl_answers_put_numbers_on_the_right():
    d = default_design(10, 4)
    ans = next(x for x in d["blocks"] if x["type"] == "answers")
    ans["label_set"] = "arabic"
    layout, _ = compile_layout(d)
    q = layout["answers"][0]
    xs = [o["cx"] for o in q["options"]]
    assert xs == sorted(xs, reverse=True)  # option 0 right-most
    assert q["number_anchor"][0] > xs[0]
    assert q["options"][0]["label"] == "أ"


def test_autofit_prefers_larger_bubbles():
    block = normalize_design({"blocks": [{"type": "answers", "question_count": 40, "options": 4}]})["blocks"][0]
    small = autofit_answers(block, 100, 120)
    large = autofit_answers(block, 180, 220)
    assert small and large and large["bubble_d"] >= small["bubble_d"]
    assert autofit_answers(dict(block, question_count=300), 40, 40) is None


def test_normalize_clamps_garbage():
    d = normalize_design({"page": {"margin": "x"}, "blocks": [{"type": "answers", "options": 99, "bubble_d": -4}, {"type": "nope"}, "junk"]})
    assert d["page"]["margin"] == 15
    assert len(d["blocks"]) == 1
    assert d["blocks"][0]["options"] == 5 and d["blocks"][0]["bubble_d"] == 2.0
