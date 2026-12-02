import { FileImage, ArrowUpRight, Sparkles, Loader2, CheckCircle2, Check, Minus, Move, Plus, Building2, ClipboardList, FileStack, LayoutTemplate, PenTool, Percent, Printer, ScanLine, Users } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useArrangeDrag, useExitArrange, useFlip, useLongPress } from "@/lib/arrange";
import { Badge } from "@/components/ui/misc";
import { cn } from "@/lib/utils";
import type { TKey } from "@/lib/i18n";
import { useJob } from "@/lib/job";
import { useToast } from "@/components/ui/toast";
import { ErrorPanel } from "@/components/shell/EngineError";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, EmptyState, PageHeader } from "@/components/ui/misc";
import { api } from "@/lib/engine";
import { useI18n } from "@/lib/i18n";
import { navigate } from "@/lib/router";
import { useAsync } from "@/lib/useAsync";
import { CountUp, PageSkeleton } from "@/components/ui/motion";
import { formatDate } from "@/lib/utils";

function Stat({ icon, label, value, note }: { icon: ReactNode; label: string; value: ReactNode; note?: string }) {
  return (
    <Card className="u-lift flex flex-col gap-3 p-4">
      <div className="flex items-center justify-between text-muted">
        <span className="text-[13px]">{label}</span>
        <span className="[&_svg]:size-4">{icon}</span>
      </div>
      <CountUp value={value} className="text-[26px] font-semibold leading-none tracking-tight text-fg" />
      {note && <div className="text-[11.5px] text-muted">{note}</div>}
    </Card>
  );
}

/** One click: an example exam with a student list, the answer key and 24
 *  filled-in sheets, imported like real scans. */
