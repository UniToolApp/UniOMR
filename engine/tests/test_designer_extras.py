"""True/false sections, section titles, locked elements, filled preview and
the exam archive (academic year / term)."""

import base64

import pytest

from uniomr.design.arrange import arrange, default_design
from uniomr.design.compiler import compile_layout
from uniomr.design.model import new_block_id, normalize_design
from uniomr.omr.reader import read_sheet
from uniomr.paths import DataDirs
from uniomr.services.app import Services
from uniomr.testing.synth import make_scan, random_spec

from test_workflow import call


def two_sections(lang="ar"):
    d = default_design(50, 4, language=lang)
    a = next(b for b in d["blocks"] if b["type"] == "answers")
    a.update(question_start=21, question_count=30, title="القسم الثاني: اختيار من متعدد")
    d["blocks"].append({"id": new_block_id("answers"), "type": "answers", "question_start": 1, "question_count": 20,
                        "label_set": "truefalse_ar", "title": "القسم الأول: صح أو خطأ"})
    return arrange(d, "top")


def test_true_false_section_is_two_options_and_reads():
    d, notes = two_sections()
    assert notes == []
    layout, issues = compile_layout(d)
    assert not [i for i in issues if i["level"] == "error"]
    tf = [q for q in layout["answers"] if q["question"] <= 20]
    assert all(len(q["options"]) == 2 and [o["label"] for o in q["options"]] == ["ص", "خ"] for q in tf)
    blocks = {b["title"] for b in layout["answer_blocks"] if b.get("title")}
    assert blocks == {"القسم الأول: صح أو خطأ", "القسم الثاني: اختيار من متعدد"}
    # Same bubble size in both sections; sections stacked, not merged.
    secs = [b for b in d["blocks"] if b["type"] == "answers"]
    assert len(secs) == 2 and len({b["bubble_d"] for b in secs}) == 1
    spec = random_spec(layout, seed=4)
    img, _ = make_scan(d, spec, dpi=150, seed=4, rotate_deg=1)
    r = read_sheet(img, layout)
    assert [a["question"] for a in r["answers"] if a["detected"] != spec.answers.get(a["question"], "")] == []


def test_options_forced_to_two_for_true_false():
    d = normalize_design({"blocks": [{"type": "answers", "label_set": "truefalse_en", "options": 5}]})
    assert d["blocks"][0]["options"] == 2


def test_plain_blocks_still_merge():
    d = default_design(40, 4)
    a = next(b for b in d["blocks"] if b["type"] == "answers")
    a["question_count"] = 20
    d["blocks"].append({**a, "id": new_block_id("answers"), "question_start": 21})
    out, notes = arrange(d, "top")
    assert len([b for b in out["blocks"] if b["type"] == "answers"]) == 1 and notes


def test_locked_flag_kept_and_layout_unchanged():
    d = default_design(30, 4)
    layout_a, _ = compile_layout(d)
    d["blocks"][0]["locked"] = True
    nd = normalize_design(d)
    assert nd["blocks"][0]["locked"] is True
    assert compile_layout(nd)[0]["layout_id"] == layout_a["layout_id"]


@pytest.fixture
def svc(tmp_path):
    return Services(DataDirs(tmp_path / "d"))


def test_filled_preview(svc):
    d, _ = two_sections()
    r = call(svc, "designer.preview_filled", design=d)
    assert base64.b64decode(r["png_base64"])[:8] == b"\x89PNG\r\n\x1a\n"
    assert r["questions"] == 50 and 40 <= r["answered"] <= 50


def test_archive_year_and_term(svc):
    tpl = call(svc, "templates.create", name="T", question_count=10)
    a = call(svc, "exams.create", name="A", template_id=tpl["id"], academic_year="2025-2026", term="first")
    call(svc, "exams.create", name="B", template_id=tpl["id"], academic_year="2026-2027", term="second")
    assert a["academic_year"] == "2025-2026" and a["term"] == "first"
    call(svc, "exams.update", id=a["id"], status="closed")
    years = call(svc, "exams.years")
    assert years["years"] == ["2026-2027", "2025-2026"]
    assert {(g["academic_year"], g["archived"]) for g in years["groups"]} == {("2025-2026", 1), ("2026-2027", 0)}
    names = [e["name"] for e in call(svc, "exams.list")]
    assert names == ["B", "A"]  # newest year first
    dup = call(svc, "exams.duplicate", id=a["id"])
    assert dup["academic_year"] == "2025-2026"
