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


def test_stage_and_shift_key_groups(svc):
    from uniomr.services.groups import stage_group
    from uniomr.testing.synth import MarkSpec
    from test_workflow import png_b64

    assert [stage_group(s) for s in ("المرحلة الثالثة", "3", "٢", "First year", "الأولى", "")] == ["3", "3", "2", "1", "1", None]
    tpl = call(svc, "templates.create", name="S", question_count=10, options=4)
    exam = call(svc, "exams.create", name="Stages", template_id=tpl["id"], key_by="stage", versions=2)
    call(svc, "exams.grade", id=exam["id"], include_review=False)  # grade as sheets are read (old flow)
    assert exam["version_letters"] == ["1", "2"] and exam["key_by"] == "stage"
    k1, k2 = "ABCDABCDAB", "DCBADCBADC"
    call(svc, "exams.set_key", id=exam["id"], version="1", answers={str(i + 1): k1[i] for i in range(10)})
    call(svc, "exams.set_key", id=exam["id"], version="2", answers={str(i + 1): k2[i] for i in range(10)})
    call(svc, "students.save", student={"student_number": "11", "full_name": "First", "stage": "المرحلة الأولى"})
    call(svc, "students.save", student={"student_number": "22", "full_name": "Second", "stage": "الثانية"})
    import json
    design = json.loads(svc.db.scalar("SELECT design_json FROM sheet_layouts WHERE id = ?", (svc._exam_row(exam["id"])["layout_ref"],)))
    pids = []
    for sid, key, seed in (("11", k1, 1), ("22", k2, 2)):
        img, _ = make_scan(design, MarkSpec(answers={i + 1: key[i] for i in range(10)}, ids={"student_id": sid.rjust(8, "0")}), dpi=150, seed=seed)
        pids.append(call(svc, "scan.import", exam_id=exam["id"], files=[{"name": f"{sid}.png", "data_base64": png_b64(img)}])["added"][0])
    papers = [call(svc, "scan.process", paper_id=p)["paper"] for p in pids]
    assert [p["exam_version"] for p in papers] == ["1", "2"]
    res = {r["full_name"]: r for r in call(svc, "results.list", exam_id=exam["id"])}
    assert res["First"]["correct"] == 10 and res["Second"]["correct"] == 10

    # Shift: chosen at import; switching an exam from versions to shifts keeps the first key.
    ex2 = call(svc, "exams.create", name="Shifts", template_id=tpl["id"], key_by="shift", versions=2)
    call(svc, "exams.grade", id=ex2["id"], include_review=False)  # grade as sheets are read (old flow)
    assert ex2["version_letters"] == ["M", "E"]
    call(svc, "exams.set_key", id=ex2["id"], version="E", answers={str(i + 1): k2[i] for i in range(10)})
    img, _ = make_scan(design, MarkSpec(answers={i + 1: k2[i] for i in range(10)}, ids={"student_id": "00000022"}), dpi=150, seed=3)
    pid = call(svc, "scan.import", exam_id=ex2["id"], files=[{"name": "e.png", "data_base64": png_b64(img)}], group="E")["added"][0]
    p = call(svc, "scan.process", paper_id=pid)["paper"]
    assert p["exam_version"] == "E" and "version_missing" not in p["flags"]
    ex3 = call(svc, "exams.create", name="Switch", template_id=tpl["id"])
    call(svc, "exams.set_key", id=ex3["id"], answers={"1": "C"})
    ex3 = call(svc, "exams.update", id=ex3["id"], key_by="stage", versions=3)
    k = call(svc, "exams.get_key", id=ex3["id"], version="1")
    assert ex3["version_letters"] == ["1", "2", "3"] and k["questions"][0]["correct"] == "C"


def test_exam_folders(svc):
    tpl = call(svc, "templates.create", name="F", question_count=5)
    f = call(svc, "folders.save", name="امتحانات الميد")
    e = call(svc, "exams.create", name="Mid 1", template_id=tpl["id"], folder_id=f["id"])
    assert e["folder_id"] == f["id"]
    assert call(svc, "folders.list")[0]["exams"] == 1
    call(svc, "folders.save", id=f["id"], name="Midterms")
    assert call(svc, "folders.list")[0]["name"] == "Midterms"
    e = call(svc, "exams.update", id=e["id"], folder_id=None)
    assert e["folder_id"] is None
    call(svc, "exams.update", id=e["id"], folder_id=f["id"])
    assert call(svc, "folders.delete", id=f["id"])["exams_moved_out"] == 1
    assert call(svc, "exams.get", id=e["id"])["folder_id"] is None
    from test_workflow import err
    assert err(svc, "folders.save", name="  ")["code"] == "validation"