function useDemo() {
  const { t } = useI18n();
  const job = useJob();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const d = await api.demo();
      navigate(`/scan/${d.exam_id}`);
      await job.startImport(d.exam_id, d.files.map((path) => ({ path })));
      toast("success", t("demo.started"));
    } catch (e) {
      toast("error", (e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return { busy, run };
}

function DemoCard() {
  const { t } = useI18n();
  const { busy, run } = useDemo();
  return (
    <Card className="u-lift relative mb-6 flex flex-wrap items-center gap-4 overflow-hidden p-5">
      <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-accent-soft text-accent-strong"><Sparkles className="size-5" /></span>
      <div className="min-w-0 flex-1">
        <div className="text-[15px] font-semibold">{t("demo.title")}</div>
        <div className="text-[13px] text-muted">{t("demo.body")}</div>
      </div>
      <Button variant="primary" className="h-11" disabled={busy} onClick={() => void run()}>
        {busy ? <Loader2 className="animate-spin" /> : <Sparkles />}{busy ? t("demo.making") : t("demo.button")}
      </Button>
    </Card>
  );
}

const CARD_ORDER = ["stats", "templates", "quick", "scans", "review"] as const;
type CardKey = (typeof CARD_ORDER)[number];
const WIDE: CardKey[] = ["stats"];
const CARD_TITLE: Record<CardKey, TKey> = { stats: "dash.card.stats", templates: "dash.recentTemplates", quick: "dash.quick", scans: "dash.card.scans", review: "dash.card.review" };

/** The dashboard's cards. Press and hold one to arrange: cards jiggle, drag
 *  one onto another to swap places, the small button hides it; hidden cards
 *  come back from "Add card". Saved on this computer. */
function DashboardCards({ cards }: { cards: Record<CardKey, ReactNode> }) {
  const { t } = useI18n();
  const [state, setState] = useState<{ order: CardKey[]; hidden: CardKey[] }>(() => {
    try {
      const s = JSON.parse(localStorage.getItem("uniomr.dash") || "{}");
      const order = (s.order ?? []).filter((k: CardKey) => CARD_ORDER.includes(k));
      return { order: [...order, ...CARD_ORDER.filter((k) => !order.includes(k))], hidden: s.hidden ?? [] };
    } catch {
      return { order: [...CARD_ORDER], hidden: [] };
    }
  });
  useEffect(() => { try { localStorage.setItem("uniomr.dash", JSON.stringify(state)); } catch { /* ignore */ } }, [state]);
  const [editing, setEditing] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const onMove = useCallback((_g: string, from: string, to: string) => setState((s) => {
    const o = [...s.order];
    const a = o.indexOf(from as CardKey), b = o.indexOf(to as CardKey);
    o.splice(b, 0, o.splice(a, 1)[0]);
    return { ...s, order: o };
  }), []);
  const drag = useArrangeDrag(onMove);
  const lp = useLongPress(useCallback((el: HTMLElement) => { setEditing(true); drag.start("dash", el.dataset.arrange!.split(":")[1]); }, [drag]));
  useFlip(ref, drag.dragKey, `${state.order.join()}|${state.hidden.join()}|${editing}`);
  useExitArrange(editing, ref, useCallback(() => setEditing(false), []));
  const visible = state.order.filter((k) => !state.hidden.includes(k));
  return (
    <div ref={ref} className="mt-0">
      {editing && (
        <div data-arrange-keep className="u-rise sticky top-2 z-30 mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-accent/40 bg-surface/95 p-2 shadow-lg backdrop-blur">
          <Move className="ms-1 size-4 text-accent" />
          <span className="text-[13px] font-medium">{t("dash.arrange")}</span>
          <span className="flex-1" />
          {state.hidden.map((k) => (
            <button key={k} type="button" onClick={() => setState((s) => ({ ...s, hidden: s.hidden.filter((x) => x !== k) }))}
              className="u-pop u-press flex items-center gap-1.5 rounded-full border border-dashed border-accent/60 px-3 py-1 text-[12px] text-accent-strong hover:bg-accent-soft">
              <Plus className="size-3.5" />{t(CARD_TITLE[k])}
            </button>
          ))}
          <Button size="sm" variant="primary" onClick={() => setEditing(false)}><Check />{t("nav.done")}</Button>
        </div>
      )}
      <div className="grid gap-6 lg:grid-cols-2">
        {visible.map((k, i) => (
          <div key={k} data-flip={k} data-arrange={`dash:${k}`}
            onPointerDown={(e) => {
              if ((e.target as HTMLElement).closest("[data-arrange-keep]")) return;
              if (editing) { e.preventDefault(); drag.start("dash", k); } else lp.onPointerDown(e);
            }}
            onClickCapture={(e) => { if (editing || lp.consumed()) { e.preventDefault(); e.stopPropagation(); } }}
            className={cn("u-press-ring relative rounded-xl", WIDE.includes(k) && "lg:col-span-2",
              editing && (drag.dragKey === k ? "z-10 scale-[1.02] shadow-2xl ring-2 ring-accent" : i % 2 ? "u-jiggle-b cursor-grab" : "u-jiggle cursor-grab"))}>
            {editing && (
              <button type="button" data-arrange-keep title={t("nav.hide")} onPointerDown={(e) => e.stopPropagation()}
                onClick={() => setState((s) => ({ ...s, hidden: [...s.hidden, k] }))}
                className="u-pop absolute -top-2 -start-2 z-20 flex size-6 items-center justify-center rounded-full bg-danger text-white shadow-lg ring-2 ring-canvas">
                <Minus className="size-3.5" strokeWidth={3} />
              </button>
            )}
            <div className={cn(editing && "pointer-events-none select-none")}>{cards[k]}</div>
          </div>
        ))}
      </div>
      {!editing && <p className="mt-4 text-center text-[12px] text-muted">{t("dash.arrangeHint")}</p>}
    </div>
  );
}

export function DashboardPage() {
  const { t, lang } = useI18n();
  const { data, error, loading, reload } = useAsync(() => api.dashboard(), []);
  const demo = useDemo();
  if (error) return <ErrorPanel error={error} onRetry={reload} />;
  if (loading || !data) return <PageSkeleton stats={6} rows={5} />;

  return (
    <>
      <PageHeader title={t("dash.title")} subtitle={t("dash.subtitle")} />
      {data.exams === 0 && <DemoCard />}
      {!data.profile_complete && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warning/25 bg-warning-soft px-4 py-3 text-[13.5px] text-fg">
          <span className="flex items-center gap-2"><Building2 className="size-4 text-warning" />{t("dash.profileMissing")}</span>
          <Button size="sm" onClick={() => navigate("/profile")}>{t("dash.completeProfile")}</Button>
        </div>
      )}
      <DashboardCards cards={{
        stats: (
          <div className="u-stagger grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
            <Stat icon={<LayoutTemplate />} label={t("dash.templates")} value={data.templates} />
            <Stat icon={<Printer />} label={t("dash.printed")} value={data.sheets_printed} />
            <Stat icon={<ClipboardList />} label={t("dash.exams")} value={data.exams} />
            <Stat icon={<Users />} label={t("dash.students")} value={data.students} />
            <Stat icon={<ScanLine />} label={t("dash.scanned")} value={data.scanned_papers} />
            <Stat icon={<Percent />} label={t("dash.average")} value={data.average_percentage == null ? "—" : `${data.average_percentage}%`}
              note={data.average_percentage == null ? t("dash.averageNone") : undefined} />
          </div>
        ),
        templates: (
          <Card className="h-full">
            <CardHeader title={t("dash.recentTemplates")} actions={<Button size="sm" variant="ghost" onClick={() => navigate("/templates")}>{t("nav.templates")}<ArrowUpRight className="rtl:-scale-x-100" /></Button>} />
            {data.recent_templates.length === 0 ? (
              <EmptyState icon={<FileStack />} title={t("dash.noTemplates")} action={<Button variant="primary" onClick={() => navigate("/templates?new")}>{t("dash.newTemplate")}</Button>} />
            ) : (
              <ul className="u-stagger divide-y divide-border">
                {data.recent_templates.map((tp) => (
                  <li key={tp.id}>
                    <a href={`#/designer/${tp.id}`} className="flex items-center justify-between gap-3 px-5 py-3 text-[13.5px] hover:bg-surface-2">
                      <span className="truncate font-medium">{tp.name}</span>
                      <span className="shrink-0 text-xs text-muted">{formatDate(tp.updated_at, lang)}</span>
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        ),
        quick: (
          <Card className="h-full">
            <CardHeader title={t("dash.quick")} />
            <div className="grid gap-2 p-4 sm:grid-cols-2">
              <Button variant="primary" className="h-11 justify-start" onClick={() => navigate("/templates?new")}><PenTool />{t("dash.newTemplate")}</Button>
              <Button className="h-11 justify-start" onClick={() => navigate("/templates?import")}><FileImage />{t("imp.button")}</Button>
              <Button className="h-11 justify-start" onClick={() => navigate("/profile")}><Building2 />{t("dash.editProfile")}</Button>
              <Button className="h-11 justify-start" onClick={() => navigate("/exams")}><ClipboardList />{t("dash.newExam")}</Button>
              <Button className="h-11 justify-start" onClick={() => navigate("/scan")}><ScanLine />{t("dash.scanPapers")}</Button>
              <Button className="h-11 justify-start" disabled={demo.busy} onClick={() => void demo.run()}>{demo.busy ? <Loader2 className="animate-spin" /> : <Sparkles />}{t("demo.button")}</Button>
            </div>
            <div className="border-t border-border px-5 py-3">
              <div className="mb-1.5 text-[13px] font-medium">{t("dash.recentExams")}</div>
              {data.recent_exams.length ? (
                <ul className="divide-y divide-border">
                  {data.recent_exams.map((e) => (
                    <li key={e.id}><a href={`#/exams/${e.id}`} className="flex justify-between gap-3 py-1.5 text-[13px] hover:text-accent-strong"><span dir="auto">{e.name}</span><span className="text-xs text-muted">{e.exam_date ?? formatDate(e.created_at, lang)}</span></a></li>
                  ))}
                </ul>
              ) : <p className="text-[12.5px] text-muted">{t("dash.noExams")}</p>}
            </div>
          </Card>
        ),
        scans: (
          <Card className="h-full">
            <CardHeader title={t("dash.card.scans")} actions={<Button size="sm" variant="ghost" onClick={() => navigate("/scan")}>{t("nav.scan")}<ArrowUpRight className="rtl:-scale-x-100" /></Button>} />
            {data.recent_scans.length === 0 ? <p className="px-5 py-6 text-[13px] text-muted">{t("dash.noScans")}</p> : (
              <ul className="u-stagger divide-y divide-border">
                {data.recent_scans.map((p) => (
                  <li key={p.id}>
                    <a href={p.status === "needs_review" || p.status === "processed" ? `#/scan/${p.exam_id}/review/${p.id}` : `#/scan/${p.exam_id}`}
                      className="flex items-center gap-3 px-5 py-2.5 text-[13px] hover:bg-surface-2">
                      <span className={cn("size-2 shrink-0 rounded-full", p.status === "processed" ? "bg-success" : p.status === "needs_review" ? "bg-warning" : p.status === "failed" ? "bg-danger" : "bg-muted")} />
                      <span className="min-w-0 flex-1 truncate" dir="auto">{p.full_name ?? p.student_number ?? p.original_name ?? `#${p.id}`}</span>
                      <span className="max-w-[45%] truncate text-xs text-muted" dir="auto">{p.exam_name}</span>
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        ),
        review: (
          <Card className="h-full">
            <CardHeader title={t("dash.card.review")} />
            {data.review_queue.length === 0 ? (
              <div className="flex items-center gap-3 px-5 py-6 text-[13px] text-success"><CheckCircle2 className="size-5" />{t("dash.reviewNone")}</div>
            ) : (
              <ul className="u-stagger divide-y divide-border">
                {data.review_queue.map((e) => (
                  <li key={e.id}>
                    <a href={`#/scan/${e.id}`} className="flex items-center gap-3 px-5 py-2.5 text-[13px] hover:bg-surface-2">
                      <span className="min-w-0 flex-1 truncate font-medium" dir="auto">{e.name}</span>
                      {e.review > 0 && <Badge tone="warning">{t("dash.toReview", { n: e.review })}</Badge>}
                      {e.failed > 0 && <Badge tone="danger">{t("dash.failedN", { n: e.failed })}</Badge>}
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        ),
      }} />
    </>
  );
}
