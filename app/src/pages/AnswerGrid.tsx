import { ArrowDownToLine, Check, CheckCheck, Eye, FileCheck2, FileUp, KeyRound, RotateCcw } from "lucide-react";
import { groupLabel, groupTitle } from "@/lib/groups";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Select } from "@/components/ui/input";
import { Badge, Card, Segmented, Spinner, Switch } from "@/components/ui/misc";
import { useToast } from "@/components/ui/toast";
import { api, fileToBase64, isTauri, pickOpenPaths } from "@/lib/engine";
import { useI18n, type TKey } from "@/lib/i18n";
import { navigate } from "@/lib/router";
import type { AnswerGridData, CellKind, GridCell, GridRow, KeyRead, OmrParams } from "@/lib/types";
import { cn, storageGet, storageSet } from "@/lib/utils";
import { ProgressLine, useWorkProgress } from "@/components/ui/motion";
import { DropHint, useDropZone } from "@/lib/drop";
import { SheetPeek } from "./SheetPeek";
import { StudentPicker } from "./StudentPicker";

const LETTERS = "ABCDE";
// Arabic keyboard letters that sit on the same keys / mean the same option.
const KEYMAP: Record<string, string> = { a: "A", b: "B", c: "C", d: "D", e: "E", "أ": "A", "ا": "A", "ب": "B", "ج": "C", "د": "D", "ه": "E", "هـ": "E", "1": "A", "2": "B", "3": "C", "4": "D", "5": "E" };

/** Cell colours: one meaning per colour, used in the grid and its legend. */
export const KIND_STYLE: Record<CellKind | "noid", string> = {
  ok: "",
  blank: "bg-surface-2 text-muted",
  multiple: "bg-rose-500/20 text-fg ring-1 ring-inset ring-rose-500/50",
  unclear: "bg-amber-400/30 text-fg ring-1 ring-inset ring-amber-500/60",
  edited: "bg-sky-500/20 text-fg ring-1 ring-inset ring-sky-500/50",
  none: "bg-surface-2 text-muted",
  noid: "bg-violet-500/20 text-fg ring-1 ring-inset ring-violet-500/50",
};

type Sel = { row: number; col: number } | { row: number; col: "id" } | null;

