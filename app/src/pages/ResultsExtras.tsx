/** Results additions: score curve with preview, the "key may be wrong" alert,
 *  the score-spread box plot and the classroom presentation mode. */
import { AlertTriangle, ChevronLeft, ChevronRight, FileDown, Presentation, SlidersHorizontal, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Badge, Card, CardHeader, Spinner, Switch } from "@/components/ui/misc";
import { Odometer } from "@/components/ui/motion";
import { useToast } from "@/components/ui/toast";
import { api, saveGenerated } from "@/lib/engine";
import { useUndo } from "@/lib/undo";
import type { Reliability } from "@/lib/types";
import { useI18n, type TKey } from "@/lib/i18n";
import type { Curve, CurvePreview, KeySuspect, QuestionStat, ResultSummary } from "@/lib/types";
import { useAsync } from "@/lib/useAsync";
import { cn } from "@/lib/utils";

const pct = (v: number | null | undefined) => (v == null ? "—" : `${Math.round(v * 10) / 10}%`);

// ------------------------------------------------------------------ curve

type Kind = Curve["kind"];

function makeCurve(kind: Kind, v: number): Curve {
  if (kind === "add") return { kind, value: v };
  if (kind === "top") return { kind, target: v };
  if (kind === "pass_floor") return { kind, within: v };
  return { kind: "sqrt" };
}
const DEFAULT_V: Record<Kind, number> = { add: 5, top: 100, sqrt: 0, pass_floor: 5 };

