import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Check, CheckCircle2, Clock, Eye, Square, X, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/misc";
import { CountUp, ProgressRing } from "@/components/ui/motion";
import { api } from "@/lib/engine";
import { useI18n } from "@/lib/i18n";
import type { PaperDetail, PaperRow } from "@/lib/types";
import { cn } from "@/lib/utils";

export interface Run {
  n: number;
  done: number;
  start: number;
  papers: PaperRow[];
  finished?: number; // ms timestamp
  elapsed?: number; // seconds, from the engine
  counts?: { ok: number; review: number; failed: number };
  importing?: { done: number; total: number; pct: number }; // copying the files, before reading
}

/** Live view of a grading run: a ring with the count and time left, the
 *  papers appearing as small sheet cards with their outcome, and a summary
 *  when the run completes. */
export function LiveRun({ run, onStop, onClose, onReview }: { run: Run; onStop: () => void; onClose: () => void; onReview: () => void }) {
  const { t } = useI18n();
  const ok = run.counts?.ok ?? run.papers.filter((p) => p.status === "processed" || p.status === "approved").length;
  const review = run.counts?.review ?? run.papers.filter((p) => p.status === "needs_review").length;
  const failed = run.counts?.failed ?? run.papers.filter((p) => p.status === "failed").length;
  const elapsed = run.elapsed ?? ((run.finished ?? Date.now()) - run.start) / 1000;
  const rate = run.done > 0 ? elapsed / run.done : 0;
  const left = Math.max(0, Math.round(rate * (run.n - run.done)));
  const done = !!run.finished;
  const shown = run.papers.slice(-30);
  return (
    <Card className={cn("u-scale-in mb-4 overflow-hidden", done && "border-success/40")}>
      <div className="flex flex-col gap-5 p-5 md:flex-row md:items-center">
        <div className={cn("rounded-full", done && "u-pulse")}>
          <ProgressRing value={run.importing ? run.importing.pct / 100 : run.n ? run.done / run.n : 0} size={132} stroke={10} tone={done ? "success" : "accent"}>
            {run.importing ? (
              <>
                <span className="tabular text-[26px] font-bold leading-none" dir="ltr">{run.importing.pct}%</span>
                <span className="tabular mt-1 text-[12px] text-muted">{run.importing.done}/{run.importing.total} {t("live.files")}</span>
              </>
            ) : done ? (
              <CheckCircle2 className="u-pop size-9 text-success" />
            ) : (
              <>
                <span className="tabular text-[26px] font-bold leading-none" dir="ltr">{Math.round((100 * run.done) / Math.max(1, run.n))}%</span>
                <span className="tabular mt-1 text-[12px] text-muted" dir="ltr">{run.done} / {run.n}</span>
              </>
            )}
          </ProgressRing>
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="font-display text-[17px] font-bold">{run.importing ? t("job.importing") : done ? t("live.doneTitle") : t("live.title")}</h3>
              <p className="mt-1 flex items-center gap-1.5 text-[13px] text-muted">
                <Clock className="size-3.5" />
                {done ? t("live.took", { s: elapsed.toFixed(1) }) : run.done ? t("live.left", { s: left }) : t("live.starting")}
                {!done && run.done > 0 && <span className="tabular"> · {(1 / Math.max(rate, 1e-3)).toFixed(1)} {t("live.perSec")}</span>}
              </p>
            </div>
            {done ? (
              <Button size="icon" variant="ghost" aria-label={t("common.close")} onClick={onClose}><X /></Button>
            ) : (
              <Button size="sm" variant="ghost" onClick={onStop}><Square />{t("sc.stop")}</Button>
            )}
          </div>
          <div className="mt-3 grid grid-cols-3 gap-2 sm:max-w-md">
            <Tally tone="success" icon={<Check />} label={t("live.ok")} n={ok} />
            <Tally tone="warning" icon={<AlertTriangle />} label={t("live.review")} n={review} />
            <Tally tone="danger" icon={<XCircle />} label={t("live.failed")} n={failed} />
          </div>
          {done && review > 0 && (
            <Button className="u-fade mt-3" variant="primary" size="sm" onClick={onReview}><Eye />{t("live.reviewNow", { n: review })}</Button>
          )}
        </div>
        <LiveScene papers={run.papers} />
      </div>
      {shown.length > 0 && (
        <div className="border-t border-border bg-surface-2/50 px-5 py-4">
          <div className="flex flex-wrap gap-2.5">
            {shown.map((p) => <MiniSheet key={p.id} p={p} />)}
            {!done && Array.from({ length: Math.min(3, run.n - run.done) }, (_, i) => (
              <div key={`w${i}`} className="u-skel h-[74px] w-[56px] rounded-md" style={{ animationDelay: `${i * 150}ms` }} />
            ))}
          </div>
        </div>
      )}
    </Card>
  );
}

function Tally({ tone, icon, label, n }: { tone: "success" | "warning" | "danger"; icon: React.ReactNode; label: string; n: number }) {
  const c = { success: "bg-success-soft text-success", warning: "bg-warning-soft text-warning", danger: "bg-danger-soft text-danger" }[tone];
  return (
    <div className="flex items-center gap-2 rounded-lg border border-border bg-surface px-2.5 py-2">
      <span className={cn("flex size-7 items-center justify-center rounded-md [&_svg]:size-4", c)}>{icon}</span>
      <div className="leading-tight">
        <CountUp value={n} duration={400} className="block text-[16px] font-semibold" />
        <span className="text-[11px] text-muted">{label}</span>
      </div>
    </div>
  );
}

