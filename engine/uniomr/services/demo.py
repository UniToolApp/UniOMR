"""A ready-made example exam for trying the app in a minute.

Creates a template and an examination on *this* installation (so the sheets
carry this university's header and layout code), a short student list, the
answer key, and a folder of realistic filled-in scans that the user then
imports like real ones: most are clean, a few need a human (two marks, a faint
mark, an unknown student ID)."""

from __future__ import annotations

import base64
import json
from datetime import datetime

import cv2
import numpy as np

from ..design.imported import normalize_any
from ..pdf.renderer import render_pdf
from ..testing.synth import MarkSpec, apply_marks, degrade, rasterise

_FIRST = ["أحمد", "محمد", "علي", "حسين", "زينب", "فاطمة", "مريم", "يوسف", "سارة", "عمر", "نور", "حسن",
          "رقية", "كرار", "آية", "مصطفى", "هدى", "عباس", "رسل", "سجاد", "تبارك", "مرتضى", "زهراء", "إبراهيم"]
_LAST = ["الجبوري", "العبيدي", "الربيعي", "الساعدي", "الخفاجي", "التميمي", "الزبيدي", "الموسوي", "الدليمي", "الشمري"]

DEMO_STUDENTS = 24
DEMO_QUESTIONS = 30


class DemoMixin:
    def demo_create(self) -> dict:
        rng = np.random.default_rng(2026)
        stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
        tpl = self.templates_create(name=f"نموذج تجريبي — {DEMO_QUESTIONS} سؤال ({stamp[-6:]})",  # type: ignore[attr-defined]
                                    question_count=DEMO_QUESTIONS, options=4)
        exam = self.exams_create(name=f"امتحان تجريبي ({stamp[-6:]})", template_id=tpl["id"], marks_per_question=1)  # type: ignore[attr-defined]
        lay = self.db.one("SELECT * FROM sheet_layouts WHERE id = (SELECT layout_ref FROM exams WHERE id = ?)", (exam["id"],))  # type: ignore[attr-defined]
        design = normalize_any(json.loads(lay["design_json"]))
        design["header"]["exam_title"] = design["header"]["exam_title"] or exam["name"]
        pdf, layout = render_pdf(design, self.profile_get(include_logo=False), self._logo_path(), 1, 0)  # type: ignore[attr-defined]
        dpi = 200
        blank = rasterise(pdf, dpi)
        digits = layout["id_fields"][0]["digits"] if layout["id_fields"] else 4

        key = {q["question"]: "ABCD"[int(rng.integers(4))] for q in layout["answers"]}
        self.exams_set_key(id=exam["id"], answers={str(q): a for q, a in key.items()})  # type: ignore[attr-defined]

        ids = [str(2026000 + 101 + i)[-digits:].zfill(digits) for i in range(DEMO_STUDENTS)]
        names = [f"{_FIRST[i % len(_FIRST)]} {_FIRST[(i * 7 + 3) % len(_FIRST)]} {_LAST[i % len(_LAST)]}" for i in range(DEMO_STUDENTS)]
        csv = "student_id,name\n" + "".join(f"{s},{n}\n" for s, n in zip(ids, names))
        self.students_import(filename="demo.csv", data_base64=base64.b64encode(csv.encode("utf-8")).decode(),  # type: ignore[attr-defined]
                             mode="commit", update_existing=True, enrol_exam_id=exam["id"])

        out = self.dirs.exports / f"demo-{stamp}"  # type: ignore[attr-defined]
        out.mkdir(parents=True, exist_ok=True)

        def save(name: str, spec: MarkSpec, seed: int, **deg) -> str:
            img = degrade(apply_marks(blank, layout, spec, dpi, seed), seed=seed, **deg)
            path = out / name
            ok, buf = cv2.imencode(".png", img)
            path.write_bytes(buf.tobytes())
            return str(path)

        key_file = save("00-model-answers.png", MarkSpec(answers=dict(key)), 1)
        files = []
        for i, sid in enumerate(ids):
            ability = float(rng.uniform(0.35, 0.97))
            ans = {}
            for q, a in key.items():
                r = rng.random()
                if r < 0.04:
                    continue  # left blank
                ans[q] = a if rng.random() < ability else "ABCD"[(("ABCD".index(a)) + int(rng.integers(1, 4))) % 4]
            spec = MarkSpec(answers=ans, ids={"student_id": sid})
            if i == 3:  # two answers to one question
                q = list(key)[4]; spec.answers[q] = "".join(sorted({key[q], "ABCD"[("ABCD".index(key[q]) + 1) % 4]}))
            if i == 7:  # a faint mark the reader can't be sure about
                q = list(key)[9]; spec.answers.pop(q, None); spec.faint[q] = key[q]
            if i == 11:  # a student ID that isn't on the list
                spec.ids["student_id"] = "9" * digits
            deg = {"rotate_deg": float(rng.uniform(-1.2, 1.2)), "noise": 4.0, "gradient": 0.06}
            if i == 15:  # scanned upside down
                deg["rotate_deg"] = 180.0
            files.append(save(f"sheet-{i + 1:02d}.png", spec, 100 + i, **deg))
        self.db.log("info", "demo", "Example exam created", {"exam": exam["id"], "folder": str(out)})  # type: ignore[attr-defined]
        return {"exam_id": exam["id"], "template_id": tpl["id"], "folder": str(out), "key_file": key_file,
                "files": files, "students": DEMO_STUDENTS, "questions": len(key)}
