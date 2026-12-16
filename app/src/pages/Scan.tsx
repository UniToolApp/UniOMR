import { Columns2, Copy, Eraser, Pencil, Smartphone, Sparkles, Brain, Users, AlertTriangle, ArrowLeft, Bug, Check, ChevronRight, FileUp, KeyRound, Play, RotateCcw, ScanLine, Trash2, ZoomIn, ZoomOut } from "lucide-react";
import { groupLabel, groupTitle } from "@/lib/groups";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ErrorPanel } from "@/components/shell/EngineError";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input, Select } from "@/components/ui/input";
import { Badge, Card, EmptyState, PageHeader, Segmented, Spinner, Switch } from "@/components/ui/misc";
import { PageSkeleton, TableSkeleton } from "@/components/ui/motion";
import { AnswerGrid, KeySheetCard } from "./AnswerGrid";
import { LiveRun, type Run } from "./LiveRun";
import { VirtualRows } from "@/components/ui/virtual";
import { useJob } from "@/lib/job";
import { DropHint, useDropZone } from "@/lib/drop";
import { importPct } from "@/components/shell/JobBar";
import { ExamStudentsCard } from "./ExamStudents";
import { GradeBar } from "./GradeBar";
import { useToast, useUndoDelete } from "@/components/ui/toast";
import { StudentHover } from "./StudentCard";
import { useConfirm } from "@/components/ui/confirm";
import { Checkbox } from "@/components/ui/check";
import { useContextMenu } from "@/components/ui/contextmenu";
import { SelectionBar } from "@/components/ui/selectionbar";
import { useNavPrefs } from "@/lib/navprefs";
import { api, fileToBase64, isTauri, pickOpenPaths } from "@/lib/engine";
import { useI18n, type TKey } from "@/lib/i18n";
import { navigate } from "@/lib/router";
import type { Exam, IdSuggestion, Learned, PaperDetail, PaperRow } from "@/lib/types";
import { useAsync } from "@/lib/useAsync";
import { cn } from "@/lib/utils";
import { useCelebrate } from "@/components/ui/celebrate";
import { useUnsavedGuard } from "@/lib/guard";
import { Hint } from "@/components/ui/hint";
import { MobileScanDialog } from "./MobileScan";

const LETTERS = "ABCDE";
const STATUS_TONE = { pending: "neutral", processed: "success", needs_review: "warning", failed: "danger", approved: "accent" } as const;

export function ExamPicker({ value, base }: { value?: number; base: string }) {
  const { t } = useI18n();
  const { data } = useAsync(() => api.exams.list(), []);
  useEffect(() => {
    if (!value && data?.length) navigate(`/${base}/${data[0].id}`);
  }, [value, data, base]);
  return (
    <Select aria-label={t("sc.pickExam")} className="w-72" value={value ?? ""} onChange={(e) => navigate(`/${base}/${e.target.value}`)}>
      {!data?.length && <option value="">—</option>}
      {data?.map((e) => <option key={e.id} value={e.id}>{e.name}{e.exam_date ? ` · ${e.exam_date}` : ""}</option>)}
    </Select>
  );
}

export function NoExams() {
  const { t } = useI18n();
  return <Card><EmptyState icon={<ScanLine />} title={t("ex.empty")} body={t("ex.emptyHint")} action={<Button variant="primary" onClick={() => navigate("/exams")}>{t("ex.new")}</Button>} /></Card>;
}

export function ScanPage({ examId, reviewId }: { examId?: number; reviewId?: number }) {
  const { t } = useI18n();
  const exams = useAsync(() => api.exams.list(), []);
  if (exams.error) return <ErrorPanel error={exams.error} onRetry={exams.reload} />;
  if (exams.data && !exams.data.length) return <><PageHeader title={t("sc.title")} subtitle={t("sc.subtitle")} /><NoExams /></>;
  if (examId && reviewId) return <Review key={reviewId} examId={examId} paperId={reviewId} />;
  return (
    <>
      <PageHeader title={t("sc.title")} subtitle={t("sc.subtitle")} actions={<>
        {(exams.data?.length ?? 0) > 1 && <Button onClick={() => navigate(`/scan/dual${examId ? `/${examId}` : ""}`)}><Columns2 />{t("dual.button")}</Button>}
        <ExamPicker value={examId} base="scan" />
      </>} />
      {examId ? <ScanBoard key={examId} examId={examId} /> : <Spinner />}
    </>
  );
}

