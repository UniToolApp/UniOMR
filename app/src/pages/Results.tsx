import { ChevronLeft, ChevronRight, Filter, CheckCircle2, CheckSquare, FileArchive, Presentation, SlidersHorizontal, X, ClipboardCopy, Copy, Eye, FileSpreadsheet, FileText, Hash, Printer, ScanLine, TableProperties, UserPen } from "lucide-react";
import { useContextMenu } from "@/components/ui/contextmenu";
import { useColumns } from "@/components/ui/columns";
import { SelectionBar } from "@/components/ui/selectionbar";
import { useNavPrefs } from "@/lib/navprefs";
import { groupLabel, groupTitle } from "@/lib/groups";
import { SimilarityView } from "./Similarity";
import { RemarkCompare } from "./RemarkCompare";
import { useEffect, useMemo, useState, useRef } from "react";
import { ErrorPanel } from "@/components/shell/EngineError";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input, Select } from "@/components/ui/input";
import { Badge, Card, CardHeader, EmptyState, PageHeader, Segmented, Spinner, Switch } from "@/components/ui/misc";
import { Odometer, PageSkeleton, ProgressLine, TableSkeleton, useWorkProgress } from "@/components/ui/motion";
import { VirtualRows } from "@/components/ui/virtual";
import { useToast } from "@/components/ui/toast";
import { api, saveGenerated } from "@/lib/engine";
import { useI18n, type TKey } from "@/lib/i18n";
import { navigate } from "@/lib/router";
import type { GroupsResult, QuestionStat, ResultRow, ResultSummary, StudentResult } from "@/lib/types";
import { useAsync } from "@/lib/useAsync";
import { cn } from "@/lib/utils";
import { ExamPicker, NoExams } from "./Scan";
import { QuestionHover, StudentHover, forgetCards } from "./StudentCard";
import { BoxPlotCard, CurveDialog, KeySuspectBanner, PresentButton, ReliabilityCard } from "./ResultsExtras";
import { Hint } from "@/components/ui/hint";
import { useViewState } from "@/lib/viewstate";
import { dropToken, matches, parseSearch, type Filter as SearchFilter } from "@/lib/smartsearch";
import { useOnUndone } from "@/lib/undo";

export function ResultsPage({ examId }: { examId?: number }) {
  const { t } = useI18n();
  const exams = useAsync(() => api.exams.list(), []);
  if (exams.error) return <ErrorPanel error={exams.error} onRetry={exams.reload} />;
  return (
    <>
      <PageHeader title={t("rs.title")} subtitle={t("rs.subtitle")} actions={exams.data?.length ? <ExamPicker value={examId} base="results" /> : undefined} />
      {exams.data && !exams.data.length ? <NoExams /> : examId ? <ResultsView key={examId} examId={examId} /> : <PageSkeleton header={false} />}
    </>
  );
}

/** A figure; click it to copy the value (a small check confirms). */
function Stat({ label, value }: { label: string; value: string | number | null | undefined }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    if (value == null) return;
    try { await navigator.clipboard.writeText(String(value)); setCopied(true); window.setTimeout(() => setCopied(false), 1200); } catch { /* clipboard unavailable */ }
  };
  return (
    <Card role="button" tabIndex={0} title={t("hc.copyStat")} onClick={() => void copy()} onKeyDown={(e) => { if (e.key === "Enter") void copy(); }}
      className="u-lift relative cursor-copy px-4 py-3 transition-colors hover:border-accent/40">
      <div className="text-[12px] text-muted">{label}</div><div className="mt-0.5"><Odometer value={value} className="text-xl font-semibold" /></div>
      {copied && <span className="u-pop absolute end-2 top-2 flex size-5 items-center justify-center rounded-full bg-success text-white"><CheckCircle2 className="size-3.5" /></span>}
    </Card>
  );
}