export function AnswerGrid({ examId, refreshKey, onChanged }: { examId: number; refreshKey: number; onChanged: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [data, setData] = useState<AnswerGridData>();
  const [onlyProblems, setOnlyProblems] = useState(false);
  const [showCorrect, setShowCorrect] = useState(false);
  const [stopAll, setStopAllState] = useState(() => storageGet("uniomr.grid.stopAll") === "1");
  const setStopAll = (v: boolean) => { setStopAllState(v); storageSet("uniomr.grid.stopAll", v ? "1" : "0"); };
  const [omr, setOmr] = useState<OmrParams>();
  useEffect(() => { api.omr.params().then((r) => setOmr(r.params)).catch(() => {}); }, []);
  const setUnclear = async (wrong: boolean) => {
    if (!omr) return;
    try {
      const r = await api.omr.setParams({ ...omr, unclear_policy: wrong ? "wrong" : "ask" });
      setOmr(r.params);
      const a = await api.scan.applyUnclear(examId);
      toast("success", t(wrong ? "grid.unclearOn" : "grid.unclearOff", { n: a.papers_changed }));
      await load();
      onChanged();
    } catch (e) {
      toast("error", (e as Error).message);
    }
  };
  const [sel, setSel] = useState<Sel>(null);
  const [idDraft, setIdDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const gridRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, h: 700, left: 0, w: 1400 });
  // Real row height, measured on screen (Windows scaling and fonts can make a
  // row taller than planned; a wrong height made rows vanish further down).
  const [rowH, setRowH] = useState(ROW_H);
  // Average over every drawn row (not just the first: rows differ in height,
  // and the first one changes as you scroll), only on a real change, and at
  // most 3 corrections between two scroll events. Otherwise the window and the
  // estimate chased each other forever ("Maximum update depth exceeded").
  const fixes = useRef(0);
  useLayoutEffect(() => {
    const trs = gridRef.current?.querySelectorAll<HTMLElement>("tr[data-row]");
    if (!trs || !trs.length || fixes.current >= 3) return;
    const a = trs[0].getBoundingClientRect(), b = trs[trs.length - 1].getBoundingClientRect();
    const h = (b.bottom - a.top) / trs.length;
    if (h > 10 && Math.abs(h - rowH) > Math.max(3, rowH * 0.06)) { fixes.current++; setRowH(h); }
  });
  const handlersRef = useRef<RowHandlers>(null!);
  const handlers = useMemo<RowHandlers>(() => ({
    selId: (ri) => handlersRef.current.selId(ri), selCell: (ri, ci) => handlersRef.current.selCell(ri, ci),
    approve: (id) => handlersRef.current.approve(id), view: (id) => handlersRef.current.view(id), version: (r, v) => handlersRef.current.version(r, v),
  }), []);
  useEffect(() => {
    const g = gridRef.current;
    if (!g) return;
    let raf = 0;
    const on = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => { fixes.current = 0; setView({ top: g.scrollTop, h: g.clientHeight, left: Math.abs(g.scrollLeft), w: g.clientWidth }); }); };
    on();
    g.addEventListener("scroll", on, { passive: true });
    const ro = new ResizeObserver(on);
    ro.observe(g);
    return () => { g.removeEventListener("scroll", on); ro.disconnect(); cancelAnimationFrame(raf); };
  }, [data !== undefined]);

  const load = useCallback(async () => {
    try {
      setData(await api.scan.grid(examId));
    } catch (e) {
      toast("error", (e as Error).message);
    }
  }, [examId, toast]);
  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const hasProblem = (r: GridRow) => r.status === "needs_review" || r.status === "failed" || !!r.id_problem || r.cells.some((c) => c.k === "multiple" || c.k === "unclear");
  const rows = useMemo(() => (data ? (onlyProblems ? data.rows.filter(hasProblem) : data.rows) : []), [data, onlyProblems]);
  const counts = useMemo(() => {
    const c = { multiple: 0, unclear: 0, blank: 0, edited: 0, noid: 0 };
    for (const r of data?.rows ?? []) {
      if (r.id_problem) c.noid++;
      for (const x of r.cells) if (x.k in c) c[x.k as keyof typeof c]++;
    }
    return c;
  }, [data]);

  if (!data) return <div className="flex justify-center py-16"><Spinner /></div>;
  if (!data.rows.length) return null;

  const replaceRow = (row: GridRow) => setData((d) => (d ? { ...d, rows: d.rows.map((r) => (r.id === row.id ? row : r)) } : d));
  const selRow = sel ? rows[sel.row] : undefined;
  const selQ = sel && sel.col !== "id" ? data.questions[sel.col] : undefined;
  const selCell = sel && sel.col !== "id" && selRow ? selRow.cells[sel.col] : undefined;

  const saveCell = async (row: GridRow, qi: number, value: string) => {
    if (row.status === "failed" || row.status === "pending") return toast("error", t("grid.cannotEdit"));
    try {
      replaceRow(await api.scan.setCells(row.id, { answers: { [String(data.questions[qi].q)]: value } }));
      gridRef.current?.focus({ preventScroll: true });
      onChanged();
    } catch (e) {
      toast("error", (e as Error).message);
    }
  };
  const multiV = (data.versions?.length ?? 1) > 1;
  const saveVersion = async (row: GridRow, version: string) => {
    try {
      replaceRow(await api.scan.setCells(row.id, { version }));
      onChanged();
    } catch (e) {
      toast("error", (e as Error).message);
    }
  };
  const saveId = async (row: GridRow, number: string) => {
    try {
      const r = await api.scan.setCells(row.id, { student_number: number.trim() });
      replaceRow(r);
      setIdDraft(r.student_number ?? number.trim());
      toast("success", t("pick.saved", { name: r.full_name ?? number }));
      gridRef.current?.focus({ preventScroll: true });
      onChanged();
    } catch (e) {
      toast("error", (e as Error).message);
    }
  };
  // Enter: jump to the next thing that needs a decision (a wrong / unclear
  // student number, several options shaded, an unclear mark), sheet by sheet.
  // By default only a wrong / unreadable student number stops you: several
  // options or none count as wrong without asking.
  const problemAt = (r: GridRow, col: number | "id") =>
    col === "id" ? !!r.id_problem && r.status !== "failed" : stopAll && r.status !== "failed" && ["multiple", "unclear"].includes(r.cells[col]?.k);
  const nextProblem = (dir: 1 | -1 = 1) => {
    const nq = data.questions.length;
    const flat = (ri: number, c: number | "id") => ri * (nq + 1) + (c === "id" ? 0 : c + 1);
    const total = rows.length * (nq + 1);
    const start = sel ? flat(sel.row, sel.col) : dir === 1 ? -1 : total;
    for (let k = 1; k <= total; k++) {
      const i = (((start + dir * k) % total) + total) % total;
      const ri = Math.floor(i / (nq + 1)), c = i % (nq + 1);
      const col: number | "id" = c === 0 ? "id" : c - 1;
      if (problemAt(rows[ri], col)) {
        setSel(col === "id" ? { row: ri, col: "id" } : { row: ri, col });
        if (col === "id") setIdDraft(rows[ri].student_number ?? rows[ri].student_number_read ?? "");
        // keep the cell in view
        // Bring the row into view first (it may not be drawn yet), then the cell.
        const g = gridRef.current;
        if (g) {
          const y = ri * rowH, head = 52;
          if (y < g.scrollTop || y + rowH > g.scrollTop + g.clientHeight - head) g.scrollTop = Math.max(0, y - g.clientHeight / 2);
          if (col === "id") g.scrollLeft = 0;
        }
        if (col !== "id" && g) {
          const rtl = getComputedStyle(g).direction === "rtl";
          const x = Math.max(0, col * COL_W - (g.clientWidth - 380) / 2);
          g.scrollLeft = rtl ? -x : x;
        }
        if (col !== "id") gridRef.current?.focus();
        return;
      }
    }
    toast("success", t("grid.noMoreProblems"));
  };
  const ensureVisible = (ri: number, col: number | "id") => {
    const g = gridRef.current;
    if (!g) return;
    const y = ri * rowH, head = 52;
    if (y < g.scrollTop) g.scrollTop = y;
    else if (y + rowH > g.scrollTop + g.clientHeight - head) g.scrollTop = y + rowH - g.clientHeight + head;
    if (col === "id") return;
    const rtl = getComputedStyle(g).direction === "rtl", x = col * COL_W, vis = g.clientWidth - 380, left = Math.abs(g.scrollLeft);
    if (x < left) g.scrollLeft = rtl ? -x : x;
    else if (x + COL_W > left + vis) g.scrollLeft = (rtl ? -1 : 1) * (x + COL_W - vis);
  };
  const move = (dr: number, dc: number) => {
    if (!sel) return setSel({ row: 0, col: 0 });
    const col = sel.col === "id" ? (dc > 0 ? 0 : "id") : sel.col + dc < 0 ? "id" : Math.min(data.questions.length - 1, sel.col + dc);
    const row = Math.max(0, Math.min(rows.length - 1, sel.row + dr));
    setSel(col === "id" ? { row, col: "id" } : { row, col });
    ensureVisible(row, col);
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).tagName === "INPUT") return;
    // Grid is laid out right-to-left in Arabic, so arrow keys follow the screen.
    const rtl = document.documentElement.dir === "rtl";
    const map: Record<string, [number, number]> = {
      ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, rtl ? 1 : -1], ArrowRight: [0, rtl ? -1 : 1], Tab: [0, 1],
    };
    if (e.key === "Enter") {
      e.preventDefault();
      nextProblem(e.shiftKey ? -1 : 1);
      return;
    }
    if (map[e.key]) {
      e.preventDefault();
      move(...map[e.key]);
      return;
    }
    if (!sel || sel.col === "id" || !selRow) return;
    const letter = KEYMAP[e.key.toLowerCase()] ?? KEYMAP[e.key];
    if (letter && LETTERS.indexOf(letter) < (selQ?.options ?? 5)) {
      e.preventDefault();
      const cur = selCell?.v ?? "";
      const next = e.shiftKey ? [...new Set([...cur, letter])].sort().join("") : letter;
      void saveCell(selRow, sel.col, next).then(() => !e.shiftKey && move(0, 1));
    } else if (e.key === "Backspace" || e.key === "Delete" || e.key === " " || e.key === "0" || e.key === "-") {
      e.preventDefault();
      void saveCell(selRow, sel.col, "").then(() => move(0, 1));
    }
  };

  const approveAll = async (ids?: number[]) => {
    setBusy(true);
    try {
      const r = await api.scan.approve(examId, ids);
      if (r.approved.length) toast("success", t("grid.approvedN", { n: r.approved.length }));
      if (r.skipped.length) toast("error", t("grid.skippedN", { n: r.skipped.length }));
      await load();
      onChanged();
    } catch (e) {
      toast("error", (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  // Virtual rows: draw what is on screen (+ a margin).
  const ncols = data.questions.length + (multiV ? 3 : 2);
  const first = Math.max(0, Math.floor(view.top / rowH) - 8);
  const last = Math.min(rows.length, Math.ceil((view.top + view.h) / rowH) + 8);
  // Columns too: only the questions on screen are drawn (110 x 700 cells
  // would otherwise be rebuilt on every scroll).
  const nq = data.questions.length;
  const c0 = Math.max(0, Math.floor(view.left / COL_W) - 6);
  const c1 = Math.min(nq, Math.ceil((view.left + view.w) / COL_W) + 6);
  handlersRef.current = {
    selId: (ri) => { setSel({ row: ri, col: "id" }); setIdDraft(rows[ri].student_number ?? rows[ri].student_number_read ?? ""); },
    selCell: (ri, ci) => { setSel({ row: ri, col: ci }); gridRef.current?.focus(); },
    approve: (id) => void approveAll([id]),
    view: (id) => navigate(`/scan/${examId}/review/${id}`),
    version: (r, v) => void saveVersion(r, v),
  };

  return (
    <Card className="overflow-hidden">
      {/* Legend + actions */}
      <div className="flex flex-wrap items-center gap-2 border-b border-border p-3 text-[12.5px]">
        {([["multiple", "grid.legend.multiple", counts.multiple], ["unclear", "grid.legend.unclear", counts.unclear], ["noid", "grid.legend.noid", counts.noid],
          ["blank", "grid.legend.blank", counts.blank], ["edited", "grid.legend.edited", counts.edited]] as const).map(([k, label, n]) => (
          <span key={k} className="flex items-center gap-1.5 rounded-full border border-border px-2.5 py-1">
            <span className={cn("inline-block size-3.5 rounded-md", KIND_STYLE[k])} />{t(label as TKey)} <b className="tabular">{n}</b>
          </span>
        ))}
        <span className="flex-1" />
        <Switch label={t("grid.onlyProblems")} checked={onlyProblems} onChange={setOnlyProblems} />
        <Switch label={t("grid.showCorrect")} checked={showCorrect} onChange={setShowCorrect} />
        <Switch label={t("grid.stopAll")} checked={stopAll} onChange={setStopAll} />
        {omr && <Switch label={t("grid.unclearSwitch")} checked={omr.unclear_policy === "wrong"} onChange={(v) => void setUnclear(v)} />}
        <Button onClick={() => nextProblem(1)} title="Enter"><ArrowDownToLine />{t("grid.nextProblem")} <kbd className="rounded border border-border px-1 text-[10.5px] text-muted">Enter</kbd></Button>
        <Button variant="primary" disabled={busy} onClick={() => approveAll()}><CheckCheck />{t("grid.approveReady")}</Button>
      </div>

      {/* Editing bar: the student's own sheet zoomed to the selected cell, and
          big buttons to decide the answer (or who the sheet belongs to). */}
      <div className={cn("flex min-h-14 flex-col gap-3 border-b border-border bg-accent-soft/40 px-4 py-3 text-[13px] lg:flex-row lg:items-start", !sel && "py-2")}>
        {sel && selRow && selRow.status !== "failed" && selRow.status !== "pending" && (
          <div key={selRow.id} className="u-scale-in w-full shrink-0 lg:order-last lg:w-[min(46%,600px)]">
            <SheetPeek paperId={selRow.id} focus={sel.col === "id" ? { kind: "id" } : { kind: "q", q: data.questions[sel.col].q }}
              value={sel.col === "id" ? undefined : selCell?.v ?? (selCell?.k === "unclear" ? null : undefined)}
              keyLetters={sel.col === "id" ? undefined : (multiV ? data.keys?.[selRow.exam_version ?? ""]?.[String(selQ?.q)] : selQ?.key)} />
          </div>
        )}
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-3">
        {!sel || !selRow ? <span className="text-muted">{t("grid.hint")}</span> : sel.col === "id" ? (
          <>
            <div className="w-full">
              <div className="font-medium" dir="auto">{selRow.full_name ?? t("rs.unknownStudent")}</div>
              {selRow.id_problem && <div className="text-[12px] text-violet-700 dark:text-violet-300">{t(`flag.${selRow.id_problem}` as TKey)}</div>}
            </div>
            <StudentPicker initial={idDraft} read={selRow.student_number_read} onPick={(n) => saveId(selRow, n)} onNext={() => nextProblem(1)} examId={examId} />
          </>
        ) : (
          <>
            <span className="font-medium" dir="auto">{selRow.full_name ?? selRow.student_number_read ?? `#${selRow.id}`}</span>
            <span className="text-muted">{t("rs.q")} {selQ?.q}</span>
            <div dir="ltr" className="flex gap-1.5">
              {LETTERS.slice(0, selQ?.options ?? 4).split("").map((L) => {
                const on = selCell?.v?.includes(L) ?? false;
                return (
                  <button key={L} type="button" aria-pressed={on} title={t("grid.shiftHint")} onClick={(e) => {
                    // Click = this is the answer; Shift+click = add/remove for multiple answers.
                    const cur = selCell?.v ?? "";
                    const next = e.shiftKey ? (cur.includes(L) ? cur.replace(L, "") : [...cur + L].sort().join("")) : L;
                    void saveCell(selRow, sel.col as number, next);
                  }}
                    className={cn("size-9 rounded-full border-2 text-[14px] font-bold transition-colors", on ? "border-accent bg-accent text-accent-fg" : "border-border-strong bg-surface hover:border-accent",
                      selQ?.key.includes(L) && !on && "border-dashed border-accent")}>
                    {L}
                  </button>
                );
              })}
            </div>
            <Button size="sm" onClick={() => saveCell(selRow, sel.col as number, "")}>{t("rv.blankAnswer")}</Button>
            {(selCell?.k === "unclear" || selCell?.u) && selCell.c && <span className="text-[12px] text-muted">{t("grid.probably")} <b>{selCell.c}</b></span>}
            {selCell?.u ? <span className="w-full text-[12px] text-warning">{t("grid.autoWrong")}</span> : null}
            {selCell?.k === "multiple" && <span className="w-full text-[12px] text-rose-600">{t("grid.multipleWrong")}</span>}
            <span className="w-full text-[12px] text-muted">{t("grid.keysHint")}</span>
          </>
        )}
        </div>
      </div>

      <div ref={gridRef} tabIndex={0} onKeyDown={onKey} style={{ scrollPaddingInlineStart: 380 }} className="max-h-[calc(100vh-380px)] overflow-auto outline-none">
        <table className="border-separate border-spacing-0 text-[12.5px]">
          <thead className="sticky top-0 z-20 bg-surface">
            <tr>
              <th className="sticky start-0 z-30 min-w-[260px] border-b border-border bg-surface px-3 py-2 text-start font-medium text-muted">{t("sc.student")}</th>
              <th className="border-b border-border bg-surface px-2 py-2 font-medium text-muted">{t("sc.score")}</th>
              {multiV && <th className="border-b border-border bg-surface px-1 py-2 font-medium text-muted">{groupTitle(data.key_by, t)}</th>}
              {c0 > 0 && <th aria-hidden className="border-b border-border p-0" style={{ width: c0 * COL_W, minWidth: c0 * COL_W }} />}
              {data.questions.slice(c0, c1).map((q) => (
                <th key={q.q} className="border-b border-border px-0.5 py-1 text-center font-medium" style={{ width: COL_W, minWidth: COL_W, maxWidth: COL_W }}>
                  <div className="tabular text-muted">{q.q}</div>
                  <div className="text-[11px] font-bold text-accent-strong">{q.key || "·"}</div>
                </th>
              ))}
              {c1 < nq && <th aria-hidden className="border-b border-border p-0" style={{ width: (nq - c1) * COL_W, minWidth: (nq - c1) * COL_W }} />}
            </tr>
          </thead>
          <tbody>
            {/* Only the rows in view are drawn (thousands of sheets stay smooth). */}
            {first > 0 && <tr aria-hidden style={{ height: first * rowH }}><td colSpan={ncols} /></tr>}
            {rows.slice(first, last).map((r, k) => {
              const ri = first + k;
              return (
                <GridRowView key={r.id} r={r} ri={ri} selCol={sel?.row === ri ? sel.col : null} multiV={multiV} showCorrect={showCorrect}
                  questions={data.questions} keys={data.keys} keyBy={data.key_by} versions={data.versions} h={handlers} c0={c0} c1={c1} />
              );
            })}
            {last < rows.length && <tr aria-hidden style={{ height: (rows.length - last) * rowH }}><td colSpan={ncols} /></tr>}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

const ROW_H = 46;
const COL_W = 40;
type RowHandlers = { selId: (ri: number) => void; selCell: (ri: number, ci: number) => void; approve: (id: number) => void; view: (id: number) => void; version: (r: GridRow, v: string) => void };

/** One student's row; re-drawn only when that row (or its selection) changes. */
const GridRowView = memo(function GridRowView({ r, ri, selCol, multiV, showCorrect, questions, keys, keyBy, versions, h, c0, c1 }: {
  r: GridRow; ri: number; selCol: number | "id" | null; multiV: boolean; showCorrect: boolean; questions: AnswerGridData["questions"];
  keys: AnswerGridData["keys"]; keyBy: AnswerGridData["key_by"]; versions: string[]; h: RowHandlers; c0: number; c1: number;
}) {
  const { t } = useI18n();
  const cellText = (c: GridCell) => (c.k === "unclear" && c.v == null ? `${c.c ?? ""}?` : c.v === "" ? "–" : c.v ?? "");
  return (
    <tr data-row className="group" style={{ height: ROW_H }}>
      <td className={cn("sticky start-0 z-10 border-b border-border bg-surface px-2 py-1", selCol === "id" && "outline outline-2 -outline-offset-2 outline-accent")}>
        <div className="flex items-center gap-2">
          <StatusDot status={r.status} />
          <button type="button" data-cell={`${ri}:id`} onClick={() => h.selId(ri)}
            className={cn("min-w-0 flex-1 rounded-lg px-2 py-0.5 text-start", r.id_problem ? KIND_STYLE.noid : "hover:bg-surface-2")}
            title={r.id_problem ? t(`flag.${r.id_problem}` as TKey) : undefined}>
            <div className="truncate font-medium leading-5" dir="auto">{r.full_name ?? (r.id_problem ? t(`flag.${r.id_problem}` as TKey) : "—")}</div>
            <div className="tabular text-[11px] leading-4 text-muted"><span dir="ltr">{r.student_number ?? r.student_number_read ?? "—"}</span></div>
          </button>
          {r.status === "needs_review" && (
            <button type="button" title={t("grid.approveRow")} aria-label={t("grid.approveRow")} onClick={() => h.approve(r.id)}
              className="rounded-full p-1.5 text-success hover:bg-success-soft"><Check className="size-4" /></button>
          )}
          <button type="button" title={t("grid.viewSheet")} aria-label={t("grid.viewSheet")} onClick={() => h.view(r.id)}
            className="rounded-full p-1.5 text-muted hover:bg-surface-2 hover:text-fg"><Eye className="size-4" /></button>
        </div>
      </td>
      <td className="tabular border-b border-border px-2 text-center">{r.status === "failed" ? <Badge tone="danger">{t("sc.status.failed")}</Badge> : r.score == null ? "—" : <span dir="ltr">{r.score}</span>}</td>
      {multiV && (
        <td className="border-b border-border px-1 text-center">
          <Select compact aria-label={t("ex.version")} title={r.exam_version ? t("ex.version") : t("flag.version_missing")} value={r.exam_version ?? ""}
            onChange={(e) => h.version(r, e.target.value)}
            className={cn(keyBy === "version" || !keyBy ? "w-14 font-bold" : "w-36", !r.exam_version && KIND_STYLE.noid)}>
            <option value="">?</option>
            {versions.map((v) => <option key={v} value={v}>{keyBy === "version" || !keyBy ? v : groupLabel(keyBy, v, t)}</option>)}
          </Select>
        </td>
      )}
      {r.status === "failed" ? (
        <td colSpan={questions.length} className="border-b border-border px-3 text-[12px] text-danger">{r.error_message}</td>
      ) : <>{c0 > 0 && <td aria-hidden className="border-b border-border p-0" />}{r.cells.slice(c0, c1).map((c, k) => {
        const ci = c0 + k;
        const q = questions[ci];
        const qkey = multiV ? (keys?.[r.exam_version ?? ""]?.[String(q.q)] ?? "") : q.key;
        const right = showCorrect && qkey && c.v && c.k !== "unclear" ? (c.v.length === 1 && qkey.includes(c.v) ? "text-success font-bold" : "text-danger font-bold") : "";
        return (
          <td key={ci} className="border-b border-border p-0.5" style={{ width: COL_W, minWidth: COL_W, maxWidth: COL_W }}>
            <button type="button" dir="ltr" data-cell={`${ri}:${ci}`} onClick={() => h.selCell(ri, ci)} title={c.u ? t("grid.autoWrong") : undefined}
              className={cn("relative flex h-8 w-full min-w-[30px] items-center justify-center rounded-lg font-semibold", KIND_STYLE[c.k], right,
                selCol === ci && "outline outline-2 outline-offset-0 outline-accent")}>
              {cellText(c)}
              {c.u ? <span className="absolute end-0.5 top-0.5 size-1.5 rounded-full bg-amber-500" /> : null}
            </button>
          </td>
        );
      })}{c1 < questions.length && <td aria-hidden className="border-b border-border p-0" />}</>}
    </tr>
  );
});

function StatusDot({ status }: { status: GridRow["status"] }) {
  const { t } = useI18n();
  const color = { pending: "bg-border-strong", processed: "bg-success", approved: "bg-accent", needs_review: "bg-amber-500", failed: "bg-danger" }[status];
  return <span title={t(`sc.status.${status}` as TKey)} className={cn("inline-block size-2.5 shrink-0 rounded-full", color)} />;
}

/** Step 1 card: read the model-answer sheet and turn it into the answer key. */
export function KeySheetCard({ examId, keyed, total, onSaved, versions = ["A"], keyBy, keyedBy }: { examId: number; keyed: number; total: number; onSaved: () => void; versions?: string[]; keyBy?: "version" | "stage" | "shift"; keyedBy?: Record<string, number> }) {
  const { t } = useI18n();
  const toast = useToast();
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const work = useWorkProgress(busy);
  const [read, setRead] = useState<KeyRead>();
  const [answers, setAnswers] = useState<Record<number, string | null>>({});
  const [keyVersion, setKeyVersion] = useState("A");
  const [target, setTarget] = useState(versions[0]);
  useEffect(() => { if (!versions.includes(target)) setTarget(versions[0]); }, [versions, target]);
  const label = (v: string) => (!keyBy || keyBy === "version" ? t("grid.form", { v }) : groupLabel(keyBy, v, t));
  const addGroup = async () => {
    try {
      await api.exams.update(examId, { versions: versions.length + 1 });
      toast("success", t("grid.formAdded"));
      onSaved();
    } catch (e) {
      toast("error", (e as Error).message);
    }
  };

  const handle = async (file: { path: string } | { name: string; data_base64: string }) => {
    setBusy(true);
    try {
      const r = await api.scan.readKey(examId, file);
      setRead(r);
      setKeyVersion(r.version && versions.includes(r.version) ? r.version : target);
      setAnswers(Object.fromEntries(r.answers.map((a) => [a.question, a.answer])));
    } catch (e) {
      toast("error", (e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const keyDrop = useDropZone<HTMLDivElement>(["pdf", "png", "jpg", "jpeg", "tif", "tiff", "bmp"], (f) => { if (!busy && f[0]) void handle(f[0]); });
  const pick = async () => {
    if (isTauri()) {
      const p = await pickOpenPaths(["pdf", "png", "jpg", "jpeg", "tif", "tiff", "bmp"], "Scan");
      if (p?.[0]) await handle({ path: p[0] });
    } else ref.current?.click();
  };
  const unresolved = Object.values(answers).filter((v) => v == null).length;
  const save = async () => {
    try {
      await api.exams.setKey(examId, Object.fromEntries(Object.entries(answers).map(([q, v]) => [q, v ?? ""])), keyVersion);
      toast("success", t("ex.keySaved"));
      setRead(undefined);
      onSaved();
    } catch (e) {
      toast("error", (e as Error).message);
    }
  };
  const done = versions.every((v) => (keyedBy?.[v] ?? (v === "A" ? keyed : 0)) === total) && total > 0;

  return (
    <Card ref={keyDrop.ref} className={cn("relative flex flex-col gap-3 p-5", done && "border-accent/40")}>
      <DropHint over={keyDrop.over} label={t("drop.key")} />
      <div className="flex items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-accent-soft text-accent-strong"><KeyRound className="size-5" /></span>
        <div className="min-w-0 flex-1">
          <div className="text-[15px] font-semibold">{t("grid.step1")}</div>
          <p className="text-[12.5px] text-muted">{t("grid.step1Hint")}</p>
        </div>
        {done && <Badge tone="success">{t("grid.keyReady", { n: keyed })}</Badge>}
      </div>
      <input ref={ref} type="file" accept=".pdf,.png,.jpg,.jpeg,.tif,.tiff,.bmp" className="hidden" onChange={async (e) => {
        const f = e.target.files?.[0];
        e.target.value = "";
        if (f) await handle({ name: f.name, data_base64: await fileToBase64(f) });
      }} />
      {/* One model answer per form (A, B, ...) or group; pick which one to upload. */}
      <div className="flex flex-wrap items-center gap-1.5">
        {versions.map((v) => {
          const n = keyedBy?.[v] ?? (v === "A" ? keyed : 0);
          const ok = n === total && total > 0;
          return (
            <button key={v} type="button" onClick={() => setTarget(v)} aria-pressed={target === v}
              className={cn("u-press flex items-center gap-1.5 rounded-full border px-3 py-1 text-[12.5px] font-medium transition-colors",
                target === v ? "border-accent bg-accent-soft text-accent-strong" : "border-border hover:bg-surface-2")}>
              <span className={cn("size-2 rounded-full", ok ? "bg-success" : n ? "bg-warning" : "bg-border-strong")} />
              {label(v)}
              <span className="tabular text-[11px] text-muted">{ok ? "✓" : `${n}/${total}`}</span>
            </button>
          );
        })}
        {versions.length < 4 && (
          <button type="button" onClick={addGroup} className="u-press rounded-full border border-dashed border-border-strong px-3 py-1 text-[12.5px] text-muted hover:border-accent hover:text-accent-strong">
            + {!keyBy || keyBy === "version" ? t("grid.addForm") : t("grid.addGroup")}
          </button>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant={done ? "secondary" : "primary"} size="lg" onClick={pick} disabled={busy}>{busy ? <Spinner /> : done ? <RotateCcw /> : <FileUp />}{versions.length > 1 ? t("grid.uploadKeyFor", { f: label(target) }) : done ? t("grid.replaceKey") : t("grid.uploadKey")}</Button>
        <Button variant="ghost" onClick={() => navigate(`/exams/${examId}`)}>{t("grid.typeKey")}</Button>
      </div>
      <ProgressLine value={work} label={t("prog.readingKey")} />
      <Dialog open={!!read} onClose={() => setRead(undefined)} title={t("grid.confirmKey")} className="w-[min(94vw,760px)]"
        footer={<><Button variant="ghost" onClick={() => setRead(undefined)}>{t("common.cancel")}</Button>
          <Button variant="primary" disabled={unresolved > 0} onClick={save}><FileCheck2 />{t("grid.saveKey")}{unresolved ? ` (${unresolved} ?)` : ""}</Button></>}>
        {read && (
          <div className="space-y-3">
            <p className="text-[13px] text-muted">{t("grid.confirmKeyHint")}</p>
            {versions.length > 1 && (
              <div className="flex flex-wrap items-center gap-2 rounded-xl bg-accent-soft/50 px-3 py-2 text-[13px]">
                <span>{t("grid.keyForVersion")}</span>
                <Segmented value={keyVersion} onChange={setKeyVersion} options={versions.map((v) => ({ value: v, label: !keyBy || keyBy === "version" ? v : groupLabel(keyBy, v, t) }))} />
                {read.version ? <span className="text-[12px] text-muted">{t("grid.versionRead", { v: read.version })}</span> : <span className="text-[12px] text-warning">{t("grid.versionNotRead")}</span>}
              </div>
            )}
            <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-1.5">
              {read.answers.map((a) => {
                const v = answers[a.question];
                return (
                  <div key={a.question} dir="ltr" className={cn("flex items-center gap-1 rounded-xl border px-2 py-1", v == null ? "border-amber-500/60 bg-amber-400/20" : v.length > 1 ? "border-rose-500/50 bg-rose-500/15" : "border-border")}>
                    <span className="tabular w-6 text-[12px] font-semibold text-muted">{a.question}</span>
                    {"ABCDE".slice(0, a.options).split("").map((L) => (
                      <button key={L} type="button" onClick={() => setAnswers((s) => ({ ...s, [a.question]: (s[a.question] ?? "").includes(L) ? (s[a.question] ?? "").replace(L, "") : [...((s[a.question] ?? "") + L)].sort().join("") }))}
                        className={cn("size-6 rounded-full border text-[11px] font-bold", v?.includes(L) ? "border-accent bg-accent text-accent-fg" : "border-border-strong text-muted")}>{L}</button>
                    ))}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </Dialog>
    </Card>
  );
}