function ScanBoard({ examId }: { examId: number }) {
  const { t } = useI18n();
  const [shift, setShift] = useState("M");
  const toast = useToast();
  const exam = useAsync(() => api.exams.get(examId), [examId]);
  const papers = useAsync(() => api.scan.list(examId), [examId]);
  const [filter, setFilter] = useState<string>("");
  const job = useJob();
  const listRef = useRef<HTMLDivElement>(null);
  // Which group these sheets belong to, chosen at import: shifts always; forms
  // (A, B, ...) when the sheet itself has no form bubbles to read.
  const xd = exam.data;
  const chooseAtImport = !!xd && (xd.version_letters?.length ?? 1) > 1 &&
    (xd.key_by === "shift" || ((!xd.key_by || xd.key_by === "version") && !(xd.sheet_versions?.length)));
  useEffect(() => { if (xd && !xd.version_letters.includes(shift)) setShift(xd.version_letters[0]); }, [xd?.version_letters?.join()]);
  const fileRef = useRef<HTMLInputElement>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [view, setView] = useState<"grid" | "list">("grid");
  const [gridTick, setGridTick] = useState(0);
  const [phone, setPhone] = useState(false);
  // Drag down the checkboxes to (un)select many sheets at once.
  const drag = useRef<boolean | null>(null);
  useEffect(() => { const up = () => { drag.current = null; }; window.addEventListener("pointerup", up); return () => window.removeEventListener("pointerup", up); }, []);
  const setOne = (id: number, v: boolean) => setSelected((cur) => { if (cur.has(id) === v) return cur; const n = new Set(cur); if (v) n.add(id); else n.delete(id); return n; });

  const undo = useUndoDelete();
  const menu = useContextMenu();
  const { prefs: navPrefs } = useNavPrefs();
  const removePapers = (ids: number[]) => {
    setSelected(new Set());
    undo.remove(ids, t("ux.papersDeleted", { n: ids.length }), t("ux.undo"), () => api.scan.remove(ids).then(() => papers.reload()));
  };
  const rows = (papers.data ?? []).filter((p) => !undo.hidden.has(p.id));
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const r of rows) c[r.status] = (c[r.status] ?? 0) + 1;
    return c;
  }, [rows]);

  // Papers are sent in batches; the engine recognises each batch in parallel
  // on all CPU cores. Batch size = 2 x workers keeps every core busy while the
  // progress bar still moves often.
  const workers = useRef(1);
  useEffect(() => {
    api.scan.warmUp().then((r) => { workers.current = Math.max(1, r.workers); }).catch(() => {});
  }, []);
  // Grading runs in the engine in the background: leave this page and the
  // progress stays at the top of the app.
  const process = useCallback(async (ids: number[]) => {
    try {
      await job.start(examId, ids);
    } catch (e) {
      toast("error", (e as Error).message);
    }
  }, [job, examId, toast]);
  const mine = job.job && job.job.exam_id === examId ? job.job : null;
  const run: Run | null = mine ? {
    n: mine.total, done: mine.done ?? 0, start: Date.now() - (mine.elapsed ?? 0) * 1000, elapsed: mine.elapsed,
    papers: (mine.recent ?? []) as unknown as PaperRow[], finished: mine.running ? undefined : Date.now(),
    counts: { ok: mine.ok ?? 0, review: mine.review ?? 0, failed: mine.failed ?? 0 },
    importing: mine.phase === "import" && mine.running ? { done: mine.files_done ?? 0, total: mine.files ?? 0, pct: importPct(mine) } : undefined,
  } : null;
  const progress = !!mine?.running;
  // Refresh the sheets now and then while grading, and when it finishes.
  const lastDone = useRef(0);
  useEffect(() => {
    if (!mine) return;
    const d = mine.done ?? 0;
    if (!mine.running || d - lastDone.current >= 100) {
      lastDone.current = mine.running ? d : 0;
      void papers.reload();
      setGridTick((x) => x + 1);
      if (!mine.running) void exam.reload();
    }
  }, [mine?.done, mine?.running]);

  const importFiles = async (files: ({ path: string } | { name: string; data_base64: string })[]) => {
    try {
      await job.startImport(examId, files, chooseAtImport ? shift : undefined);
    } catch (e) {
      toast("error", (e as Error).message);
    }
  };
  const sheetsDrop = useDropZone<HTMLDivElement>(["pdf", "png", "jpg", "jpeg", "tif", "tiff", "bmp"], (f) => { if (!progress) void importFiles(f); });
  const pick = async () => {
    if (isTauri()) {
      const paths = await pickOpenPaths(["pdf", "png", "jpg", "jpeg", "tif", "tiff", "bmp"], "Scans");
      if (paths?.length) await importFiles(paths.map((path) => ({ path })));
    } else fileRef.current?.click();
  };

  if (papers.error) return <ErrorPanel error={papers.error} onRetry={papers.reload} />;
  const shown = filter ? rows.filter((r) => r.status === filter) : rows;
  const pending = rows.filter((r) => r.status === "pending").map((r) => r.id);
  const failed = rows.filter((r) => r.status === "failed").map((r) => r.id);

  return (
    <>
      <div className="mb-4 grid gap-4 lg:grid-cols-2 2xl:grid-cols-3">
        {exam.data && <KeySheetCard examId={examId} versions={exam.data.version_letters} keyBy={exam.data.key_by} keyedBy={exam.data.keyed_by_version} keyed={exam.data.keyed_questions} total={exam.data.question_count} onSaved={() => { void exam.reload(); void papers.reload(); setGridTick((x) => x + 1); }} />}
        {exam.data && <ExamStudentsCard examId={examId} enrolled={exam.data.enrolled ?? 0} onChanged={() => { void exam.reload(); void papers.reload(); setGridTick((x) => x + 1); }} />}
        <Card ref={sheetsDrop.ref} className="relative flex flex-col gap-3 p-5">
          <DropHint over={sheetsDrop.over} label={t("drop.sheets")} />
          <div className="flex items-start gap-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-accent-soft text-accent-strong"><Users className="size-5" /></span>
            <div className="min-w-0 flex-1">
              <div className="text-[15px] font-semibold">{t("grid.step2")}</div>
              <p className="text-[12.5px] text-muted">{t("grid.step2Hint")}</p>
            </div>
            {rows.length > 0 && <Badge tone="accent">{t("grid.papersN", { n: rows.length })}</Badge>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
          <input ref={fileRef} type="file" multiple accept=".pdf,.png,.jpg,.jpeg,.tif,.tiff,.bmp" className="hidden" onChange={async (e) => {
            const fs = [...(e.target.files ?? [])];
            e.target.value = "";
            if (fs.length) await importFiles(await Promise.all(fs.map(async (f) => ({ name: f.name, data_base64: await fileToBase64(f) }))));
          }} />
          {chooseAtImport && (
            <div className="flex w-full items-center gap-2 text-[13px]">
              <span className="text-muted">{xd?.key_by === "shift" ? t("grp.importShift") : t("grp.importForm")}</span>
              <Segmented value={shift} onChange={setShift} options={exam.data!.version_letters.map((v) => ({ value: v, label: xd?.key_by === "shift" ? groupLabel("shift", v, t) : t("grid.form", { v }) }))} />
            </div>
          )}
          <Button data-shortcut="scan.import" data-hint="alt" variant="primary" size="lg" onClick={pick} disabled={!!progress}><FileUp />{t("sc.import")}</Button>
          <Hint id="alt" title="hint.alt.t" text="hint.alt.b" delay={1500} />
          <Button data-shortcut="scan.phone" onClick={() => setPhone(true)} disabled={!!progress}><Smartphone />{t("mob.button")}</Button>
          <Button data-shortcut="scan.processAll" onClick={() => process(pending)} disabled={!!progress || !pending.length}><Play />{t("sc.processAll", { n: pending.length })}</Button>
          <Button data-shortcut="scan.retry" onClick={() => process(failed)} disabled={!!progress || !failed.length}><RotateCcw />{t("sc.retryFailed", { n: failed.length })}</Button>
          <span className="flex-1" />

          </div>
          {exam.data && exam.data.keyed_questions === 0 && (
            <p className="flex items-center gap-2 text-[12.5px] text-warning"><AlertTriangle className="size-4" />{t("sc.noKey")}</p>
          )}
        </Card>
      </div>
      {exam.data && <GradeBar exam={exam.data} rows={rows} busy={progress} onGraded={() => { void exam.reload(); void papers.reload(); setGridTick((x) => x + 1); }} />}
      <SmartBanners examId={examId} rows={rows} onRemove={removePapers} onChanged={() => { void papers.reload(); setGridTick((x) => x + 1); }} />
      <LearnedCard examId={examId} tick={gridTick} busy={progress} onReread={(ids) => void process(ids)} />
      {run && <LiveRun run={run} onStop={job.cancel} onClose={job.dismiss} onReview={() => { job.dismiss(); setView("grid"); }} />}
      <div className="mb-3 flex items-center gap-3">
        <Segmented value={view} onChange={setView} options={[{ value: "grid", label: t("grid.viewGrid") }, { value: "list", label: t("grid.viewList") }]} />
        <span className="text-[12px] text-muted">{t("sc.importHint")}</span>
      </div>
      {view === "grid" ? (
        <AnswerGrid examId={examId} refreshKey={gridTick} onChanged={() => { void papers.reload(); }} />
      ) : (
      <Card>
        <div className="flex flex-wrap gap-1 border-b border-border px-3 py-2">
          {(["", "needs_review", "failed", "processed", "approved", "pending"] as const).map((s) => (
            <button key={s} type="button" onClick={() => setFilter(s)} className={cn("rounded-full px-3 py-1 text-[12.5px]", filter === s ? "bg-accent-soft font-medium text-accent-strong" : "text-muted hover:bg-surface-2")}>
              {s ? t(`sc.status.${s}` as TKey) : t("sc.filter.all")} <span className="tabular opacity-70">{s ? counts[s] ?? 0 : rows.length}</span>
            </button>
          ))}
        </div>
        {papers.loading && !papers.data ? <TableSkeleton rows={6} cols={5} /> : !shown.length ? (
          <EmptyState icon={<ScanLine />} title={t("sc.empty")} tip={t("es.rs.tip")} />
        ) : (
          <div ref={listRef} className="max-h-[calc(100vh-330px)] overflow-auto">
            <table className="w-full text-[13px]">
              <thead className="sticky top-0 z-10 bg-surface-2 text-[12px] text-muted">
                <tr>
                  <th className="w-8 px-3 py-2"><Checkbox aria-label="all" checked={shown.length > 0 && selected.size === shown.length} indeterminate={selected.size > 0 && selected.size < shown.length} onChange={(v) => setSelected(v ? new Set(shown.map((r) => r.id)) : new Set())} /></th>
                  {["sc.file", "sc.serial", "sc.student", "sc.score", "sc.flags"].map((k) => <th key={k} className="px-3 py-2 text-start font-medium">{t(k as TKey)}</th>)}
                  <th />
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                <VirtualRows items={shown} scrollRef={listRef} colSpan={7} estimate={58}>
                  {(p) => <PaperLine key={p.id} p={p} examId={examId} checked={selected.has(p.id)} onCheck={(v) => setOne(p.id, v)}
                    onDragStart={() => { const v = !selected.has(p.id); drag.current = v; setOne(p.id, v); }} onDragOver={() => { if (drag.current != null) setOne(p.id, drag.current); }}
                    onMenu={(e) => menu(e, [
                      { heading: p.full_name ?? p.file_name },
                      { label: t("sc.review"), icon: ScanLine, disabled: p.status === "pending" || p.status === "failed", onClick: () => navigate(`/scan/${examId}/review/${p.id}`) },
                      { label: t("cm.reprocess"), icon: RotateCcw, onClick: () => void process([p.id]) },
                      { label: t(selected.has(p.id) ? "cm.unselect" : "cm.select"), icon: Check, onClick: () => { const n = new Set(selected); if (n.has(p.id)) n.delete(p.id); else n.add(p.id); setSelected(n); } },
                      { separator: true },
                      { label: t("common.delete"), icon: Trash2, danger: true, onClick: () => removePapers([p.id]) },
                    ])} />}
                </VirtualRows>
              </tbody>
            </table>
          </div>
        )}
      </Card>
      )}
      {phone && <MobileScanDialog examId={examId} onClose={() => { setPhone(false); void papers.reload(); setGridTick((x) => x + 1); }}
        onRead={(ids) => { setPhone(false); void papers.reload(); void process(ids); }} />}
      {view === "list" && selected.size > 0 && (
        <SelectionBar count={selected.size} lift={navPrefs.position === "bottom"} onClear={() => setSelected(new Set())} actions={[
          { label: t("cm.reprocess"), icon: RotateCcw, onClick: () => { const ids = [...selected]; setSelected(new Set()); void process(ids); } },
          { label: t("common.delete"), icon: Trash2, danger: true, onClick: () => removePapers([...selected]) },
        ]} />
      )}
    </>
  );
}