function ResultsView({ examId }: { examId: number }) {
  const { t } = useI18n();
  const summary = useAsync(() => api.results.summary(examId), [examId]);
  const exam = useAsync(() => api.exams.get(examId), [examId]);
  // Each exam remembers its tab and score-range filter between visits.
  const [tab, setTab] = useViewState<"students" | "questions" | "groups" | "similarity" | "remark">(`results.${examId}.tab`, "students");
  const [range, setRange] = useViewState<[number, number] | null>(`results.${examId}.range`, null);
  const [curveOpen, setCurveOpen] = useState(false);
  const [rev, setRev] = useState(0);
  const refresh = () => { forgetCards(); summary.reload(); setRev((r) => r + 1); };
  const tableRef = useRef<HTMLDivElement>(null);
  useOnUndone(refresh);
  if (summary.error) return <ErrorPanel error={summary.error} onRetry={summary.reload} />;
  const s = summary.data;
  if (!s) return <PageSkeleton header={false} stats={8} rows={6} />;
  const pct = (v: number | null) => (v == null ? "—" : `${v}%`);
  return (
    <>
      {s.graded > 0 && (
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <Button data-shortcut="results.curve" data-hint="curve" onClick={() => setCurveOpen(true)} className={cn(s.curve && "border-accent/60 text-accent-strong")}>
            <SlidersHorizontal />{t("cv.button")}{s.curve && <Badge tone="accent">{t("cv.active")}</Badge>}
          </Button>
          <span data-hint="present" className="contents"><PresentButton examId={examId} examName={exam.data?.name ?? ""} /></span>
          <Hint id="curve" title="hint.curve.t" text="hint.curve.b" />
          <Hint id="present" title="hint.present.t" text="hint.present.b" delay={1600} />
        </div>
      )}
      {curveOpen && <CurveDialog examId={examId} current={s.curve} onClose={() => setCurveOpen(false)} onApplied={refresh} />}
      {s.graded > 0 && <KeySuspectBanner key={rev} examId={examId} versions={exam.data?.version_letters?.length ?? 1} onChanged={refresh} />}
      <div className="u-stagger mb-4 grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
        <Stat label={t("rs.graded")} value={`${s.graded}${s.enrolled ? ` / ${s.enrolled}` : ""}`} />
        <Stat label={t("rs.mean")} value={pct(s.mean)} />
        <Stat label={t("rs.median")} value={pct(s.median)} />
        <Stat label={t("rs.stdev")} value={s.stdev} />
        <Stat label={t("rs.highest")} value={pct(s.highest)} />
        <Stat label={t("rs.lowest")} value={pct(s.lowest)} />
        <Stat label={t("rs.passRate")} value={pct(s.pass_rate)} />
        <Stat label={t("rs.absent")} value={s.enrolled ? s.absent : "—"} />
      </div>
      {s.reliability && <ReliabilityCard r={s.reliability} />}
      {s.papers.review > 0 && (
        <div className="mb-4 flex items-center gap-3 rounded-lg border border-warning/30 bg-warning-soft px-4 py-2.5 text-[13px]">
          <Badge tone="warning">{s.papers.review}</Badge>{t("sc.status.needs_review")}
          <Button size="sm" className="ms-auto" onClick={() => navigate(`/scan/${examId}`)}>{t("sc.review")}</Button>
        </div>
      )}
      {!s.graded ? <Card><EmptyState icon={<FileText />} title={t("rs.empty")} steps={[t("es.rs.1"), t("es.rs.2"), t("es.rs.3")]} tip={t("es.rs.tip")} action={<Button variant="primary" onClick={() => navigate(`/scan/${examId}`)}>{t("ex.scanNow")}</Button>} /></Card> : (
        <>
          <div className="mb-4 grid gap-4 lg:grid-cols-2 2xl:grid-cols-3">
            <Distribution s={s} active={range} onPick={(r) => { setRange(r); setTab("students"); window.setTimeout(() => tableRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50); }} />
            <BoxPlotCard s={s} />
            <Card>
              <CardHeader title={t("rs.grades")} />
              <ul className="space-y-1.5 p-4">
                {s.grade_distribution.map((g, i) => (
                  <li key={g.grade} className="flex items-center gap-3 text-[12.5px]">
                    <span className="w-40 truncate" dir="auto">{g.grade}</span>
                    <div className="h-3 flex-1 overflow-hidden rounded bg-surface-2"><div className="u-grow-x h-full rounded bg-accent/80" style={{ width: `${s.graded ? (100 * g.count) / s.graded : 0}%`, animationDelay: `${i * 70}ms` }} /></div>
                    <span className="tabular w-8 text-end">{g.count}</span>
                  </li>
                ))}
              </ul>
            </Card>
          </div>
          <Segmented className="mb-3" value={tab} onChange={setTab} options={[
            { value: "students", label: t("rs.tab.students") }, { value: "questions", label: t("rs.tab.questions") },
            { value: "groups", label: t("rs.tab.groups") }, { value: "similarity", label: t("rs.tab.similarity") }, { value: "remark", label: t("rs.tab.remark") },
          ]} />
          <div ref={tableRef} />
          {tab === "students" && <StudentTable key={rev} examId={examId} passPct={s.pass_percentage} range={range} onClearRange={() => setRange(null)} />}
          {tab === "questions" && <QuestionTable key={rev} examId={examId} versions={exam.data?.version_letters ?? ["A"]} keyBy={exam.data?.key_by} />}
          {tab === "groups" && <GroupsView examId={examId} />}
          {tab === "similarity" && <SimilarityView examId={examId} />}
          {tab === "remark" && <RemarkCompare examId={examId} />}
        </>
      )}
    </>
  );
}

function Distribution({ s, active, onPick }: { s: ResultSummary; active: [number, number] | null; onPick: (r: [number, number] | null) => void }) {
  const { t } = useI18n();
  const max = Math.max(1, ...s.histogram.map((h) => h.count));
  return (
    <Card>
      <CardHeader title={t("rs.distribution")} description={t("rs.histTip")} />
      <div dir="ltr" className="flex h-40 items-end gap-1.5 px-5 pb-2 pt-4">
        {s.histogram.map((h, i) => (
          <button type="button" key={h.from} disabled={!h.count} onClick={() => onPick(active?.[0] === h.from ? null : [h.from, h.to])}
            className={cn("group flex flex-1 flex-col items-center gap-1 rounded-t transition-opacity", h.count && "cursor-pointer", active && active[0] !== h.from && "opacity-40")}>
            <span className="tabular u-fade text-[11px] text-muted" style={{ animationDelay: `${300 + i * 45}ms` }}>{h.count || ""}</span>
            <div className={cn("u-grow-y w-full rounded-t transition-[filter] group-hover:brightness-110", h.from >= s.pass_percentage ? "bg-accent" : "bg-danger/60")}
              style={{ height: `${(100 * h.count) / max}px`, animationDelay: `${i * 45}ms` }} />
          </button>
        ))}
      </div>
      <div dir="ltr" className="flex gap-1.5 px-5 pb-3 text-[10.5px] text-muted">{s.histogram.map((h) => <span key={h.from} className="flex-1 text-center">{h.from}</span>)}</div>
    </Card>
  );
}

/** Last scores seen per exam, so a regrade (curve, key fix) can show what moved. */
const lastSeen = new Map<number, Map<number, number>>();

