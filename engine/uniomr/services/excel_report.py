"""Excel results workbook laid out like the reports of Remark Office OMR.

Sheets, in Remark's order and with its column conventions:

1. Student Grades     - one row per student: ID, name, total score, percent
                        score, grade, rank, correct / incorrect / blank.
2. Student Responses  - the answer key row, then each student's response to
                        every question; correct / incorrect / blank / multiple
                        are colour coded (legend above the table).
3. Item Analysis      - per question: key, points, number and percentage
                        correct, point-biserial, upper-lower discrimination,
                        count and % of each option (key highlighted), blank,
                        multiple, non-distractors.
4. Test Statistics    - graded count, possible points, mean, median, mode,
                        range, standard deviation, variance, KR-20, KR-21,
                        SEM, skewness, kurtosis.
5. Grade Distribution - grade, score range, count, % and cumulative %.

Every sheet starts with a title band (report name, exam, date, generation
time), is right-to-left in Arabic, freezes the header and prints landscape,
fitted to the page width.
"""

from __future__ import annotations

import io
import json
import math
import statistics
from datetime import datetime
from typing import Any

from .grading import effective_answer, score_answer
from .groups import group_ids

L = {
    "grades": ("Student Grades", "درجات الطلاب"),
    "responses": ("Student Responses", "إجابات الطلاب"),
    "items": ("Item Analysis", "تحليل الأسئلة"),
    "stats": ("Test Statistics", "إحصاءات الاختبار"),
    "dist": ("Grade Distribution", "توزيع التقديرات"),
    "exam": ("Exam", "الامتحان"),
    "code": ("Exam code", "رمز الامتحان"),
    "date": ("Exam date", "تاريخ الامتحان"),
    "generated": ("Generated", "تاريخ الإنشاء"),
    "sid": ("Student ID", "الرقم الجامعي"),
    "name": ("Student Name", "اسم الطالب"),
    "dept": ("Department", "القسم"),
    "stage": ("Stage", "المرحلة"),
    "section": ("Section", "الشعبة"),
    "total": ("Total Score", "الدرجة الكلية"),
    "possible": ("Possible", "الدرجة القصوى"),
    "pct": ("Percent Score", "النسبة المئوية"),
    "grade": ("Grade", "التقدير"),
    "rank": ("Rank", "الترتيب"),
    "correct": ("Correct", "صحيحة"),
    "incorrect": ("Incorrect", "خاطئة"),
    "blank": ("Blank", "فارغة"),
    "multiple": ("Multiple", "متعددة"),
    "serial": ("Sheet serial", "رقم الورقة"),
    "key": ("Answer Key", "مفتاح الإجابة"),
    "q": ("Question", "السؤال"),
    "keycol": ("Key", "الإجابة الصحيحة"),
    "points": ("Points", "الدرجة"),
    "n_correct": ("Total Correct", "عدد الصحيحة"),
    "p_correct": ("% Correct", "% الإجابة الصحيحة"),
    "pbis": ("Point Biserial", "معامل الارتباط الثنائي"),
    "disc": ("Discrimination (27%)", "معامل التمييز (27%)"),
    "nondis": ("Non-distractors", "بدائل غير مختارة"),
    "class_avg": ("Class average", "معدل الصف"),
    "version": ("Version", "النموذج"),
    "dropped": ("Cancelled", "ملغى"),
    "everyone": ("Marks for all", "درجة للجميع"),
    "correction": ("Correction", "التصحيح"),
    "bonus": ("Bonus marks for all students", "درجات مضافة لكل الطلاب"),
    "sim": ("Answer Similarity", "تحليل تشابه الإجابات"),
    "groups": ("By Department & Section", "حسب القسم والشعبة"),
    "by_department": ("By department", "حسب القسم"), "by_section": ("By section", "حسب الشعبة"),
    "by_stage": ("By stage", "حسب المرحلة"), "by_exam_version": ("By version", "حسب النموذج"),
    "group": ("Group", "المجموعة"), "mean_pct": ("Average %", "المتوسط %"),
    "sim_note": ("Pairs of papers with unusually many identical WRONG answers. A statistical indication to check the two papers "
                 "and the seating, not proof of copying.",
                 "أزواج أوراق فيها عدد كبير غير طبيعي من الإجابات الخاطئة المتطابقة. هذا مؤشر إحصائي لمراجعة الورقتين وأماكن الجلوس، وليس دليلاً على الغش."),
    "sim_level": ("Level", "الدرجة"),
    "sim_high": ("Strong", "قوي"),
    "sim_check": ("Check", "للمراجعة"),
    "sim_a": ("Student 1", "الطالب الأول"),
    "sim_b": ("Student 2", "الطالب الثاني"),
    "sim_eeic": ("Identical wrong answers", "أخطاء متطابقة"),
    "sim_expected": ("Expected by chance", "المتوقع بالصدفة"),
    "sim_both": ("Both wrong", "خطأ عند الاثنين"),
    "sim_diff": ("Different answers", "إجابات مختلفة"),
    "sim_z": ("z", "z"),
    "sim_hh": ("Harpp-Hogan", "مؤشر Harpp-Hogan"),
    "sim_qs": ("Questions", "الأسئلة"),
    "sim_none": ("No pair of papers is suspiciously similar.", "لا توجد أوراق متشابهة بشكل مريب."),
    "legend": ("Legend:", "دليل الألوان:"),
    "unknown": ("(unidentified)", "(غير معروف)"),
    "s_n": ("Number of graded papers", "عدد الأوراق المصححة"),
    "s_possible": ("Total possible points", "الدرجة القصوى"),
    "s_mean": ("Mean score", "متوسط الدرجات"),
    "s_mean_pct": ("Mean percent score", "متوسط النسبة المئوية"),
    "s_median": ("Median score", "الوسيط"),
    "s_mode": ("Mode", "المنوال"),
    "s_high": ("Highest score", "أعلى درجة"),
    "s_low": ("Lowest score", "أدنى درجة"),
    "s_range": ("Range", "المدى"),
    "s_sd": ("Standard deviation", "الانحراف المعياري"),
    "s_var": ("Variance", "التباين"),
    "s_kr20": ("Kuder-Richardson 20 (reliability)", "معامل الثبات KR-20"),
    "s_kr21": ("Kuder-Richardson 21", "معامل الثبات KR-21"),
    "s_sem": ("Standard error of measurement", "الخطأ المعياري للقياس"),
    "s_skew": ("Skewness", "الالتواء"),
    "s_kurt": ("Kurtosis", "التفلطح"),
    "s_items": ("Number of questions", "عدد الأسئلة"),
    "s_pass": ("Pass rate", "نسبة النجاح"),
    "s_avg_p": ("Average difficulty (% correct)", "متوسط الصعوبة (% صحيحة)"),
    "statistic": ("Statistic", "المؤشر"),
    "value": ("Value", "القيمة"),
    "range": ("Percent range", "مدى النسبة"),
    "count": ("Count", "العدد"),
    "percent": ("Percent", "النسبة"),
    "cum": ("Cumulative %", "النسبة التراكمية"),
}