export function CurveDialog({ examId, current, onClose, onApplied }: { examId: number; current: Curve | null | undefined; onClose: () => void; onApplied: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [kind, setKind] = useState<Kind>(current?.kind ?? "add");
  const [v, setV] = useState<number>(current ? ("value" in current ? current.value : "target" in current ? current.target : "within" in current ? current.within : 0) : 5);
  const [debounced, setDebounced] = useState({ kind, v });
  const [only, setOnly] = useState(true);
  const [busy, setBusy] = useState(false);
  const record = useUndo();
  useEffect(() => { const h = setTimeout(() => setDebounced({ kind, v }), 180); return () => clearTimeout(h); }, [kind, v]);
  const curve = makeCurve(debounced.kind, debounced.v);
  const pv = useAsync<CurvePreview>(() => api.results.curvePreview(examId, curve), [examId, debounced.kind, debounced.v]);
  const d = pv.data;
  const apply = async (c: Curve | null) => {
    setBusy(true);
    try {
      await api.results.curveSet(examId, c);
      const was = current ?? null;
      record(t(c ? "cv.applied" : "cv.removed"), async () => { await api.results.curveSet(examId, was); });
      onApplied();
      onClose();
    } catch (e) { toast("error", (e as Error).message); } finally { setBusy(false); }
  };
  const rows = (d?.students ?? []).filter((s) => !only || s.after !== s.before);
  return (
    <Dialog open onClose={onClose} title={<span className="flex items-center gap-2"><SlidersHorizontal className="size-4 text-accent" />{t("cv.title")}</span>}
      className="w-[min(96vw,980px)]"
      footer={<>
        {current && <Button variant="ghost" className="me-auto text-danger" disabled={busy} onClick={() => void apply(null)}>{t("cv.remove")}</Button>}
        <Button variant="ghost" onClick={onClose}>{t("common.cancel")}</Button>
        <Button variant="primary" disabled={busy || !d} onClick={() => void apply(makeCurve(kind, v))}>{busy && <Spinner />}{t("cv.apply")}</Button>
      </>}>
      <p className="mb-4 text-[13px] text-muted">{t("cv.hint")}</p>
      <div className="grid gap-5 lg:grid-cols-[300px_1fr]">
        <div className="space-y-2">
          {(["add", "top", "sqrt", "pass_floor"] as Kind[]).map((k) => (
            <button key={k} type="button" onClick={() => { setKind(k); setV(DEFAULT_V[k]); }}
              className={cn("w-full rounded-lg border p-3 text-start transition-colors", kind === k ? "border-accent bg-accent-soft/60" : "border-border hover:bg-surface-2")}>
              <div className="text-[13.5px] font-semibold">{t(`cv.kind.${k}` as TKey)}</div>
              <div className="mt-0.5 text-[12px] text-muted">{t(`cv.kindHint.${k}` as TKey)}</div>
              {kind === k && k !== "sqrt" && (
                <div className="mt-3 flex items-center gap-3" onClick={(e) => e.stopPropagation()}>
                  <input type="range" min={k === "top" ? 50 : 0} max={k === "top" ? 100 : 30} step={k === "top" ? 1 : 0.5} value={v}
                    onChange={(e) => setV(Number(e.target.value))} className="flex-1 accent-[var(--accent)]" aria-label={t(k === "add" ? "cv.value" : k === "top" ? "cv.target" : "cv.within")} />
                  <Input className="w-20 tabular" type="number" value={v} onChange={(e) => setV(Number(e.target.value) || 0)} />
                </div>
              )}
            </button>
          ))}
        </div>
        <div className="min-w-0 space-y-4">
          {!d ? <div className="flex h-60 items-center justify-center"><Spinner /></div> : (
            <>
              <div className="grid grid-cols-3 gap-3">
                {([["cv.mean", d.before.mean, d.after.mean, pct], ["cv.passRate", d.before.pass_rate, d.after.pass_rate, pct], ["cv.passed", d.before.passed, d.after.passed, (x: number | null) => String(x ?? "—")]] as const).map(([k, a, b, f]) => (
                  <Card key={k} className="px-4 py-3">
                    <div className="text-[12px] text-muted">{t(k)}</div>
                    <div className="mt-1 flex items-baseline gap-2" dir="ltr">
                      <span className="tabular text-[15px] text-muted line-through decoration-1">{f(a)}</span>
                      <span className="text-muted">→</span>
                      <Odometer value={f(b)} className={cn("text-xl font-semibold", b !== a && "text-success")} />
                    </div>
                  </Card>
                ))}
              </div>
              <div className="flex flex-wrap gap-2 text-[12.5px]">
                <Badge tone={d.newly_passing ? "success" : "neutral"}>{t("cv.newlyPassing", { n: d.newly_passing })}</Badge>
                <Badge tone="accent">{t("cv.changed", { n: d.changed })}</Badge>
              </div>
              <CompareHistogram before={d.before.histogram} after={d.after.histogram} pass={d.pass_percentage} />
              <div className="flex items-center justify-between">
                <Switch label={t("cv.onlyChanged")} checked={only} onChange={setOnly} />
              </div>
              <div className="max-h-56 overflow-auto rounded-lg border border-border">
                <table className="w-full text-[12.5px]">
                  <thead className="sticky top-0 bg-surface-2 text-[11.5px] text-muted">
                    <tr><th className="px-3 py-1.5 text-start font-medium">{t("cv.student")}</th><th className="px-3 py-1.5 text-start font-medium">{t("cv.before")}</th><th className="px-3 py-1.5 text-start font-medium">{t("cv.after")}</th><th className="px-3 py-1.5 text-start font-medium" /></tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {rows.slice(0, 300).map((s) => (
                      <tr key={s.paper_id} className={cn(s.now_passes && "bg-success-soft/60")}>
                        <td className="px-3 py-1.5" dir="auto">{s.name ?? s.number ?? "—"}</td>
                        <td className="tabular px-3 py-1.5 text-muted">{s.before}%</td>
                        <td className="tabular px-3 py-1.5 font-semibold">{s.after}%</td>
                        <td className="px-3 py-1.5 text-[11.5px]" dir="auto">{s.grade_before !== s.grade_after ? <span className="text-success">{s.grade_after.split(" / ")[0]}</span> : ""}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </div>
    </Dialog>
  );
}

function CompareHistogram({ before, after, pass }: { before: number[]; after: number[]; pass: number }) {
  const { t } = useI18n();
  // Bars grow up from the axis when the preview first shows, then morph
  // (with a little spring) every time the curve changes.
  const [grown, setGrown] = useState(false);
  useEffect(() => { const r = requestAnimationFrame(() => requestAnimationFrame(() => setGrown(true))); return () => cancelAnimationFrame(r); }, []);
  const max = Math.max(1, ...before, ...after);
  return (
    <Card className="px-4 pb-2 pt-3">
      <div className="mb-2 flex gap-4 text-[11.5px] text-muted">
        <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-border-strong" />{t("cv.before")}</span>
        <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-accent" />{t("cv.after")}</span>
      </div>
      <div dir="ltr" className="flex h-28 items-end gap-2 pt-4">
        {after.map((a, i) => (
          <div key={i} className="flex h-full flex-1 items-end gap-0.5">
            <div className="flex-1 rounded-t bg-border-strong/70" style={{ height: `${grown ? (100 * before[i]) / max : 0}%`, transition: `height 600ms cubic-bezier(0.34, 1.4, 0.64, 1) ${i * 30}ms` }} />
            <div className="relative flex-1 rounded-t" style={{ height: `${grown ? (100 * a) / max : 0}%`, background: i * 10 >= pass ? "var(--accent)" : "color-mix(in oklab, var(--danger) 60%, transparent)",
              transition: `height 650ms cubic-bezier(0.34, 1.56, 0.64, 1) ${i * 30 + 60}ms, background-color 400ms` }}>
              {a > 0 && <span className="absolute inset-x-0 -top-4 flex justify-center text-[10px] font-semibold text-fg"><Odometer value={a} /></span>}
            </div>
          </div>
        ))}
      </div>
      <div dir="ltr" className="mt-1 flex gap-2 text-[10.5px] text-muted">{after.map((_, i) => <span key={i} className="flex-1 text-center">{i * 10}</span>)}</div>
    </Card>
  );
}

// ------------------------------------------------------- key may be wrong

export function KeySuspectBanner({ examId, versions, onChanged }: { examId: number; versions: number; onChanged: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const sus = useAsync<KeySuspect[]>(() => api.results.keySuspects(examId), [examId]);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string>();
  const record = useUndo();
  const list = (sus.data ?? []).filter((s) => !hidden.has(`${s.version}:${s.question}`));
  if (!list.length) return null;
  const fix = async (s: KeySuspect, how: "letter" | "everyone") => {
    const id = `${s.version}:${s.question}`;
    setBusy(id);
    try {
      const before = (await api.exams.getKey(examId, s.version)).questions.find((q) => q.question === s.question);
      await api.exams.setKey(examId, { [String(s.question)]: how === "letter" ? s.letter : { policy: "everyone" } }, s.version);
      if (before) record(t("ks.fixed", { q: s.question }), async () => {
        await api.exams.setKey(examId, { [String(s.question)]: { correct: before.correct, marks: before.marks, policy: before.policy ?? "normal" } }, s.version);
      });
      else toast("success", t("ks.fixed", { q: s.question }));
      sus.reload();
      onChanged();
    } catch (e) { toast("error", (e as Error).message); } finally { setBusy(undefined); }
  };
  return (
    <div className="u-fade-up mb-4 overflow-hidden rounded-lg border border-warning/40 bg-warning-soft">
      <div className="flex items-center gap-2 px-4 py-2.5 text-[13.5px] font-semibold">
        <AlertTriangle className="size-4 text-warning" />{t("ks.title", { n: list.length })}
      </div>
      <ul className="divide-y divide-warning/20 border-t border-warning/20 bg-surface/60">
        {list.slice(0, 6).map((s) => {
          const id = `${s.version}:${s.question}`;
          return (
            <li key={id} className="flex flex-wrap items-center gap-2 px-4 py-2 text-[13px]">
              <span className="min-w-0 flex-1">{t("ks.one", { q: s.question, v: versions > 1 ? ` (${s.version})` : "", key: s.key, pct: s.upper_pct, letter: s.letter, kpct: s.key_upper_pct })}</span>
              <Button size="sm" variant="primary" disabled={!!busy} onClick={() => void fix(s, "letter")}>{busy === id && <Spinner />}{t("ks.use", { letter: s.letter })}</Button>
              <Button size="sm" disabled={!!busy} onClick={() => void fix(s, "everyone")}>{t("ks.everyone")}</Button>
              <Button size="sm" variant="ghost" onClick={() => setHidden((h) => new Set(h).add(id))}>{t("ks.dismiss")}</Button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------- box plot

export function BoxPlotCard({ s }: { s: ResultSummary }) {
  const { t } = useI18n();
  const b = s.box;
  if (!b) return null;
  const X = (v: number) => `${Math.max(0, Math.min(100, v))}%`;
  return (
    <Card>
      <CardHeader title={t("rs.box")} description={t("rs.boxHint")} />
      <div className="px-6 pb-4 pt-6">
        <div dir="ltr" className="relative h-16">
          <div className="absolute inset-y-0 bg-danger/5" style={{ left: 0, width: X(s.pass_percentage) }} />
          <div className="absolute top-1/2 h-px bg-border-strong" style={{ left: X(b.min), width: `${b.max - b.min}%` }} />
          <div className="absolute top-3 h-10 w-px bg-border-strong" style={{ left: X(b.min) }} />
          <div className="absolute top-3 h-10 w-px bg-border-strong" style={{ left: X(b.max) }} />
          <div className="u-grow-x absolute top-2 h-12 rounded-md border-2 border-accent bg-accent-soft" style={{ left: X(b.q1), width: `${Math.max(0.6, b.q3 - b.q1)}%` }} />
          <div className="absolute top-2 h-12 w-[3px] -translate-x-1/2 rounded bg-accent-strong" style={{ left: X(b.median) }} />
          {s.mean != null && <div className="absolute top-0 size-2.5 -translate-x-1/2 rotate-45 bg-fg" style={{ left: X(s.mean) }} title={`${t("rs.mean")} ${s.mean}%`} />}
          <div className="absolute inset-y-0 border-s-2 border-dashed border-danger/60" style={{ left: X(s.pass_percentage) }} />
        </div>
        <div dir="ltr" className="relative mt-1 h-4 text-[10.5px] text-muted">
          {[0, 25, 50, 75, 100].map((v) => <span key={v} className="absolute -translate-x-1/2" style={{ left: `${v}%` }}>{v}</span>)}
        </div>
        <div className="mt-3 grid grid-cols-5 gap-2 text-center text-[12px]">
          {([["rs.min", b.min], ["rs.q1", b.q1], ["rs.median", b.median], ["rs.q3", b.q3], ["rs.max", b.max]] as const).map(([k, v]) => (
            <div key={k} className="rounded-md bg-surface-2 py-1.5"><div className="text-muted">{t(k)}</div><div className="tabular font-semibold">{v}%</div></div>
          ))}
        </div>
      </div>
    </Card>
  );
}

// --------------------------------------------------------- presentation

export function PresentButton({ examId, examName }: { examId: number; examName: string }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button data-shortcut="results.present" onClick={() => setOpen(true)}><Presentation />{t("rs.present")}</Button>
      {open && <PresentationMode examId={examId} examName={examName} onClose={() => setOpen(false)} />}
    </>
  );
}

export function PresentationMode({ examId, examName, onClose }: { examId: number; examName: string; onClose: () => void }) {
  const { t, lang, dir } = useI18n();
  const toast = useToast();
  const s = useAsync(() => api.results.summary(examId), [examId]);
  const qs = useAsync(() => api.results.questions(examId), [examId]);
  const [i, setI] = useState(0);
  const [saving, setSaving] = useState(false);
  const slides = ["summary", "dist", "grades", "hard"] as const;
  const n = slides.length;
  const go = useCallback((d: number) => setI((x) => Math.max(0, Math.min(n - 1, x + d))), [n]);
  useEffect(() => {
    const rtl = dir === "rtl";
    const k = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight" || e.key === "PageDown" || e.key === " ") go(e.key === "ArrowRight" && rtl ? -1 : 1);
      else if (e.key === "ArrowLeft" || e.key === "PageUp") go(rtl ? 1 : -1);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", k);
    document.documentElement.requestFullscreen?.().catch(() => {});
    return () => {
      window.removeEventListener("keydown", k);
      if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    };
  }, [go, onClose, dir]);
  const pdf = async () => {
    setSaving(true);
    try { await saveGenerated((o) => api.reports.pdf({ exam_id: examId, kind: "presentation", lang, ...o }), `${examName}-presentation.pdf`, "pdf", "application/pdf"); }
    catch (e) { toast("error", (e as Error).message); } finally { setSaving(false); }
  };
  const sum = s.data;
  const hard = useMemo(() => [...(qs.data ?? [])].filter((q) => q.p != null).sort((a, b) => a.p! - b.p!).slice(0, 4), [qs.data]);
  return createPortal(
    <div dir={dir} data-block-shortcuts className="fixed inset-0 z-[200] flex flex-col bg-[#0d1b16] text-white">
      <div className="flex items-center gap-3 px-8 py-4 text-white/70">
        <div className="min-w-0 flex-1">
          <div className="truncate text-[15px] font-semibold text-white" dir="auto">{examName}</div>
          <div className="text-[12px]">{t("pr.title")} · {t("pr.noNames")}</div>
        </div>
        <Button size="sm" className="border-white/20 bg-white/10 text-white hover:bg-white/20" disabled={saving} onClick={() => void pdf()}>{saving ? <Spinner /> : <FileDown />}{t("pr.pdf")}</Button>
        <button type="button" aria-label={t("pr.exit")} title={t("pr.exit")} onClick={onClose} className="rounded-md p-2 hover:bg-white/10"><X className="size-5" /></button>
      </div>
      <div className="relative min-h-0 flex-1 px-[6vw] pb-6">
        {!sum ? <div className="flex h-full items-center justify-center"><Spinner /></div> : (
          <div key={i} className="u-fade-up flex h-full flex-col">
            <h2 className="mb-[3vh] text-[clamp(22px,3vw,44px)] font-bold">{t(`pr.slide.${slides[i]}` as TKey)}</h2>
            {slides[i] === "summary" && <SlideSummary s={sum} />}
            {slides[i] === "dist" && <SlideBars items={sum.histogram.map((h) => ({ label: `${h.from}–${h.to}`, count: h.count, good: h.from >= sum.pass_percentage }))} />}
            {slides[i] === "grades" && <SlideBars items={sum.grade_distribution.map((g) => ({ label: (lang === "ar" ? g.grade.split(" / ")[0] : g.grade.split(" / ").pop()) ?? g.grade, count: g.count, good: true }))} total={sum.graded} />}
            {slides[i] === "hard" && <SlideHard qs={hard} />}
          </div>
        )}
      </div>
      <div className="flex items-center justify-center gap-4 pb-6 text-white/70">
        <button type="button" onClick={() => go(-1)} disabled={i === 0} className="rounded-full p-2 hover:bg-white/10 disabled:opacity-30">{dir === "rtl" ? <ChevronRight className="size-6" /> : <ChevronLeft className="size-6" />}</button>
        <div className="flex gap-2">{slides.map((x, k) => <button key={x} type="button" aria-label={String(k + 1)} onClick={() => setI(k)} className={cn("h-2 rounded-full transition-all", k === i ? "w-8 bg-[#7fd4a8]" : "w-2 bg-white/30")} />)}</div>
        <button type="button" onClick={() => go(1)} disabled={i === n - 1} className="rounded-full p-2 hover:bg-white/10 disabled:opacity-30">{dir === "rtl" ? <ChevronLeft className="size-6" /> : <ChevronRight className="size-6" />}</button>
      </div>
    </div>,
    document.body,
  );
}

function SlideSummary({ s }: { s: ResultSummary }) {
  const { t } = useI18n();
  const items: [TKey, string][] = [["pr.students", String(s.graded)], ["rs.mean", pct(s.mean)], ["rs.passRate", pct(s.pass_rate)],
    ["rs.median", pct(s.median)], ["rs.highest", pct(s.highest)], ["rs.lowest", pct(s.lowest)]];
  return (
    <div className="grid flex-1 grid-cols-3 content-center gap-[2vw]">
      {items.map(([k, v], i) => (
        <div key={k} className="u-scale-in rounded-2xl bg-white/[0.06] px-[2vw] py-[4vh] text-center" style={{ animationDelay: `${i * 70}ms` }}>
          <div className="tabular text-[clamp(36px,6vw,96px)] font-bold leading-none text-[#7fd4a8]" dir="ltr">{v}</div>
          <div className="mt-3 text-[clamp(14px,1.5vw,24px)] text-white/70">{t(k)}</div>
        </div>
      ))}
    </div>
  );
}

function SlideBars({ items, total }: { items: { label: string; count: number; good: boolean }[]; total?: number }) {
  const max = Math.max(1, ...items.map((x) => x.count));
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div dir="ltr" className="flex min-h-0 flex-1 items-end gap-[1.2vw]">
        {items.map((x, i) => (
          <div key={x.label} className="flex h-full flex-1 flex-col items-center justify-end gap-2">
            <span className="tabular text-[clamp(16px,2vw,32px)] font-semibold">{x.count}{total ? <span className="text-[0.6em] text-white/50"> ({Math.round((100 * x.count) / total)}%)</span> : null}</span>
            <div className={cn("u-grow-y w-full rounded-t-lg", x.good ? "bg-[#7fd4a8]" : "bg-[#e07a6f]")} style={{ height: `${(80 * x.count) / max}%`, animationDelay: `${i * 50}ms` }} />
          </div>
        ))}
      </div>
      <div dir="ltr" className="mt-2 flex gap-[1.2vw] text-center text-[clamp(11px,1.2vw,20px)] text-white/70">{items.map((x) => <span key={x.label} className="flex-1 truncate" dir="auto">{x.label}</span>)}</div>
    </div>
  );
}

function SlideHard({ qs }: { qs: QuestionStat[] }) {
  const { t } = useI18n();
  return (
    <div className="grid flex-1 grid-cols-2 content-center gap-[2vw]">
      {qs.map((q, i) => (
        <div key={q.question} className="u-scale-in rounded-2xl bg-white/[0.06] p-[2vw]" style={{ animationDelay: `${i * 80}ms` }}>
          <div className="mb-4 flex items-baseline justify-between">
            <span className="text-[clamp(20px,2.4vw,40px)] font-bold">{t("rs.q")} {q.question}</span>
            <span className="text-[clamp(13px,1.3vw,22px)] text-white/70"><b className="tabular text-[#7fd4a8]">{Math.round((q.p ?? 0) * 100)}%</b> {t("pr.correctPct")}</span>
          </div>
          <div className="space-y-2">
            {q.options.map((o) => (
              <div key={o.letter} dir="ltr" className="flex items-center gap-3 text-[clamp(13px,1.3vw,22px)]">
                <span className={cn("flex size-[1.8em] items-center justify-center rounded-full font-bold", o.is_key ? "bg-[#7fd4a8] text-[#0d1b16]" : q.most_common_wrong?.letter === o.letter ? "bg-[#e07a6f] text-[#0d1b16]" : "bg-white/10")}>{o.letter}</span>
                <div className="h-[0.9em] flex-1 overflow-hidden rounded bg-white/10"><div className={cn("u-grow-x h-full rounded", o.is_key ? "bg-[#7fd4a8]" : "bg-white/40")} style={{ width: `${o.pct}%` }} /></div>
                <span className="tabular w-[3.5em] text-end">{o.pct}%</span>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/** KR-20 reliability as a small gauge: how consistently the questions measure
 *  the same thing. */
export function ReliabilityCard({ r }: { r: Reliability }) {
  const { t } = useI18n();
  const tone = r.level === "excellent" || r.level === "good" ? "var(--success)" : r.level === "fair" ? "var(--warning)" : "var(--danger)";
  const len = Math.PI * 34;
  return (
    <div className="u-fade-up mb-4 flex flex-wrap items-center gap-4 rounded-lg border border-border bg-surface px-4 py-3">
      <svg viewBox="0 0 80 46" className="h-11 w-20 shrink-0" aria-hidden>
        <path d="M6 42 A34 34 0 0 1 74 42" fill="none" stroke="var(--surface-2)" strokeWidth="8" strokeLinecap="round" />
        <path d="M6 42 A34 34 0 0 1 74 42" fill="none" stroke={tone} strokeWidth="8" strokeLinecap="round"
          strokeDasharray={len} strokeDashoffset={len * (1 - r.kr20)} style={{ transition: "stroke-dashoffset 1.1s cubic-bezier(.2,.8,.2,1)", animation: "u-gauge 1.1s cubic-bezier(.2,.8,.2,1) both", ["--len" as string]: len }} />
      </svg>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2 text-[13.5px] font-semibold">
          {t("rel.title")} <span className="tabular" dir="ltr">{r.kr20.toFixed(2)}</span>
          <Badge tone={r.level === "poor" ? "danger" : r.level === "fair" ? "warning" : "success"}>{t(`rel.${r.level}` as TKey)}</Badge>
        </div>
        <p className="text-[12.5px] text-muted">{t(`rel.${r.level}.b` as TKey)} <span className="opacity-70">({t("rel.meta", { q: r.items, n: r.students })})</span></p>
      </div>
    </div>
  );
}