function StudentTable({ examId, passPct, range, onClearRange }: { examId: number; passPct: number; range?: [number, number] | null; onClearRange?: () => void }) {
  const { t, lang } = useI18n();
  const toast = useToast();
  const menu = useContextMenu();
  const { prefs } = useNavPrefs();
  const [search, setSearch] = useViewState(`results.${examId}.search`, "");
  const [dept, setDept] = useState("");
  const [q, setQ] = useState({ search, dept });
  const parsed = useMemo(() => parseSearch(q.search), [q.search]);
  useEffect(() => {
    const h = setTimeout(() => setQ({ search, dept }), 250);
    return () => clearTimeout(h);
  }, [search, dept]);
  const rows = useAsync(() => api.results.list(examId, parsed.text, q.dept), [examId, parsed.text, q.dept]);
  const all = useAsync(() => api.results.list(examId), [examId]);
  const total = all.data?.length;
  const depts = useMemo(() => [...new Set((all.data ?? []).map((r) => r.department).filter(Boolean))] as string[], [all.data]);
  // Scores that changed since this exam's table was last shown: those rows
  // flash and carry a small +/- for a few seconds.
  const [deltas, setDeltas] = useState<Map<number, number>>(new Map());
  useEffect(() => {
    if (!all.data) return;
    const before = lastSeen.get(examId);
    const now = new Map(all.data.map((r) => [r.paper_id, r.percentage]));
    lastSeen.set(examId, now);
    if (!before) return;
    const d = new Map<number, number>();
    for (const [id, p] of now) { const b = before.get(id); if (b != null && Math.abs(p - b) >= 0.01) d.set(id, Math.round((p - b) * 100) / 100); }
    if (!d.size) return;
    setDeltas(d);
    const h = window.setTimeout(() => setDeltas(new Map()), 6000);
    return () => window.clearTimeout(h);
  }, [all.data, examId]);
  const [detail, setDetail] = useState<ResultRow>();
  const scrollRef = useRef<HTMLDivElement>(null);
  // Selection: click the box, Shift-click for a range.
  const [sel, setSel] = useState<Set<number>>(new Set());
  const anchor = useRef<number | null>(null);
  useEffect(() => { setSel(new Set()); }, [examId]);
  const list = useMemo(() => (rows.data ?? []).filter((r) => (!range || (r.percentage >= range[0] && (r.percentage < range[1] || (range[1] === 100 && r.percentage <= 100))))
    && parsed.filters.every((f) => matches(r, f, passPct))), [rows.data, range, parsed, passPct]);
  // Drag over the checkboxes to select (or unselect) many rows in one go.
  const drag = useRef<boolean | null>(null);
  useEffect(() => { const up = () => { drag.current = null; }; window.addEventListener("pointerup", up); return () => window.removeEventListener("pointerup", up); }, []);
  const dragOver = (id: number) => {
    if (drag.current == null) return;
    const on = drag.current;
    setSel((cur) => { if (cur.has(id) === on) return cur; const n = new Set(cur); if (on) n.add(id); else n.delete(id); return n; });
  };
  const toggle = (id: number, shift: boolean) => {
    setSel((cur) => {
      const n = new Set(cur);
      if (shift && anchor.current != null) {
        const ids = list.map((r) => r.paper_id);
        const [a, b] = [ids.indexOf(anchor.current), ids.indexOf(id)].sort((x, y) => x - y);
        ids.slice(a, b + 1).forEach((x) => n.add(x));
      } else if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
    anchor.current = id;
  };
  const allOn = list.length > 0 && list.every((r) => sel.has(r.paper_id));
  const chosen = list.filter((r) => sel.has(r.paper_id));
  const copy = async (text: string) => {
    try { await navigator.clipboard.writeText(text); toast("success", t("cm.copied")); } catch { toast("error", t("cm.copyFailed")); }
  };
  const tsv = (rs: ResultRow[]) => [[t("st.number"), t("st.name"), t("st.department"), t("sc.score"), "%", t("rs.grade")].join("\t"),
    ...rs.map((r) => [r.student_number ?? r.student_number_read ?? "", r.full_name ?? "", r.department ?? "", r.score, r.percentage, r.grade].join("\t"))].join("\n");
  const printSheets = async (rs: ResultRow[]) => {
    try {
      await saveGenerated((o) => api.reports.pdf({ exam_id: examId, kind: "students", lang, paper_ids: rs.map((r) => r.paper_id), ...o }),
        rs.length === 1 ? `${rs[0].full_name ?? rs[0].paper_id}.pdf` : `${t("sel.sheets")}-${rs.length}.pdf`, "pdf", "application/pdf");
    } catch (e) { toast("error", (e as Error).message); }
  };
  const zip = async (rs: ResultRow[]) => {
    try {
      await saveGenerated((o) => api.reports.studentsZip({ exam_id: examId, lang, paper_ids: rs.map((r) => r.paper_id), ...o }), `${t("sel.sheets")}-${rs.length}.zip`, "zip", "application/zip");
    } catch (e) { toast("error", (e as Error).message); }
  };
  const rowMenu = (e: React.MouseEvent, r: ResultRow) => menu(e, [
    { heading: r.full_name ?? t("rs.unknownStudent") },
    { label: t("cm.details"), icon: Eye, onClick: () => setDetail(r) },
    { label: t("cm.openSheet"), icon: ScanLine, onClick: () => navigate(`/scan/${r.exam_id}/review/${r.paper_id}`) },
    { label: t("cm.editId"), icon: UserPen, onClick: () => navigate(`/scan/${r.exam_id}/review/${r.paper_id}`) },
    { label: t("cm.printSheet"), icon: Printer, onClick: () => void printSheets([r]) },
    { separator: true },
    { label: t("cm.copyScore"), icon: Copy, hint: `${r.score}/${r.max_score}`, onClick: () => void copy(`${r.score}`) },
    { label: t("cm.copyId"), icon: Hash, disabled: !(r.student_number ?? r.student_number_read), onClick: () => void copy(String(r.student_number ?? r.student_number_read ?? "")) },
    { label: t("cm.copyRow"), icon: ClipboardCopy, onClick: () => void copy(tsv([r])) },
    { separator: true },
    { label: t(sel.has(r.paper_id) ? "cm.unselect" : "cm.select"), icon: CheckSquare, onClick: () => toggle(r.paper_id, false) },
  ]);
  const columns = useColumns<ResultRow>("results.students", useMemo(() => [
    { key: "rank", label: t("rs.rank"), width: 64, render: (r: ResultRow) => <span className="tabular font-semibold">{r.rank}</span> },
    { key: "number", label: t("st.number"), width: 120, render: (r: ResultRow) => <span className="tabular">{r.student_number ?? r.student_number_read ?? "—"}</span> },
    { key: "name", label: t("st.name"), width: 240, required: true, render: (r: ResultRow) => <StudentHover paperId={r.paper_id} examId={r.exam_id} rank={r.rank} total={total}><span className="font-medium decoration-dotted underline-offset-4 hover:underline" dir="auto">{r.full_name ?? t("rs.unknownStudent")}</span></StudentHover> },
    { key: "department", label: t("st.department"), width: 150, render: (r: ResultRow) => <span dir="auto">{r.department}</span> },
    { key: "correct", label: t("rs.correct"), width: 72, render: (r: ResultRow) => <span className="tabular text-success">{r.correct}</span> },
    { key: "wrong", label: t("rs.wrong"), width: 72, render: (r: ResultRow) => <span className="tabular text-danger">{r.incorrect}</span> },
    { key: "blank", label: t("rs.blank"), width: 72, render: (r: ResultRow) => <span className="tabular text-muted">{r.unanswered}</span> },
    { key: "score", label: t("sc.score"), width: 210, render: (r: ResultRow) => <ScoreCell r={r} pass={passPct} delta={deltas.get(r.paper_id)} /> },
    { key: "grade", label: t("rs.grade"), width: 160, render: (r: ResultRow) => <span dir="auto">{r.grade}</span> },
  ], [t, total, passPct, deltas]));
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-2 border-b border-border p-3">
        <Input data-shortcut="results.search" data-hint="search" className="max-w-xs" dir="auto" placeholder={t("rs.smartSearch")} value={search} onChange={(e) => setSearch(e.target.value)} />
        <Hint id="search" title="hint.search.t" text="hint.search.b" delay={2400} />
        {parsed.filters.map((f) => (
          <span key={f.token} className="u-pop flex items-center gap-1.5 rounded-full border border-accent/40 bg-accent-soft px-2.5 py-1 text-[12px] text-accent-strong">
            <Filter className="size-3" />{filterLabel(f, t, passPct)}
            <button type="button" aria-label={t("rs.clearFilter")} onClick={() => { const v = dropToken(search, f.token); setSearch(v); setQ((x) => ({ ...x, search: v })); }} className="rounded-full hover:bg-accent/15"><X className="size-3" /></button>
          </span>
        ))}
        <Select className="w-48" value={dept} onChange={(e) => setDept(e.target.value)}>
          <option value="">{t("st.allDepartments")}</option>{depts.map((d) => <option key={d}>{d}</option>)}
        </Select>
        {range && (
          <span className="u-pop flex items-center gap-1.5 rounded-full border border-accent/40 bg-accent-soft px-3 py-1 text-[12.5px] text-accent-strong">
            {t("rs.filterRange", { from: range[0], to: range[1] })}
            <button type="button" aria-label={t("rs.clearFilter")} onClick={onClearRange} className="rounded-full hover:bg-accent/15"><X className="size-3.5" /></button>
          </span>
        )}
        <span className="ms-auto text-[12px] text-muted">{t("col.tip")}</span>
      </div>
      <div ref={scrollRef} className="max-h-[60vh] overflow-auto">
        <table className="w-full table-fixed text-[13px]" style={{ minWidth: columns.width + 44 }}>
          {columns.colgroup(44)}
          <thead className="sticky top-0 z-10 bg-surface-2 text-[12px] text-muted">
            <tr>
              <th className="px-3 py-2" onContextMenu={columns.headerMenu}>
                <input type="checkbox" aria-label={t("sel.all")} checked={allOn} onChange={() => setSel(allOn ? new Set() : new Set(list.map((r) => r.paper_id)))} className="size-4 accent-[var(--accent)]" />
              </th>
              {columns.headers}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            <VirtualRows items={list} scrollRef={scrollRef} colSpan={columns.cols.length + 1}>{(r) => (
              <tr key={r.paper_id} className={cn("cursor-pointer transition-colors", sel.has(r.paper_id) ? "bg-accent-soft/70" : "hover:bg-surface-2/60",
                deltas.has(r.paper_id) && (deltas.get(r.paper_id)! > 0 ? "u-flash-up" : "u-flash-down"))}
                onClick={() => setDetail(r)} onContextMenu={(e) => rowMenu(e, r)} onPointerEnter={() => dragOver(r.paper_id)}>
                <td className="select-none px-3 py-2" onClick={(e) => { e.stopPropagation(); if (e.shiftKey) toggle(r.paper_id, true); }}
                  onPointerDown={(e) => { if (e.shiftKey || e.button !== 0) return; e.preventDefault(); const on = !sel.has(r.paper_id); drag.current = on; anchor.current = r.paper_id;
                    setSel((cur) => { const n = new Set(cur); if (on) n.add(r.paper_id); else n.delete(r.paper_id); return n; }); }}>
                  <input type="checkbox" aria-label={t("cm.select")} checked={sel.has(r.paper_id)} readOnly className="pointer-events-none size-4 accent-[var(--accent)]" />
                </td>
                {columns.cells(r)}
              </tr>
            )}</VirtualRows>
          </tbody>
        </table>
      </div>
      {chosen.length > 0 && (
        <SelectionBar count={chosen.length} lift={prefs.position === "bottom"} onClear={() => setSel(new Set())} actions={[
          { label: t("sel.print"), icon: Printer, onClick: () => void printSheets(chosen) },
          { label: t("sel.zip"), icon: FileArchive, onClick: () => void zip(chosen) },
          { label: t("sel.copy"), icon: ClipboardCopy, onClick: () => void copy(tsv(chosen)) },
          { label: t("sel.review"), icon: ScanLine, onClick: () => navigate(`/scan/${chosen[0].exam_id}/review/${chosen[0].paper_id}`) },
        ]} />
      )}
      {detail && <StudentDialog row={detail} list={list} onPick={setDetail} onClose={() => setDetail(undefined)} />}
    </Card>
  );
}

/** Score with a small bar; the tick marks the pass mark. After a regrade the
 *  change shows for a few seconds. */
function ScoreCell({ r, pass, delta }: { r: ResultRow; pass: number; delta?: number }) {
  const p = Math.max(0, Math.min(100, r.percentage));
  const ok = r.percentage >= pass;
  return (
    <span className="flex items-center gap-2">
      <span className="tabular shrink-0" dir="ltr">{Math.round(r.score * 100) / 100}<span className="text-muted">/{r.max_score}</span></span>
      <span className="relative h-1.5 min-w-10 flex-1 rounded-full bg-surface-2" aria-hidden>
        <span className={cn("absolute inset-y-0 start-0 rounded-full transition-[width] duration-700", ok ? "bg-success/80" : "bg-danger/75")} style={{ width: `${p}%` }} />
        <span className="absolute -inset-y-0.5 w-px bg-fg/45" style={{ insetInlineStart: `${pass}%` }} />
      </span>
      <span className={cn("tabular w-11 shrink-0 text-end text-[12px] font-semibold", ok ? "text-success" : "text-danger")} dir="ltr">{r.percentage}%</span>
      {delta != null && (
        <span className={cn("u-pop tabular shrink-0 rounded px-1 text-[11px] font-semibold", delta > 0 ? "bg-success-soft text-success" : "bg-danger-soft text-danger")} dir="ltr">
          {delta > 0 ? "▲ +" : "▼ "}{delta}
        </span>
      )}
    </span>
  );
}

function filterLabel(f: SearchFilter, t: ReturnType<typeof useI18n>["t"], pass: number): React.ReactNode {
  const n = (x: string) => <bdi dir="ltr">{x}</bdi>;
  switch (f.kind) {
    case "gt": return n(`> ${f.n}%`);
    case "ge": return n(`≥ ${f.n}%`);
    case "lt": return n(`< ${f.n}%`);
    case "le": return n(`≤ ${f.n}%`);
    case "pass": return <>{t("rs.f.pass")} {n(`≥ ${pass}%`)}</>;
    case "fail": return <>{t("rs.f.fail")} {n(`< ${pass}%`)}</>;
    case "dept": return `${t("st.department")}: ${f.text}`;
    case "grade": return `${t("rs.grade")}: ${f.text}`;
  }
}

/** One student's answers. ← / → (or the buttons) step through the list as
 *  it is filtered and sorted on screen. */
function StudentDialog({ row, list, onPick, onClose }: { row: ResultRow; list: ResultRow[]; onPick: (r: ResultRow) => void; onClose: () => void }) {
  const { t, lang } = useI18n();
  const toast = useToast();
  const { data } = useAsync<StudentResult>(() => api.results.student(row.paper_id), [row.paper_id]);
  const i = list.findIndex((r) => r.paper_id === row.paper_id);
  const prev = i > 0 ? list[i - 1] : undefined, next = i >= 0 && i < list.length - 1 ? list[i + 1] : undefined;
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || (e.target as HTMLElement).closest("input, textarea, select")) return;
      const rtl = document.documentElement.dir === "rtl";
      // In Arabic the next student is to the left.
      if (e.key === (rtl ? "ArrowLeft" : "ArrowRight") && next) { e.preventDefault(); onPick(next); }
      else if (e.key === (rtl ? "ArrowRight" : "ArrowLeft") && prev) { e.preventDefault(); onPick(prev); }
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [prev, next, onPick]);
  return (
    <Dialog open onClose={onClose} title={<span dir="auto">{row.full_name ?? t("rs.unknownStudent")}</span>} className="w-[min(94vw,760px)]"
      footer={<>
        {list.length > 1 && i >= 0 && (
          <span className="me-auto flex items-center gap-1.5">
            <Button size="icon" variant="ghost" disabled={!prev} aria-label={t("rs.prevStudent")} title={t("rs.prevStudent")} onClick={() => prev && onPick(prev)}><ChevronLeft className="rtl:rotate-180" /></Button>
            <span className="tabular text-[12px] text-muted" dir="ltr">{i + 1} / {list.length}</span>
            <Button size="icon" variant="ghost" disabled={!next} aria-label={t("rs.nextStudent")} title={t("rs.nextStudent")} onClick={() => next && onPick(next)}><ChevronRight className="rtl:rotate-180" /></Button>
            <span className="ms-1 hidden text-[11.5px] text-muted sm:inline">{t("rs.arrowsHint")}</span>
          </span>
        )}
        <Button onClick={() => navigate(`/scan/${row.exam_id}/review/${row.paper_id}`)}>{t("sc.review")}</Button>
        <Button variant="primary" onClick={async () => {
          try { await saveGenerated((o) => api.reports.pdf({ exam_id: row.exam_id, kind: "students", lang, paper_ids: [row.paper_id], ...o }), `${row.full_name ?? row.paper_id}.pdf`, "pdf", "application/pdf"); }
          catch (e) { toast("error", (e as Error).message); }
        }}><FileText />PDF</Button>
      </>}>
      <div key={row.paper_id} className="u-fade">
        <div className="mb-3 flex flex-wrap gap-4 text-[13px]">
          <span>{t("sc.score")}: <b className="tabular">{row.score} / {row.max_score}</b> ({row.percentage}%)</span>
          <span dir="auto">{row.grade}</span><span>{t("rs.rank")} {row.rank}</span>
        </div>
        {!data ? <TableSkeleton rows={8} cols={5} /> : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(120px,1fr))] gap-1.5 text-[12.5px]">
            {data.answers.map((a) => (
              <div key={a.question} className={cn("flex items-center gap-2 rounded border px-2 py-1",
                a.outcome === "correct" ? "border-success/30 bg-success-soft" : a.outcome === "blank" ? "border-border" : a.outcome ? "border-danger/30 bg-danger-soft" : "border-border")}>
                <span className="tabular w-6 font-semibold text-muted">{a.question}</span>
                <span className="font-semibold">{a.answer || "–"}</span>
                <span className="ms-auto text-muted">{a.key}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </Dialog>
  );
}

function QuestionTable({ examId, versions, keyBy }: { examId: number; versions: string[]; keyBy?: "version" | "stage" | "shift" }) {
  const { t } = useI18n();
  const [version, setVersion] = useState(versions[0] ?? "A");
  const { data } = useAsync<QuestionStat[]>(() => api.results.questions(examId, version), [examId, version]);
  if (!data) return <TableSkeleton rows={8} cols={5} />;
  const keyed = data.filter((q) => q.p != null);
  const hardest = [...keyed].sort((a, b) => a.p! - b.p!).slice(0, 5);
  const wrong = [...keyed].sort((a, b) => (b.incorrect_pct ?? 0) - (a.incorrect_pct ?? 0)).slice(0, 5);
  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_300px]">
      {versions.length > 1 && (
        <div className="flex items-center gap-2 xl:col-span-2">
          <span className="text-[13px] text-muted">{groupTitle(keyBy, t)}</span>
          <Segmented value={version} onChange={setVersion} options={versions.map((v) => ({ value: v, label: !keyBy || keyBy === "version" ? v : groupLabel(keyBy, v, t) }))} />
        </div>
      )}
      <Card className="overflow-hidden">
        <div className="max-h-[65vh] overflow-auto">
          <table className="w-full text-[12.5px]">
            <thead className="sticky top-0 bg-surface-2 text-[12px] text-muted">
              <tr>{["rs.q", "rs.key", "rs.p", "rs.disc", "rs.options", "rs.distractors", "rs.blank"].map((k) => <th key={k} className="px-3 py-2 text-start font-medium">{t(k as TKey)}</th>)}</tr>
            </thead>
            <tbody className="u-stagger divide-y divide-border">
              {data.map((q) => (
                <tr key={q.question}>
                  <td className="tabular px-3 py-1.5 font-semibold"><QuestionHover q={q}><span className="decoration-dotted underline-offset-4 hover:underline">{q.question}</span></QuestionHover></td>
                  <td className="px-3 py-1.5 font-semibold text-accent-strong">{q.policy && q.policy !== "normal" ? <Badge tone="accent">{t(`ex.policy.${q.policy}` as TKey)}</Badge> : q.key || "—"}
                    {q.key_suspect && <span className="ms-1.5" title={t("ks.badgeTip", { letter: q.key_suspect.letter })}><Badge tone="warning">{t("ks.badge")} {q.key_suspect.letter}</Badge></span>}</td>
                  <td className="px-3 py-1.5">{q.p == null ? "—" : <><span className="tabular">{Math.round(q.p * 100)}%</span> {q.difficulty && <Badge tone={q.difficulty === "very_hard" ? "danger" : q.difficulty === "hard" ? "warning" : q.difficulty === "easy" ? "success" : "neutral"}>{t(`diff.${q.difficulty}` as TKey)}</Badge>}</>}</td>
                  <td className={cn("tabular px-3 py-1.5", q.discrimination != null && q.discrimination < 0.2 && "text-warning")}><span dir="ltr">{q.discrimination ?? "—"}</span></td>
                  <td className="px-3 py-1.5">
                    <div dir="ltr" className="flex h-5 w-56 overflow-hidden rounded bg-surface-2">
                      {q.options.map((o) => o.pct > 0 && (
                        <div key={o.letter} title={`${o.letter}: ${o.pct}%`} className={cn("flex items-center justify-center text-[10px] font-semibold", o.is_key ? "bg-accent text-accent-fg" : "bg-border-strong/70 text-fg")} style={{ width: `${o.pct}%` }}>
                          {o.pct >= 9 ? o.letter : ""}
                        </div>
                      ))}
                    </div>
                  </td>
                  <td className="px-3 py-1.5">
                    <span className="flex flex-wrap gap-1">
                      {q.options.filter((o) => o.distractor === "misleading").map((o) => (
                        <span key={o.letter} title={t("rs.dist.misleadingTip", { l: o.letter, u: o.upper ?? 0, w: o.lower ?? 0 })}><Badge tone="warning">{o.letter} {t("rs.dist.misleading")}</Badge></span>
                      ))}
                      {q.options.filter((o) => o.distractor === "dead").map((o) => (
                        <span key={o.letter} title={t("rs.dist.deadTip", { l: o.letter })}><Badge tone="neutral">{o.letter} {t("rs.dist.dead")}</Badge></span>
                      ))}
                    </span>
                  </td>
                  <td className="tabular px-3 py-1.5 text-muted">{q.blank_pct}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <div className="space-y-4">
        {([["rs.hardest", hardest, (q: QuestionStat) => `${Math.round(q.p! * 100)}%`], ["rs.mostWrong", wrong, (q: QuestionStat) => `${q.incorrect_pct}%${q.most_common_wrong ? ` → ${q.most_common_wrong.letter}` : ""}`]] as const).map(([title, list, fmt]) => (
          <Card key={title}>
            <CardHeader title={t(title)} />
            <ul className="divide-y divide-border">{list.map((q) => <li key={q.question} className="flex justify-between px-4 py-1.5 text-[13px]"><span>{t("rs.q")} {q.question} <span className="text-muted">({q.key})</span></span><span className="tabular">{fmt(q)}</span></li>)}</ul>
          </Card>
        ))}
      </div>
    </div>
  );
}

function GroupsView({ examId }: { examId: number }) {
  const { t } = useI18n();
  const [by, setBy] = useState<"department" | "section" | "stage" | "exam_version">("department");
  const { data } = useAsync<GroupsResult>(() => api.results.groups(examId, by), [examId, by]);
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center gap-3 border-b border-border px-5 py-3">
        <span className="text-[13px] text-muted">{t("gr.by")}</span>
        <Segmented value={by} onChange={setBy} options={(["department", "section", "stage", "exam_version"] as const).map((v) => ({ value: v, label: t(`gr.${v}` as TKey) }))} />
      </div>
      {!data ? <div className="p-4"><TableSkeleton rows={5} cols={4} /></div> : (
        <div className="overflow-auto">
          <table className="w-full text-[13px]">
            <thead className="bg-surface-2 text-[12px] text-muted">
              <tr>
                {["gr.group", "gr.count", "rs.mean", "rs.median", "rs.highest", "rs.lowest", "rs.passRate"].map((k) => <th key={k} className="px-3 py-2 text-start font-medium">{t(k as TKey)}</th>)}
                {data.grades.map((g) => <th key={g} className="px-3 py-2 text-start font-medium" dir="auto">{g}</th>)}
              </tr>
            </thead>
            <tbody className="u-stagger divide-y divide-border">
              {data.groups.map((g) => (
                <tr key={g.group}>
                  <td className="px-3 py-2 font-medium" dir="auto">{g.group}</td>
                  <td className="tabular px-3 py-2">{g.count}</td>
                  <td className="tabular px-3 py-2 font-semibold">{g.mean}%</td>
                  <td className="tabular px-3 py-2">{g.median}%</td>
                  <td className="tabular px-3 py-2">{g.highest}%</td>
                  <td className="tabular px-3 py-2">{g.lowest}%</td>
                  <td className="tabular px-3 py-2">{g.pass_rate}%</td>
                  {data.grades.map((gr) => <td key={gr} className="tabular px-3 py-2 text-muted">{g.grades[gr] ?? 0}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

export function ReportsPage({ examId }: { examId?: number }) {
  const { t, lang } = useI18n();
  const toast = useToast();
  const exams = useAsync(() => api.exams.list(), []);
  const [rlang, setRlang] = useState<"ar" | "en">(lang);
  const [busy, setBusy] = useState<string>();
  const [done, setDone] = useState<{ kind: string; file: string } | null>(null);
  const exam = exams.data?.find((e) => e.id === examId);
  if (exams.error) return <ErrorPanel error={exams.error} onRetry={exams.reload} />;
  const items: { kind: string; title: TKey; hint: TKey; ext: "xlsx" | "pdf" | "zip"; icon: typeof FileText }[] = [
    { kind: "excel", title: "rp.excel", hint: "rp.excelHint", ext: "xlsx", icon: FileSpreadsheet },
    { kind: "results", title: "rp.results", hint: "rp.resultsHint", ext: "pdf", icon: FileText },
    { kind: "students", title: "rp.students", hint: "rp.studentsHint", ext: "pdf", icon: FileText },
    { kind: "questions", title: "rp.questions", hint: "rp.questionsHint", ext: "pdf", icon: FileText },
    { kind: "statistics", title: "rp.statistics", hint: "rp.statisticsHint", ext: "pdf", icon: FileText },
    { kind: "groups", title: "rp.groups", hint: "rp.groupsHint", ext: "pdf", icon: FileText },
    { kind: "similarity", title: "rp.similarity", hint: "rp.similarityHint", ext: "pdf", icon: FileText },
    { kind: "presentation", title: "rp.presentation", hint: "rp.presentationHint", ext: "pdf", icon: Presentation },
    { kind: "zip", title: "rp.zip", hint: "rp.zipHint", ext: "zip", icon: FileArchive },
  ];
  const [exportOpen, setExportOpen] = useState(false);
  const run = async (kind: string, ext: string) => {
    if (!exam) return;
    setBusy(kind);
    try {
      const name = `${exam.name}-${kind}.${ext}`;
      const r = await saveGenerated(
        (o) => (kind === "excel" ? api.reports.excel({ exam_id: exam.id, lang: rlang, ...o })
          : kind === "zip" ? api.reports.studentsZip({ exam_id: exam.id, lang: rlang, ...o })
          : api.reports.pdf({ exam_id: exam.id, kind, lang: rlang, ...o })),
        name, ext, ext === "pdf" ? "application/pdf" : ext === "zip" ? "application/zip" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      );
      if (r) {
        toast("success", t("rp.done", { file: r.file_name }));
        setDone({ kind, file: r.file_name });
        window.setTimeout(() => setDone((d) => (d?.kind === kind ? null : d)), 6000);
      }
    } catch (e) {
      toast("error", (e as Error).message);
    } finally {
      setBusy(undefined);
    }
  };
  return (
    <>
      <PageHeader title={t("rp.title")} subtitle={t("rp.subtitle")} actions={exams.data?.length ? <ExamPicker value={examId} base="reports" /> : undefined} />
      {exams.data && !exams.data.length ? <NoExams /> : !exam ? <Spinner /> : (
        <>
          <div className="mb-4 flex items-center gap-3 text-[13px]"><span>{t("rp.lang")}</span>
            <Segmented value={rlang} onChange={setRlang} options={[{ value: "ar", label: "العربية" }, { value: "en", label: "English" }]} /></div>
          {!exam.graded && <p className="mb-4 text-[13px] text-warning">{t("rp.noResults")}</p>}
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {items.map((it) => (
              <ReportCard key={it.kind} icon={it.icon} title={t(it.title)} hint={t(it.hint)} busy={busy === it.kind}
                disabled={!exam.graded || !!busy} done={done?.kind === it.kind ? done.file : null} onRun={() => run(it.kind, it.ext)} />
            ))}
            <Card className="flex flex-col gap-3 border-accent/40 p-4">
              <div className="flex items-start gap-3">
                <TableProperties className="mt-0.5 size-5 text-accent" />
                <div><div className="font-semibold">{t("rp.export")}</div><div className="text-[12.5px] text-muted">{t("rp.exportHint")}</div></div>
              </div>
              <Button className="self-start" variant="primary" disabled={!exam.graded || !!busy} onClick={() => setExportOpen(true)}>{t("rp.exportChoose")}</Button>
            </Card>
          </div>
          <CustomExportDialog open={exportOpen} onClose={() => setExportOpen(false)} examId={exam.id} examName={exam.name} lang={rlang} />
        </>
      )}
    </>
  );
}

/** One report: while it is being made a progress line fills up, then a
 *  check mark with the file name appears for a few seconds. */
function ReportCard({ icon: Icon, title, hint, busy, disabled, done, onRun }: {
  icon: typeof FileText; title: string; hint: string; busy: boolean; disabled: boolean; done: string | null; onRun: () => void;
}) {
  const { t } = useI18n();
  const work = useWorkProgress(busy);
  return (
    <Card className={cn("flex flex-col gap-3 p-4 transition-colors duration-300", busy && "border-accent/50", done && "border-success/50")}>
      <div className="flex items-start gap-3">
        <Icon className={cn("mt-0.5 size-5 text-accent", busy && "animate-pulse")} />
        <div><div className="font-semibold">{title}</div><div className="text-[12.5px] text-muted">{hint}</div></div>
      </div>
      <ProgressLine value={work} label={busy ? t("rp.making") : undefined} />
      {done && !busy && (
        <div className="u-pop flex items-center gap-2 rounded-lg bg-success/10 px-3 py-2 text-[12.5px] text-success">
          <CheckCircle2 className="size-4 shrink-0" /><span className="min-w-0 truncate" dir="auto">{t("rp.ready", { file: done })}</span>
        </div>
      )}
      <Button className="self-start" variant="primary" disabled={disabled} onClick={onRun}>{busy ? <Spinner /> : null}{busy ? t("rp.making") : t("rp.generate")}</Button>
    </Card>
  );
}

function CustomExportDialog({ open, onClose, examId, examName, lang }: { open: boolean; onClose: () => void; examId: number; examName: string; lang: "ar" | "en" }) {
  const { t } = useI18n();
  const toast = useToast();
  const cols = useAsync(() => api.reports.exportColumns(), []);
  const [chosen, setChosen] = useState<string[] | null>(null);
  const [fmt, setFmt] = useState<"xlsx" | "csv">("xlsx");
  const [absent, setAbsent] = useState(true);
  const [busy, setBusy] = useState(false);
  const list = chosen ?? cols.data?.default ?? [];
  const label = (k: string) => { const c = cols.data?.columns.find((x) => x.key === k); return c ? (lang === "ar" ? c.ar : c.en) : k; };
  const move = (k: string, d: number) => {
    const i = list.indexOf(k), j = i + d;
    if (j < 0 || j >= list.length) return;
    const n = [...list]; [n[i], n[j]] = [n[j], n[i]]; setChosen(n);
  };
  const run = async () => {
    setBusy(true);
    try {
      const r = await saveGenerated((o) => api.reports.export({ exam_id: examId, columns: list, fmt, lang, include_absent: absent, header: true, ...o }),
        `${examName}-export.${fmt}`, fmt, fmt === "csv" ? "text/csv" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      if (r) { toast("success", t("rp.done", { file: r.file_name })); onClose(); }
    } catch (e) {
      toast("error", (e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onClose={onClose} title={t("rp.export")} className="w-[min(94vw,640px)]"
      footer={<><Button variant="ghost" onClick={onClose}>{t("common.cancel")}</Button><Button variant="primary" disabled={busy || !list.length} onClick={run}>{busy && <Spinner />}{t("rp.generate")}</Button></>}>
      {!cols.data ? <Spinner /> : (
        <div className="grid gap-4 text-[13px] sm:grid-cols-2">
          <div>
            <div className="mb-2 font-medium">{t("rp.exportOrder")}</div>
            <ol className="space-y-1">
              {list.map((k, i) => (
                <li key={k} className="flex items-center gap-1.5 rounded-md border border-border px-2 py-1">
                  <span className="tabular w-5 text-muted">{i + 1}</span><span className="flex-1">{label(k)}</span>
                  <button type="button" aria-label="↑" className="px-1 text-muted hover:text-fg" onClick={() => move(k, -1)}>↑</button>
                  <button type="button" aria-label="↓" className="px-1 text-muted hover:text-fg" onClick={() => move(k, 1)}>↓</button>
                  <button type="button" aria-label={t("common.delete")} className="px-1 text-muted hover:text-danger" onClick={() => setChosen(list.filter((x) => x !== k))}>×</button>
                </li>
              ))}
            </ol>
          </div>
          <div className="space-y-4">
            <div>
              <div className="mb-2 font-medium">{t("rp.exportAdd")}</div>
              <div className="flex flex-wrap gap-1.5">
                {cols.data.columns.filter((c) => !list.includes(c.key)).map((c) => (
                  <button key={c.key} type="button" onClick={() => setChosen([...list, c.key])} className="rounded-md border border-dashed border-border-strong px-2 py-1 text-[12.5px] hover:border-accent hover:text-accent-strong">+ {lang === "ar" ? c.ar : c.en}</button>
                ))}
              </div>
            </div>
            <div className="flex items-center gap-2"><span>{t("rp.exportFormat")}</span>
              <Segmented value={fmt} onChange={setFmt} options={[{ value: "xlsx", label: "Excel" }, { value: "csv", label: "CSV" }]} /></div>
            <Switch label={t("rp.exportAbsent")} checked={absent} onChange={setAbsent} />
          </div>
        </div>
      )}
    </Dialog>
  );
}