/** A tiny answer sheet that drops in with its outcome badge. */
function MiniSheet({ p }: { p: PaperRow }) {
  const tone = p.status === "failed" ? "danger" : p.status === "needs_review" ? "warning" : "success";
  const color = { success: "var(--success)", warning: "var(--warning)", danger: "var(--danger)" }[tone];
  const seed = p.id * 7;
  return (
    <div className="u-pop relative" title={p.full_name ?? p.student_number ?? p.student_number_read ?? `#${p.id}`}>
      <svg width="56" height="74" viewBox="0 0 56 74" className="block">
        <rect x="0.75" y="0.75" width="54.5" height="72.5" rx="4" fill="var(--surface)" stroke="var(--border-strong)" strokeWidth="1.2" />
        <rect x="7" y="6" width="22" height="3" rx="1.5" fill="var(--border-strong)" />
        {Array.from({ length: 5 }, (_, r) => (
          <g key={r} transform={`translate(8 ${16 + r * 9})`}>
            {[0, 1, 2, 3].map((c) => (
              <circle key={c} cx={c * 11 + 3} cy="2.5" r="2.6" stroke="var(--border-strong)" strokeWidth="0.9"
                fill={(seed + r * 3 + c) % 4 === 0 ? "var(--fg)" : "none"} fillOpacity="0.55" />
            ))}
          </g>
        ))}
      </svg>
      <span className="absolute -bottom-1.5 -end-1.5 flex size-5 items-center justify-center rounded-full border-2 border-surface text-white [&_svg]:size-3"
        style={{ background: color }}>
        {tone === "success" ? <Check strokeWidth={3} /> : tone === "warning" ? <span className="text-[10px] font-bold">!</span> : <X strokeWidth={3} />}
      </span>
      {p.percentage != null && (
        <span className="tabular absolute inset-x-0 bottom-1 text-center text-[9.5px] font-semibold text-muted">{Math.round(p.percentage)}%</span>
      )}
    </div>
  );
}

const SCAN_MS = 1500;

/** The sheet being read right now: its photo, a scan line sweeping down and
 *  the marked bubbles lighting up as the line passes them, green when the
 *  answer matches the key and red when it doesn't. */
function LiveScene({ papers }: { papers: PaperRow[] }) {
  const { t } = useI18n();
  const latest = [...papers].reverse().find((p) => p.status !== "failed");
  const [d, setD] = useState<PaperDetail | null>(null);
  const busy = useRef(false);
  const shownAt = useRef(0);
  const want = latest?.id;
  useEffect(() => {
    if (want == null || busy.current || d?.paper.id === want) return;
    // Let each sheet play its sweep before the next one replaces it.
    const wait = Math.max(0, SCAN_MS + 300 - (Date.now() - shownAt.current));
    busy.current = true;
    const h = window.setTimeout(() => {
      api.scan.paper(want).then((x) => { shownAt.current = Date.now(); setD(x); })
        .catch(() => {}).finally(() => { busy.current = false; });
    }, wait);
    return () => { window.clearTimeout(h); busy.current = false; };
  }, [want, d]);
  if (!d?.image) {
    return want == null ? null : <div className="u-skel hidden h-[240px] w-[170px] shrink-0 rounded-lg md:block" />;
  }
  const [W, H] = d.page_mm ?? [210, 297];
  const marks: { x: number; y: number; r: number; good: boolean }[] = [];
  if (d.aligned && d.bubbles) {
    for (const a of d.answers) {
      const pts = d.bubbles[String(a.question_no)];
      const v = a.final_answer ?? a.detected;
      if (!pts || !v) continue;
      for (const L of v) {
        const i = "ABCDE".indexOf(L);
        if (i < 0 || !pts[i]) continue;
        marks.push({ x: pts[i][0], y: pts[i][1], r: pts[i][2], good: !a.key || a.key.includes(L) });
      }
    }
  }
  const name = d.paper.full_name ?? d.paper.student_number ?? d.paper.student_number_read ?? `#${d.paper.id}`;
  return (
    <div key={d.paper.id} className="u-fade hidden shrink-0 md:block" aria-hidden>
      <div dir="ltr" className="relative h-[240px] overflow-hidden rounded-lg border border-border bg-white shadow-sm" style={{ aspectRatio: `${W} / ${H}` }}>
        <img src={`data:image/jpeg;base64,${d.image}`} alt="" className="block size-full object-cover opacity-90" draggable={false} />
        <svg className="absolute inset-0 size-full" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
          {marks.map((m, i) => (
            <circle key={i} className="live-bubble" cx={m.x} cy={m.y} r={m.r + 0.8}
              fill={m.good ? "#16a34a" : "#dc2626"} fillOpacity={0.45} stroke={m.good ? "#16a34a" : "#dc2626"} strokeWidth={0.7}
              style={{ animationDelay: `${Math.round((m.y / H) * SCAN_MS)}ms` }} />
          ))}
        </svg>
        <div className="live-scanline" style={{ animationDuration: `${SCAN_MS}ms` }} />
      </div>
      <p className="mt-1.5 max-w-[170px] truncate text-center text-[11px] text-muted" title={name}>{t("live.reading")} · {name}</p>
    </div>
  );
}