function PaperLine({ p, examId, checked, onCheck, onDragStart, onDragOver, onMenu }: { p: PaperRow; examId: number; checked: boolean; onCheck: (v: boolean) => void;
  onDragStart: () => void; onDragOver: () => void; onMenu: (e: React.MouseEvent) => void }) {
  const { t } = useI18n();
  const canReview = p.status !== "pending" && p.status !== "failed";
  return (
    <tr className={cn("transition-colors", checked ? "bg-accent-soft/70" : "hover:bg-surface-2/60")} onContextMenu={onMenu} onPointerEnter={onDragOver}>
      <td className="cursor-pointer select-none px-3 py-2" onPointerDown={(e) => { if (e.button !== 0) return; e.preventDefault(); onDragStart(); }}>
        <Checkbox aria-label={p.file_name} checked={checked} onChange={onCheck} className="pointer-events-none" /></td>
      <td className="px-3 py-2"><div className="max-w-56 truncate" dir="ltr">{p.file_name}{p.page_index ? ` · p${p.page_index + 1}` : ""}</div>
        <Badge tone={STATUS_TONE[p.status]}>{t(`sc.status.${p.status}` as TKey)}</Badge></td>
      <td className="tabular px-3 py-2 text-muted">{p.sheet_serial ?? "—"}</td>
      <td className="px-3 py-2"><div dir="auto" className="font-medium">{p.score != null ? <StudentHover paperId={p.id} examId={examId}><span className="decoration-dotted underline-offset-4 hover:underline">{p.full_name ?? "—"}</span></StudentHover> : p.full_name ?? "—"}</div><div className="tabular text-[11.5px] text-muted">{p.student_number ?? p.student_number_read ?? ""}</div></td>
      <td className="tabular px-3 py-2">{p.score == null ? "—" : <>{p.score} <span className="text-muted">({p.percentage}%)</span></>}</td>
      <td className="px-3 py-2 text-[12px]">
        <div className="flex flex-wrap gap-1">
          {p.unresolved > 0 && <Badge tone="warning">{p.unresolved} ?</Badge>}
          {p.flags.map((f) => <Badge key={f} tone={p.status === "failed" ? "danger" : "warning"}>{t(`flag.${f}` as TKey)}</Badge>)}
        </div>
        {p.error_message && <div className="mt-0.5 text-danger">{p.error_message}</div>}
      </td>
      <td className="px-3 py-2 text-end">{canReview && <Button size="sm" variant={p.status === "needs_review" ? "primary" : "ghost"} onClick={() => navigate(`/scan/${examId}/review/${p.id}`)}>{t("sc.review")}<ChevronRight className="rtl:rotate-180" /></Button>}</td>
    </tr>
  );
}