# Remark-like palette: navy title band, grey headers, soft status fills.
NAVY, HEAD, ZEBRA, BORDER = "1F3864", "D9E1F2", "F5F7FB", "B4BCCB"
FILL = {"correct": "E2F0D9", "incorrect": "F8CBAD", "blank": "EDEDED", "multiple": "FFE699", "key": "FFF2CC", "dropped": "BFBFBF"}
RED = "C00000"


def build_workbook(svc: Any, exam_id: int, lang: str = "ar") -> bytes:
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
    from openpyxl.utils import get_column_letter

    ar = lang == "ar"

    def t(k: str) -> str:
        en, a = L[k]
        return a if ar else en

    exam_row = svc.db.one("SELECT * FROM exams WHERE id = ?", (int(exam_id),))
    exam = svc.exams_get(exam_id)
    rows = svc.results_list(exam_id)
    vletters = group_ids(exam_row)
    multi_v = len(vletters) > 1
    vkeys = {v: svc._key_rows(exam_row["id"], v) for v in vletters}
    lay = svc.db.one("SELECT layout_json FROM sheet_layouts WHERE id = ?", (exam_row["layout_ref"],))
    n_opts = {q["question"]: len(q["options"]) for q in json.loads(lay["layout_json"])["answers"]} if lay else {}
    questions = sorted(n_opts) or sorted({q for k in vkeys.values() for q in k})

    def pver(r) -> str:
        return r.get("exam_version") or vletters[0]

    def kinfo(v: str, q: int) -> dict | None:
        return vkeys.get(v, {}).get(q)

    def qmarks(v: str, q: int) -> float:
        k = kinfo(v, q)
        return float(k["marks"] if k and k["marks"] is not None else exam_row["marks_per_question"])

    # Per-paper answers and outcomes (each paper against its own version's key).
    ids = [r["paper_id"] for r in rows]
    answers: dict[int, dict[int, str]] = {i: {} for i in ids}
    if ids:
        for a in svc.db.all(f"SELECT * FROM recognized_answers WHERE paper_id IN ({','.join('?' * len(ids))})", tuple(ids)):
            answers[a["paper_id"]][a["question_no"]] = effective_answer(a) or ""
    outcome: dict[int, dict[int, str]] = {}
    multiples: dict[int, int] = {}
    for r in rows:
        o = {}
        for q in questions:
            ans = answers[r["paper_id"]].get(q, "")
            k = kinfo(pver(r), q)
            if k is None:
                o[q] = "blank" if not ans else ""
            elif k["policy"] == "dropped":
                o[q] = "dropped"
            else:
                o[q] = score_answer(ans, k["correct"], qmarks(pver(r), q), exam_row, k["policy"])[0]
        outcome[r["paper_id"]] = o
        multiples[r["paper_id"]] = sum(1 for v in o.values() if v == "multiple")

    thin = Side(style="thin", color=BORDER)
    border = Border(left=thin, right=thin, top=thin, bottom=thin)
    center = Alignment(horizontal="center", vertical="center", wrap_text=True)
    start = Alignment(horizontal="right" if ar else "left", vertical="center")
    wb = Workbook()
    first = [True]

    def new_sheet(key: str, ncols: int):
        if first[0]:
            ws = wb.active
            ws.title = t(key)[:31]
            first[0] = False
        else:
            ws = wb.create_sheet(t(key)[:31])
        ws.sheet_view.rightToLeft = ar
        ws.sheet_view.showGridLines = False
        span = max(ncols, 6)
        ws.merge_cells(start_row=1, start_column=1, end_row=1, end_column=span)
        c = ws.cell(1, 1, t(key))
        c.font, c.fill, c.alignment = Font(bold=True, size=15, color="FFFFFF"), PatternFill("solid", fgColor=NAVY), Alignment(horizontal="center", vertical="center")
        ws.row_dimensions[1].height = 28
        info = [f"{t('exam')}: {exam['name']}"]
        if exam.get("exam_code"):
            info.append(f"{t('code')}: {exam['exam_code']}")
        if exam.get("exam_date"):
            info.append(f"{t('date')}: {exam['exam_date']}")
        info.append(f"{t('generated')}: {datetime.now().strftime('%Y-%m-%d %H:%M')}")
        ws.merge_cells(start_row=2, start_column=1, end_row=2, end_column=span)
        c = ws.cell(2, 1, "    |    ".join(info))
        c.font, c.alignment = Font(size=10, color="404040"), Alignment(horizontal="center", vertical="center")
        ws.page_setup.orientation = "landscape"
        ws.page_setup.fitToWidth, ws.page_setup.fitToHeight = 1, 0
        ws.sheet_properties.pageSetUpPr.fitToPage = True
        ws.print_title_rows = "1:4"
        return ws

    def header(ws, row: int, labels: list[str], widths: list[float] | None = None):
        for i, lab in enumerate(labels, start=1):
            c = ws.cell(row, i, lab)
            c.font, c.fill, c.alignment, c.border = Font(bold=True), PatternFill("solid", fgColor=HEAD), center, border
        ws.row_dimensions[row].height = 32
        for i, w in enumerate(widths or [], start=1):
            ws.column_dimensions[get_column_letter(i)].width = w

    def put(ws, row: int, col: int, v, fill: str | None = None, bold=False, color: str | None = None, align=center, fmt: str | None = None):
        c = ws.cell(row, col, v)
        c.border, c.alignment = border, align
        if fill:
            c.fill = PatternFill("solid", fgColor=fill)
        if bold or color:
            c.font = Font(bold=bold, color=color)
        if fmt:
            c.number_format = fmt
        return c

    def sid(r):
        return r["student_number"] or r["student_number_read"] or ""

    def name(r):
        return r["full_name"] or t("unknown")

    # ------------------------------------------------------------ 1. grades
    cols = ["sid", "name", "dept", "section", "total", "possible", "pct", "grade", "rank", "correct", "incorrect", "blank", "multiple", "serial"]
    widths = [14, 30, 18, 10, 11, 10, 11, 14, 8, 9, 9, 9, 9, 12]
    if multi_v:
        cols.append("version")
        widths.append(9)
    ws = new_sheet("grades", len(cols))
    header(ws, 4, [t(k) for k in cols], widths)
    for i, r in enumerate(rows):
        z = ZEBRA if i % 2 else None
        vals = [sid(r), name(r), r["department"] or "", r["section"] or "", r["score"], r["max_score"], r["percentage"] / 100,
                r["grade"], r["rank"], r["correct"], r["incorrect"] - multiples[r["paper_id"]], r["unanswered"], multiples[r["paper_id"]], r["sheet_serial"] or ""]
        if multi_v:
            vals.append(pver(r))
        for j, v in enumerate(vals, start=1):
            put(ws, 5 + i, j, v, fill=z, align=start if j == 2 else center, fmt="0.0%" if j == 7 else None,
                color=RED if j == 7 and r["percentage"] < exam_row["pass_percentage"] else None)
    if rows:
        rr = 5 + len(rows)
        put(ws, rr, 1, t("class_avg"), fill=HEAD, bold=True)
        ws.merge_cells(start_row=rr, start_column=1, end_row=rr, end_column=4)
        put(ws, rr, 5, round(statistics.fmean(r["score"] for r in rows), 2), fill=HEAD, bold=True)
        put(ws, rr, 6, rows[0]["max_score"], fill=HEAD, bold=True)
        put(ws, rr, 7, statistics.fmean(r["percentage"] for r in rows) / 100, fill=HEAD, bold=True, fmt="0.0%")
        for j in range(8, len(cols) + 1):
            put(ws, rr, j, "", fill=HEAD)
    ws.freeze_panes = "C5"
    ws.auto_filter.ref = f"A4:{get_column_letter(len(cols))}{4 + max(1, len(rows))}"
    if exam_row["bonus_marks"]:
        rr = 5 + len(rows) + 2
        put(ws, rr, 1, t("bonus"), bold=True, align=start)
        ws.merge_cells(start_row=rr, start_column=1, end_row=rr, end_column=4)
        put(ws, rr, 5, exam_row["bonus_marks"], bold=True)

    # --------------------------------------------------------- 2. responses
    fixed = ["sid", "name", "total", "pct", "grade"] + (["version"] if multi_v else [])
    nq = len(questions)
    nf = len(fixed)
    ws = new_sheet("responses", nf + nq)
    # Legend (row 3).
    put(ws, 3, 1, t("legend"), bold=True, align=start)
    for j, k in enumerate(("correct", "incorrect", "blank", "multiple", "dropped"), start=2):
        put(ws, 3, j, t(k), fill=FILL[k], color=RED if k == "incorrect" else None)
    header(ws, 4, [t(k) for k in fixed] + [str(q) for q in questions], [14, 30, 11, 11, 12] + ([9] if multi_v else []) + [4.6] * nq)
    # One answer-key row per version; corrected questions are marked.
    for vi, v in enumerate(vletters):
        kr = 5 + vi
        put(ws, kr, 1, f"{t('key')} — {v}" if multi_v else t("key"), fill=FILL["key"], bold=True)
        ws.merge_cells(start_row=kr, start_column=1, end_row=kr, end_column=nf)
        for j, q in enumerate(questions, start=nf + 1):
            k = kinfo(v, q)
            txt = "" if k is None else ("✕" if k["policy"] == "dropped" else "★" if k["policy"] == "everyone" else k["correct"])
            put(ws, kr, j, txt, fill=FILL["dropped"] if k and k["policy"] == "dropped" else FILL["key"], bold=True)
    first_row = 5 + len(vletters)
    for i, r in enumerate(rows):
        row = first_row + i
        vals = [sid(r), name(r), r["score"], r["percentage"] / 100, r["grade"]] + ([pver(r)] if multi_v else [])
        for j, v in enumerate(vals, start=1):
            put(ws, row, j, v, align=start if j == 2 else center, fmt="0.0%" if j == 4 else None)
        for j, q in enumerate(questions, start=nf + 1):
            o = outcome[r["paper_id"]].get(q, "")
            put(ws, row, j, answers[r["paper_id"]].get(q, ""), fill=FILL.get(o), color=RED if o in ("incorrect", "multiple") else None)
    note_row = first_row + len(rows) + 1
    if any(k["policy"] != "normal" for kv in vkeys.values() for k in kv.values()):
        put(ws, note_row, 1, "★ = " + t("everyone") + "    ✕ = " + t("dropped"), align=start)
        ws.merge_cells(start_row=note_row, start_column=1, end_row=note_row, end_column=nf)
    ws.freeze_panes = ws.cell(first_row, nf + 1)

    # ------------------------------------------------------ 3. item analysis
    max_opts = max([n_opts.get(q, 4) for q in questions] or [4])
    letters = "ABCDE"[:max_opts]
    all_rows = rows
    p_values: list[float] = []
    for ver in vletters:
        rows = [r for r in all_rows if pver(r) == ver]
        if multi_v and not rows:
            continue

        totals = [r["score"] for r in rows]
        n = len(rows)
        sd_total = statistics.pstdev(totals) if n > 1 else 0.0
        mean_total = statistics.fmean(totals) if n else 0.0
        order = sorted(rows, key=lambda r: -r["score"])
        k27 = max(1, math.ceil(n * 0.27)) if n >= 4 else 0
        upper = {r["paper_id"] for r in order[:k27]}
        lower = {r["paper_id"] for r in order[n - k27:]} if k27 else set()
        cols = ["q", "keycol", "points", "n_correct", "p_correct", "pbis", "disc"]
        ws = new_sheet("items", len(cols) + len(letters) + 3)
        if multi_v:
            ws.title = f"{t('items')} - {ver}"[:31]
            ws.cell(1, 1).value = f"{t('items')} — {t('version')} {ver}"
        header(ws, 4, [t(k) for k in cols] + [f"{x}" for x in letters] + [t("blank"), t("multiple"), t("nondis")],
               [9, 10, 8, 10, 11, 12, 12] + [12] * len(letters) + [11, 11, 12])
        for i, q in enumerate(questions):
            kk = kinfo(ver, q)
            key = kk["correct"] if kk else ""
            policy = kk["policy"] if kk else "normal"
            corr = [1 if outcome[r["paper_id"]].get(q) == "correct" else 0 for r in rows]
            nc = sum(corr)
            p = nc / n if n and key and policy == "normal" else None
            if p is not None:
                p_values.append(p)
            pbis = None
            if n > 1 and key and policy == "normal" and sd_total > 0 and 0 < nc < n:
                mean_c = statistics.fmean(s for s, c in zip(totals, corr) if c)
                pbis = (mean_c - mean_total) / sd_total * math.sqrt(p / (1 - p))
            disc = None
            if k27 and key and policy == "normal":
                cu = sum(1 for r, c in zip(rows, corr) if c and r["paper_id"] in upper)
                cl = sum(1 for r, c in zip(rows, corr) if c and r["paper_id"] in lower)
                disc = (cu - cl) / k27
            counts = {x: 0 for x in letters[: n_opts.get(q, max_opts)]}
            blank = multi = 0
            for r in rows:
                a = answers[r["paper_id"]].get(q, "")
                if not a:
                    blank += 1
                elif len(a) > 1:
                    multi += 1
                elif a in counts:
                    counts[a] += 1
            row = 5 + i
            z = ZEBRA if i % 2 else None
            shown_key = t("dropped") if policy == "dropped" else t("everyone") if policy == "everyone" else key
            vals = [q, shown_key, qmarks(ver, q), nc, p, None if pbis is None else round(pbis, 3), None if disc is None else round(disc, 3)]
            for j, v in enumerate(vals, start=1):
                put(ws, row, j, v, fill=z, fmt="0.0%" if j == 5 else None,
                    color=RED if (j == 6 and pbis is not None and pbis < 0.1) or (j == 5 and p is not None and p < 0.25) else None)
            for j, x in enumerate(letters, start=len(cols) + 1):
                if x in counts:
                    c = counts[x]
                    put(ws, row, j, f"{c} ({100 * c / n:.0f}%)" if n else "0", fill=FILL["correct"] if x in key else z, bold=x in key)
                else:
                    put(ws, row, j, "", fill=z)
            base = len(cols) + len(letters)
            put(ws, row, base + 1, f"{blank} ({100 * blank / n:.0f}%)" if n else "0", fill=z)
            put(ws, row, base + 2, f"{multi} ({100 * multi / n:.0f}%)" if n else "0", fill=z)
            put(ws, row, base + 3, ", ".join(x for x, c in counts.items() if c == 0 and x not in key), fill=z)
        ws.freeze_panes = "B5"

    rows = all_rows
    totals = [r["score"] for r in rows]
    n = len(rows)
    sd_total = statistics.pstdev(totals) if n > 1 else 0.0
    mean_total = statistics.fmean(totals) if n else 0.0

    # ---------------------------------------------------- 4. test statistics
    ws = new_sheet("stats", 2)
    header(ws, 4, [t("statistic"), t("value")], [42, 18])
    possible = sum(qmarks(vletters[0], q) for q, k in vkeys[vletters[0]].items() if k["policy"] != "dropped")
    var = statistics.pvariance(totals) if n > 1 else 0.0
    sum_pq = sum(p * (1 - p) for p in p_values)
    kq = len(p_values)
    kr20 = (kq / (kq - 1)) * (1 - sum_pq / var) if kq > 1 and var > 0 else None
    kr21 = None
    if kq > 1 and var > 0 and possible:
        m_items = mean_total / (possible / kq) if possible else 0  # mean in item units
        kr21 = (kq / (kq - 1)) * (1 - m_items * (kq - m_items) / (kq * var / (possible / kq) ** 2))
    sem = sd_total * math.sqrt(1 - kr20) if kr20 is not None and kr20 < 1 else None
    skew = kurt = None
    if n > 2 and sd_total > 0:
        skew = sum(((x - mean_total) / sd_total) ** 3 for x in totals) / n
        kurt = sum(((x - mean_total) / sd_total) ** 4 for x in totals) / n - 3
    try:
        mode = statistics.mode(totals) if n else None
    except statistics.StatisticsError:
        mode = None
    stats = [
        ("s_n", n, None), ("s_items", len(questions), None), ("s_possible", possible, None),
        ("s_mean", round(mean_total, 2) if n else None, None),
        ("s_mean_pct", statistics.fmean(r["percentage"] for r in rows) / 100 if n else None, "0.0%"),
        ("s_median", statistics.median(totals) if n else None, None), ("s_mode", mode, None),
        ("s_high", max(totals) if n else None, None), ("s_low", min(totals) if n else None, None),
        ("s_range", (max(totals) - min(totals)) if n else None, None),
        ("s_sd", round(sd_total, 3) if n > 1 else None, None), ("s_var", round(var, 3) if n > 1 else None, None),
        ("s_kr20", None if kr20 is None else round(kr20, 3), None), ("s_kr21", None if kr21 is None else round(kr21, 3), None),
        ("s_sem", None if sem is None else round(sem, 3), None),
        ("s_skew", None if skew is None else round(skew, 3), None), ("s_kurt", None if kurt is None else round(kurt, 3), None),
        ("s_avg_p", statistics.fmean(p_values) if p_values else None, "0.0%"),
        ("s_pass", sum(r["percentage"] >= exam_row["pass_percentage"] for r in rows) / n if n else None, "0.0%"),
    ]
    for i, (k, v, fmt) in enumerate(stats):
        z = ZEBRA if i % 2 else None
        put(ws, 5 + i, 1, t(k), fill=z, bold=True, align=start)
        put(ws, 5 + i, 2, "—" if v is None else v, fill=z, fmt=fmt)

    # -------------------------------------------------- 5. grade distribution
    ws = new_sheet("dist", 5)
    header(ws, 4, [t("grade"), t("range"), t("count"), t("percent"), t("cum")], [18, 16, 10, 11, 14])
    scale = sorted(json.loads(exam_row["grading_scale_json"] or "[]"), key=lambda s: -float(s.get("min", 0)))
    cum = 0
    for i, s in enumerate(scale):
        hi = 100 if i == 0 else float(scale[i - 1]["min"])
        cnt = sum(1 for r in rows if r["grade"] == s.get("grade"))
        cum += cnt
        z = ZEBRA if i % 2 else None
        hi_txt = f"{hi:g}" if i == 0 else f"<{hi:g}"
        for j, v in enumerate([s.get("grade", ""), f"{float(s.get('min', 0)):g} – {hi_txt}", cnt, cnt / n if n else 0, cum / n if n else 0], start=1):
            put(ws, 5 + i, j, v, fill=z, fmt="0.0%" if j >= 4 else None)

    # ---------------------------------------- 6. by department / section
    ws = new_sheet("groups", 8)
    r0 = 4
    for by in ("department", "section", "stage", "exam_version"):
        g = svc.results_groups(exam_id, by)
        if len(g["groups"]) < 2 and by != "department":
            continue
        put(ws, r0, 1, t(f"by_{by}"), bold=True, align=start)
        r0 += 1
        heads = [t("group"), t("count"), t("mean_pct"), t("s_median"), t("s_high"), t("s_low"), t("s_pass")] + g["grades"]
        header(ws, r0, heads, [24, 9, 12, 11, 11, 11, 12] + [11] * len(g["grades"]))
        for i, x in enumerate(g["groups"]):
            vals = [x["group"], x["count"], x["mean"] / 100, x["median"] / 100, x["highest"] / 100, x["lowest"] / 100, x["pass_rate"] / 100] \
                + [x["grades"].get(gr, 0) for gr in g["grades"]]
            for j, v in enumerate(vals, start=1):
                put(ws, r0 + 1 + i, j, v, fill=ZEBRA if i % 2 else None, align=start if j == 1 else center,
                    fmt="0.0%" if 3 <= j <= 7 else None)
        r0 += len(g["groups"]) + 3

    # ------------------------------------------------- 7. answer similarity
    sim = svc.results_similarity(exam_id, limit=500)
    cols = ["sim_level", "version", "sim_a", "sim_b", "sim_eeic", "sim_expected", "sim_both", "sim_diff", "sim_z", "sim_hh", "sim_qs"]
    ws = new_sheet("sim", len(cols))
    ws.merge_cells(start_row=3, start_column=1, end_row=3, end_column=len(cols))
    c = ws.cell(3, 1, t("sim_note"))
    c.alignment, c.font = Alignment(wrap_text=True, vertical="center", horizontal="right" if ar else "left"), Font(size=10, color="404040")
    ws.row_dimensions[3].height = 30
    header(ws, 4, [t(k) for k in cols], [11, 9, 30, 30, 12, 12, 11, 11, 8, 12, 40])
    for i, pr in enumerate(sim["pairs"]):
        def who(p):
            return f"{p['name'] or t('unknown')} ({p['number'] or '—'}){' #' + str(p['serial']) if p.get('serial') else ''}"
        vals = [t("sim_high") if pr["level"] == "high" else t("sim_check"), pr["version"], who(pr["a"]), who(pr["b"]),
                pr["identical_wrong"], pr["expected"], pr["both_wrong"], pr["differences"], pr["z"], pr["harpp_hogan"],
                ", ".join(str(q) for q in pr["questions"])]
        for j, v in enumerate(vals, start=1):
            put(ws, 5 + i, j, v, fill=("F8CBAD" if pr["level"] == "high" else "FFE699") if j == 1 else (ZEBRA if i % 2 else None),
                align=start if j in (3, 4, 11) else center, bold=j == 1)
    if not sim["pairs"]:
        put(ws, 5, 1, t("sim_none"), align=start)
        ws.merge_cells(start_row=5, start_column=1, end_row=5, end_column=len(cols))
    ws.freeze_panes = "A5"

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()