// ------------------------------------------------------------------ review
function Review({ examId, paperId }: { examId: number; paperId: number }) {
  const { t } = useI18n();
  const confirm = useConfirm();
  const toast = useToast();
  const { data, error, reload, setData } = useAsync(() => api.scan.paper(paperId), [paperId]);
  const exam = useAsync<Exam>(() => api.exams.get(examId), [examId]);
  const [edits, setEdits] = useState<Record<number, string>>({});
  const [onlyIssues, setOnlyIssues] = useState(true);
  const [focus, setFocus] = useState<number>();
  const [sid, setSid] = useState("");
  const [ver, setVer] = useState("");
  const [busy, setBusy] = useState(false);
  const [debug, setDebug] = useState<{ image: string; rotation: number; alignment_error_mm: number } | null>(null);
  const celebrate = useCelebrate();
  useUnsavedGuard(Object.keys(edits).length > 0, t("guard.review"));
  const [zoom, setZoom] = useState(false);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input, textarea")) return;
      if (e.key === "z" || e.key === "Z" || e.key === "ئ") setZoom((z) => !z);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);

  useEffect(() => {
    if (data) {
      setSid(data.paper.student_number ?? data.paper.student_number_read ?? "");
      setVer(data.paper.exam_version ?? "");
    }
  }, [data]);

  if (error) return <ErrorPanel error={error} onRetry={reload} />;
  if (!data) return <PageSkeleton header={false} stats={0} rows={10} />;
  const answers = data.answers;
  const value = (q: number) => {
    if (q in edits) return edits[q];
    const a = answers.find((x) => x.question_no === q)!;
    return a.final_answer ?? (a.flag === "ambiguous" ? null : a.detected);
  };
  const issues = answers.filter((a) => a.flag !== "ok" && a.flag !== "blank" || a.corrected || a.question_no in edits || (a.flag === "ok" && a.confidence < 0.6));
  const list = onlyIssues ? issues : answers;
  const unresolved = answers.filter((a) => a.flag === "ambiguous" && a.final_answer == null && !(a.question_no in edits)).length;

  const save = async (approve: boolean) => {
    setBusy(true);
    try {
      const sidChanged = sid.trim() !== (data.paper.student_number ?? data.paper.student_number_read ?? "");
      const d = await api.scan.review(paperId, { answers: Object.fromEntries(Object.entries(edits)), student_number: sidChanged ? sid.trim() : undefined, approve,
        version: ver !== (data.paper.exam_version ?? "") ? ver : undefined });
      setData({ ...data, ...d, image: data.image, bubbles: data.bubbles, id_bubbles: data.id_bubbles, aligned: data.aligned, page_mm: data.page_mm });
      setEdits({});
      if (approve) {
        toast("success", t("rv.approved"));
        const left = (await api.scan.list(examId, "needs_review")).filter((p) => p.id !== paperId);
        const next = left[0];
        navigate(next ? `/scan/${examId}/review/${next.id}` : `/scan/${examId}`);
        // The last sheet that needed a look: a small moment, and the next step.
        if (!next) celebrate({ title: t("rv.allDone"), subtitle: t("rv.allDoneSub"), actions: [
          { label: t("rv.gradeNow"), to: `/scan/${examId}`, primary: true }, { label: t("ex.results"), to: `/results/${examId}` },
        ] });
      }
    } catch (e) {
      toast("error", (e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const toggle = (q: number, L: string) => {
    const cur = value(q) ?? "";
    setEdits((e) => ({ ...e, [q]: cur === L ? "" : cur.includes(L) && cur.length > 1 ? cur.replace(L, "") : L }));
    setFocus(q);
  };

  const [W, H] = data.page_mm ?? [210, 297];
  // Zoom lens: the page scales up around the question in focus.
  const fp = focus != null ? data.bubbles?.[String(focus)] : undefined;
  const origin = fp ? `${(100 * (fp[0][0] + fp[fp.length - 1][0]) / 2) / W}% ${(100 * fp[0][1]) / H}%` : "50% 30%";
  return (
    <div className="flex h-[calc(100vh-4rem)] flex-col">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Button data-shortcut="review.back" variant="ghost" onClick={() => navigate(`/scan/${examId}`)}><ArrowLeft className="rtl:rotate-180" />{t("rv.back")}</Button>
        <h1 className="text-lg font-semibold">{t("rv.title")} #{paperId}</h1>
        <Badge tone={STATUS_TONE[data.paper.status]}>{t(`sc.status.${data.paper.status}` as TKey)}</Badge>
        {data.paper.flags.map((f) => <Badge key={f} tone="warning">{t(`flag.${f}` as TKey)}</Badge>)}
        <span className="flex-1" />
        <Button size="sm" variant={zoom ? "subtle" : "ghost"} aria-pressed={zoom} title="Z" onClick={() => setZoom((z) => !z)}>{zoom ? <ZoomOut /> : <ZoomIn />}{t("live.zoom")}</Button>
        <Button size="sm" variant="ghost" onClick={async () => { try { setDebug(await api.scan.debug(paperId)); } catch (e) { toast("error", (e as Error).message); } }}><Bug />{t("rv.debug")}</Button>
        <Button size="sm" variant="ghost" onClick={async () => {
          if (!(await confirm({ message: t("rv.keyConfirm") }))) return;
          try { await save(false); await api.exams.keyFromPaper(examId, paperId); toast("success", t("ex.keySaved")); void reload(); } catch (e) { toast("error", (e as Error).message); }
        }}><KeyRound />{t("rv.useAsKey")}</Button>
        <Button onClick={() => save(false)} disabled={busy}>{t("rv.saveOnly")}</Button>
        <Button data-shortcut="review.approve" variant="primary" onClick={() => save(true)} disabled={busy || unresolved > 0} title={unresolved ? `${unresolved} ?` : undefined}><Check />{t("rv.approve")}{unresolved > 0 && ` (${unresolved})`}</Button>
      </div>
      <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-[1fr_380px]">
        <Card className={cn("min-h-0 bg-canvas p-3", zoom ? "overflow-hidden" : "overflow-auto")}>
          {!data.aligned && <p className="mb-2 text-[12.5px] text-warning">{t("rv.notAligned")}</p>}
          {data.image ? (
            <div dir="ltr" className="relative mx-auto max-w-[900px] bg-white shadow"
              style={{ transform: zoom ? "scale(2.4)" : "none", transformOrigin: origin, transition: "transform 420ms var(--ease-out), transform-origin 420ms var(--ease-out)" }}>
              <img src={`data:image/jpeg;base64,${data.image}`} alt="" className="block w-full select-none" draggable={false} />
              {data.aligned && data.bubbles && (
                <svg className="absolute inset-0 size-full" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
                  {answers.map((a) => {
                    const pts = data.bubbles![String(a.question_no)];
                    if (!pts) return null;
                    const v = value(a.question_no);
                    const isFocus = focus === a.question_no;
                    return pts.map(([cx, cy, r], i) => {
                      const L = LETTERS[i];
                      const marked = v != null && v.includes(L);
                      const key = a.key.includes(L);
                      const color = a.question_no in edits || a.corrected ? "#2563eb" : a.flag === "ambiguous" ? "#ea580c" : a.flag === "multiple" ? "#dc2626" : "#16a34a";
                      return (
                        <g key={`${a.question_no}-${i}`} onClick={() => toggle(a.question_no, L)} className="cursor-pointer">
                          <circle cx={cx} cy={cy} r={r + 0.6} fill="transparent" />
                          {marked && <circle key={v} className="u-pop" cx={cx} cy={cy} r={r + 0.5} fill={color} fillOpacity={0.12} stroke={color} strokeWidth={0.6} />}
                          {a.flag === "ambiguous" && v == null && a.ratios[i] > 0.15 && <circle cx={cx} cy={cy} r={r + 0.5} fill="none" stroke="#ea580c" strokeWidth={0.5} strokeDasharray="0.8 0.6" />}
                          {key && <circle cx={cx} cy={cy} r={0.55} fill="#3f8a5f" />}
                          {isFocus && i === 0 && <rect className="u-fade" x={cx - r - 1.2} y={cy - r - 1} width={(pts[pts.length - 1][0] - cx) + 2 * r + 2.4} height={2 * r + 2} fill="none" stroke="#7c3aed" strokeWidth={0.4} rx={1} />}
                        </g>
                      );
                    });
                  })}
                </svg>
              )}
            </div>
          ) : <p className="text-danger">{data.image === null ? "Image unavailable" : <Spinner />}</p>}
          <div className="mt-2 flex flex-wrap gap-3 text-[11.5px] text-muted">
            <span className="flex items-center gap-1"><i className="inline-block size-2.5 rounded-full border-2 border-[#16a34a]" />{t("rv.legend.ok")}</span>
            <span className="flex items-center gap-1"><i className="inline-block size-2.5 rounded-full border-2 border-dashed border-[#ea580c]" />{t("rv.legend.ambiguous")}</span>
            <span className="flex items-center gap-1"><i className="inline-block size-2.5 rounded-full border-2 border-[#dc2626]" />{t("rv.legend.multiple")}</span>
            <span className="flex items-center gap-1"><i className="inline-block size-1.5 rounded-full bg-[#3f8a5f]" />{t("rv.legend.key")}</span>
          </div>
        </Card>
        <Card className="flex min-h-0 flex-col">
          <div className="space-y-2 border-b border-border p-4">
            <div className="text-[13px] font-medium">{t("rv.studentId")}</div>
            <div className="flex gap-2">
              <Input className="tabular" dir="ltr" inputMode="numeric" value={sid} onChange={(e) => setSid(e.target.value)} />
            </div>
            <div className="text-[12px] text-muted">{t("rv.read")}: <span className="tabular">{data.paper.student_number_read ?? "—"}</span>{data.paper.full_name && <> · <span dir="auto" className="font-medium text-fg">{data.paper.full_name}</span></>}</div>
            <ReadNotes diag={data.paper.diagnostics} misaligned={data.paper.flags.includes("check_alignment")} hasStudent={!!data.paper.student_id} onPick={(num) => setSid(num)} current={sid} />
            {(data.paper.version_letters?.length ?? 1) > 1 && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <span className="text-[13px] font-medium">{groupTitle(data.paper.key_by, t)}</span>
                <Segmented value={ver} onChange={setVer} options={data.paper.version_letters!.map((v) => ({ value: v, label: data.paper.key_by === "version" ? v : groupLabel(data.paper.key_by, v, t) }))} />
                {!ver && <span className="text-[12px] text-warning">{t("flag.version_missing")}</span>}
                {data.paper.version_read && <span className="text-[12px] text-muted">{t("grid.versionRead", { v: data.paper.version_read })}</span>}
              </div>
            )}
            {data.result && <div className="text-[13px]">{t("sc.score")}: <b className="tabular">{data.result.score} / {data.result.max_score}</b> · {data.result.percentage}% · <span dir="auto">{data.result.grade}</span></div>}
            {exam.data && <div className="text-[11.5px] text-muted" dir="auto">{exam.data.name}</div>}
          </div>
          <div className="border-b border-border px-4 py-2"><Switch label={t("rv.onlyIssues")} checked={onlyIssues} onChange={setOnlyIssues} /></div>
          <ul className="min-h-0 flex-1 divide-y divide-border overflow-auto">
            {list.map((a) => {
              const v = value(a.question_no);
              const n = data.bubbles?.[String(a.question_no)]?.length ?? a.ratios.length;
              return (
                <li key={a.question_no} className={cn("flex items-center gap-2 px-4 py-1.5", focus === a.question_no && "bg-accent-soft/50")} onMouseEnter={() => setFocus(a.question_no)}>
                  <span className="tabular w-8 text-[12.5px] font-semibold text-muted">{a.question_no}</span>
                  <div dir="ltr" className="flex gap-1">
                    {LETTERS.slice(0, n).split("").map((L, i) => (
                      <button key={L} type="button" title={`${Math.round(a.ratios[i] * 100)}%`} aria-pressed={v?.includes(L) ?? false} onClick={() => toggle(a.question_no, L)}
                        className={cn("u-press size-7 rounded-full border text-[12px] font-semibold transition-[background-color,border-color,color,transform] duration-200",
                          v?.includes(L) ? "border-accent bg-accent text-accent-fg" : "border-border-strong text-muted hover:border-accent",
                          a.key.includes(L) && !v?.includes(L) && "ring-1 ring-accent/60")}>
                        {L}
                      </button>
                    ))}
                  </div>
                  <span className="flex-1" />
                  {v == null ? <Badge tone="warning">?</Badge> : v === "" ? <span className="text-[11.5px] text-muted">{t("rv.blankAnswer")}</span> : null}
                  {a.flag !== "ok" && a.flag !== "blank" && <Badge tone={a.flag === "ambiguous" ? "warning" : "danger"}>{t(`rv.legend.${a.flag}` as TKey)}</Badge>}
                </li>
              );
            })}
          </ul>
        </Card>
      </div>
      <Dialog open={!!debug} onClose={() => setDebug(null)} title={t("rv.debug")} className="w-[min(94vw,960px)]">
        {debug && (
          <div className="space-y-2 text-[12.5px]">
            <div className="text-muted">{t("rv.rotation")}: {debug.rotation}° · {t("rv.alignment")}: {debug.alignment_error_mm} mm</div>
            <img src={`data:image/jpeg;base64,${debug.image}`} alt="" className="w-full" />
          </div>
        )}
      </Dialog>
    </div>
  );
}

export type { PaperDetail };

/** What the reader noticed on this sheet: a student number one digit away
 *  from a real student, a light pencil it compensated for, erasures it
 *  ignored, the same sheet scanned before. */
function ReadNotes({ diag, misaligned, hasStudent, current, onPick }: { diag: Record<string, unknown> | null; misaligned: boolean; hasStudent: boolean; current: string; onPick: (n: string) => void }) {
  const { t } = useI18n();
  if (!diag) return null;
  const alignNote = misaligned && (
    <div className="flex gap-2 rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-[12.5px] text-danger">
      <AlertTriangle className="mt-0.5 size-4 shrink-0" /><span>{t("rv.checkAlignment")}</span>
    </div>
  );
  const sug = diag.id_suggestion as IdSuggestion | null | undefined;
  const cal = diag.calibration as { lenient?: boolean; scale?: number } | null | undefined;
  const erasures = Number(diag.erasures ?? 0);
  const dup = diag.duplicate_of as number | undefined;
  return (
    <div className="space-y-1.5">
      {alignNote}
      {sug && !hasStudent && current !== sug.student_number && (
        <button type="button" onClick={() => onPick(sug.student_number)}
          className="u-pop flex w-full items-center gap-2 rounded-lg border border-accent/40 bg-accent-soft px-3 py-2 text-start text-[12.5px] text-accent-strong hover:bg-accent/15">
          <Sparkles className="size-4 shrink-0" />
          <span className="flex-1">{t(sug.reason === "one_digit" ? "sug.oneDigit" : "sug.unreadable")} <b dir="auto">{sug.full_name}</b> <span className="tabular opacity-80" dir="ltr">({sug.student_number})</span></span>
          <span className="rounded-md bg-accent px-2 py-0.5 text-[11.5px] font-semibold text-accent-fg">{t("sug.use")}</span>
        </button>
      )}
      {dup && <div className="flex items-center gap-2 text-[12px] text-warning"><Copy className="size-3.5" />{t("dup.scanOf", { id: dup })}</div>}
      {cal && (cal.lenient || (cal.scale ?? 1) > 1) && <div className="flex items-center gap-2 text-[12px] text-muted"><Pencil className="size-3.5" />{t("cal.light")}</div>}
      {erasures > 0 && <div className="flex items-center gap-2 text-[12px] text-muted"><Eraser className="size-3.5" />{t("cal.erasures", { n: erasures })}</div>}
    </div>
  );
}

/** Things the reader found across the exam that one click can settle. */
function SmartBanners({ examId, rows, onRemove, onChanged }: { examId: number; rows: PaperRow[]; onRemove: (ids: number[]) => void; onChanged: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const sug = rows.filter((r) => !r.student_id && r.suggestion_number);
  const dups = rows.filter((r) => r.flags.includes("duplicate_scan"));
  if (!sug.length && !dups.length) return null;
  return (
    <div className="mb-4 grid gap-3 lg:grid-cols-2">
      {sug.length > 0 && (
        <div className="u-fade-up flex flex-col gap-2 rounded-lg border border-accent/35 bg-accent-soft/60 p-4">
          <div className="flex items-center gap-2 text-[13.5px] font-semibold text-accent-strong"><Sparkles className="size-4" />{t("sug.banner", { n: sug.length })}</div>
          <ul className="space-y-1 text-[12.5px]">
            {sug.slice(0, 3).map((r) => (
              <li key={r.id} className="flex items-center gap-2">
                <span className="tabular text-muted line-through decoration-danger/60" dir="ltr">{r.student_number_read}</span>
                <span aria-hidden className="text-muted">←</span>
                <span className="tabular font-medium" dir="ltr">{r.suggestion_number}</span>
                <span dir="auto">{r.suggestion_name}</span>
              </li>
            ))}
            {sug.length > 3 && <li className="text-muted">{t("sug.more", { n: sug.length - 3 })}</li>}
          </ul>
          <Button size="sm" variant="primary" className="self-start" disabled={busy} onClick={async () => {
            setBusy(true);
            try { const r = await api.scan.acceptSuggestions(examId); toast("success", t("sug.accepted", { n: r.accepted })); onChanged(); }
            catch (e) { toast("error", (e as Error).message); } finally { setBusy(false); }
          }}>{busy ? <Spinner /> : <Check />}{t("sug.acceptAll")}</Button>
        </div>
      )}
      {dups.length > 0 && (
        <div className="u-fade-up flex flex-col gap-2 rounded-lg border border-warning/40 bg-warning-soft p-4">
          <div className="flex items-center gap-2 text-[13.5px] font-semibold"><Copy className="size-4 text-warning" />{t("dup.banner", { n: dups.length })}</div>
          <p className="text-[12.5px] text-muted">{t("dup.body")}</p>
          <Button size="sm" className="self-start" onClick={() => onRemove(dups.map((d) => d.id))}><Trash2 />{t("dup.remove", { n: dups.length })}</Button>
        </div>
      )}
    </div>
  );
}

/** The exam learns its mark threshold from the reviewer's decisions. */
function LearnedCard({ examId, tick, busy, onReread }: { examId: number; tick: number; busy: boolean; onReread: (ids: number[]) => void }) {
  const { t } = useI18n();
  const [d, setD] = useState<Learned | null>(null);
  useEffect(() => { api.omr.learned(examId).then(setD).catch(() => {}); }, [examId, tick]);
  if (!d || !d.samples) return null;
  const learning = !d.filled_threshold;
  const pct = Math.min(100, Math.round((100 * d.samples) / d.needed));
  return (
    <div className="u-fade-up mb-4 flex flex-wrap items-center gap-4 rounded-lg border border-border bg-surface px-4 py-3">
      <span className="relative flex size-10 items-center justify-center rounded-full bg-accent-soft text-accent-strong">
        <Brain className={cn("size-5", learning && "animate-pulse")} />
        {learning && (
          <svg viewBox="0 0 40 40" className="absolute inset-0 -rotate-90" aria-hidden>
            <circle cx="20" cy="20" r="18" fill="none" stroke="var(--accent)" strokeWidth="2.5" strokeLinecap="round"
              strokeDasharray={113} strokeDashoffset={113 * (1 - pct / 100)} style={{ transition: "stroke-dashoffset .6s" }} />
          </svg>
        )}
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-[13.5px] font-semibold">{t(learning ? "learn.learning" : d.active ? "learn.active" : "learn.off")}</div>
        <p className="text-[12.5px] text-muted">
          {learning ? t("learn.progress", { n: d.samples, m: d.needed })
            : t("learn.body", { from: d.base.filled_threshold.toFixed(2), to: d.filled_threshold!.toFixed(2) })}
        </p>
      </div>
      {!learning && (
        <>
          <Switch label={t("learn.use")} checked={d.active} onChange={(v) => void api.omr.setLearned(examId, v).then(setD)} />
          {d.active && d.to_reread > 0 && (
            <Button size="sm" disabled={busy} onClick={() => void api.scan.list(examId, "needs_review").then((l) => onReread(l.map((p) => p.id)))}>
              <RotateCcw />{t("learn.reread", { n: d.to_reread })}
            </Button>
          )}
        </>
      )}
    </div>
  );
}
