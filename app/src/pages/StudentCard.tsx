/** Quick cards that open on hover: a student (score ring, answer strip, the
 *  sheet thumbnail, compared with the class) and a question (choices). */
import { AlertTriangle, ExternalLink, FileText, Hash } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { HoverCard } from "@/components/ui/hovercard";
import { Skeleton } from "@/components/ui/motion";
import { useToast } from "@/components/ui/toast";
import { api, saveGenerated } from "@/lib/engine";
import { useI18n } from "@/lib/i18n";
import { navigate } from "@/lib/router";
import type { PaperDetail, QuestionStat, ResultSummary, StudentResult } from "@/lib/types";
import { cn } from "@/lib/utils";
import { loadPaper } from "./SheetPeek";

const results = new Map<number, Promise<StudentResult>>();
const summaries = new Map<number, { at: number; p: Promise<ResultSummary> }>();
function loadResult(id: number) {
  if (!results.has(id)) { const p = api.results.student(id); p.catch(() => results.delete(id)); results.set(id, p); }
  if (results.size > 60) results.delete(results.keys().next().value!);
  return results.get(id)!;
}
function loadSummary(examId: number) {
  const c = summaries.get(examId);
  if (c && Date.now() - c.at < 15000) return c.p;
  const p = api.results.summary(examId);
  summaries.set(examId, { at: Date.now(), p });
  return p;
}
/** Forget cached cards after a regrade. */
export function forgetCards() { results.clear(); summaries.clear(); }

export function StudentHover({ paperId, examId, rank, total, children }: { paperId: number; examId: number; rank?: number; total?: number; children: ReactNode }) {
  return <HoverCard width={360} content={() => <StudentCard paperId={paperId} examId={examId} rank={rank} total={total} />}>{children}</HoverCard>;
}

function initials(name: string | null | undefined) {
  if (!name) return "؟";
  const p = name.trim().split(/\s+/);
  // ZWNJ keeps Arabic initials as separate letters instead of joining them.
  return (p[0]?.[0] ?? "") + (p[1]?.[0] ? `\u200c${p[1][0]}` : "");
}

function Ring({ pct, pass }: { pct: number; pass: boolean }) {
  const r = 26, c = 2 * Math.PI * r;
  return (
    <svg viewBox="0 0 64 64" className="size-16 shrink-0 -rotate-90">
      <circle cx="32" cy="32" r={r} fill="none" strokeWidth="6" className="stroke-surface-2" />
      <circle cx="32" cy="32" r={r} fill="none" strokeWidth="6" strokeLinecap="round"
        className={cn("transition-[stroke-dashoffset] duration-700", pass ? "stroke-accent" : "stroke-danger")} style={{ strokeDasharray: c, strokeDashoffset: c * (1 - Math.min(1, pct / 100)) }} />
      <text x="32" y="32" dominantBaseline="central" textAnchor="middle" className="rotate-90 fill-fg text-[13px] font-bold" style={{ transformOrigin: "32px 32px" }}>{Math.round(pct)}%</text>
    </svg>
  );
}

function StudentCard({ paperId, examId, rank, total }: { paperId: number; examId: number; rank?: number; total?: number }) {
  const { t, lang } = useI18n();
  const toast = useToast();
  const [d, setD] = useState<StudentResult | null>(null);
  const [s, setS] = useState<ResultSummary | null>(null);
  const [img, setImg] = useState<PaperDetail | null>(null);
  useEffect(() => {
    let live = true;
    loadResult(paperId).then((x) => live && setD(x), () => {});
    loadSummary(examId).then((x) => live && setS(x), () => {});
    loadPaper(paperId).then((x) => live && setImg(x), () => {});
    return () => { live = false; };
  }, [paperId, examId]);
  if (!d) return <div className="space-y-3 p-4"><Skeleton className="h-10 w-2/3" /><Skeleton className="h-16" /><Skeleton className="h-6" /></div>;
  const p = d.paper as StudentResult["paper"] & { student_number?: string | null; student_number_read?: string | null };
  const res = d.result;
  const pct = res?.percentage ?? null;
  const pass = pct != null && s ? pct >= s.pass_percentage : true;
  const diff = pct != null && s?.mean != null ? Math.round((pct - s.mean) * 10) / 10 : null;
  const number = p.student_number ?? p.student_number_read ?? "";
  const counts = { correct: 0, wrong: 0, blank: 0 };
  for (const a of d.answers) {
    if (a.outcome === "correct") counts.correct++;
    else if (a.outcome === "blank") counts.blank++;
    else if (a.outcome) counts.wrong++;
  }
  return (
    <div>
      <div className="flex items-start gap-3 border-b border-border bg-surface-2/50 p-4">
        <span className={cn("flex size-10 shrink-0 items-center justify-center rounded-full text-[14px] font-bold", pass ? "bg-accent-soft text-accent-strong" : "bg-danger-soft text-danger")}>{initials(p.full_name)}</span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[14.5px] font-semibold" dir="auto">{p.full_name ?? t("rs.unknownStudent")}</div>
          <div className="truncate text-[12px] text-muted"><span className="tabular" dir="ltr">{number || "—"}</span>{p.department ? ` · ${p.department}` : ""}</div>
        </div>
        {img?.image && (
          <button type="button" title={t("cm.openSheet")} onClick={() => navigate(`/scan/${examId}/review/${paperId}`)}
            className="u-fade h-16 w-12 shrink-0 overflow-hidden rounded border border-border bg-white shadow-sm transition-transform hover:scale-105">
            <img src={`data:image/jpeg;base64,${img.image}`} alt="" className="size-full object-cover object-top" />
          </button>
        )}
      </div>
      <div className="flex items-center gap-4 p-4">
        {pct != null ? <Ring pct={pct} pass={pass} /> : <div className="size-16" />}
        <div className="min-w-0 flex-1 space-y-1 text-[12.5px]">
          {res && <div className="tabular font-semibold" dir="auto">{res.score} / {res.max_score} · <span>{(lang === "ar" ? res.grade.split(" / ")[0] : res.grade.split(" / ").pop()) ?? res.grade}</span></div>}
          {rank != null && <div className="text-muted">{t("rs.rank")} <b className="tabular text-fg">{rank}</b>{total ? <span className="tabular"> / {total}</span> : null}</div>}
          {diff != null && (
            <span className={cn("inline-flex rounded-full px-2 py-0.5 text-[11.5px] font-semibold", diff >= 0 ? "bg-success-soft text-success" : "bg-danger-soft text-danger")}>
              <span dir="ltr">{diff >= 0 ? "+" : ""}{diff}</span>&nbsp;{t("hc.vsMean")}
            </span>
          )}
        </div>
      </div>
      <div className="px-4 pb-3">
        <div dir="ltr" className="flex flex-wrap gap-[3px]">
          {d.answers.map((a) => (
            <span key={a.question} title={`${t("rs.q")} ${a.question}: ${a.answer || "–"}${a.key ? ` (${a.key})` : ""}`}
              className={cn("size-[11px] rounded-[3px]", a.outcome === "correct" ? "bg-success" : a.outcome === "blank" ? "bg-warning/70" : a.outcome ? "bg-danger" : "bg-border-strong")} />
          ))}
        </div>
        <div className="mt-2 flex gap-3 text-[11.5px] text-muted">
          <span><b className="tabular text-success">{counts.correct}</b> {t("rs.correct")}</span>
          <span><b className="tabular text-danger">{counts.wrong}</b> {t("rs.wrong")}</span>
          <span><b className="tabular text-warning">{counts.blank}</b> {t("rs.blank")}</span>
        </div>
      </div>
      <div className="flex border-t border-border text-[12px]">
        <CardAction icon={ExternalLink} label={t("cm.openSheet")} onClick={() => navigate(`/scan/${examId}/review/${paperId}`)} />
        <CardAction icon={FileText} label="PDF" onClick={async () => {
          try { await saveGenerated((o) => api.reports.pdf({ exam_id: examId, kind: "students", lang, paper_ids: [paperId], ...o }), `${p.full_name ?? paperId}.pdf`, "pdf", "application/pdf"); }
          catch (e) { toast("error", (e as Error).message); }
        }} />
        <CardAction icon={Hash} label={t("cm.copyId")} disabled={!number} onClick={async () => {
          try { await navigator.clipboard.writeText(number); toast("success", t("cm.copied")); } catch { toast("error", t("cm.copyFailed")); }
        }} />
      </div>
    </div>
  );
}

function CardAction({ icon: Icon, label, onClick, disabled }: { icon: typeof Hash; label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick}
      className="flex flex-1 items-center justify-center gap-1.5 py-2.5 text-muted transition-colors hover:bg-surface-2 hover:text-fg disabled:opacity-40 [&:not(:last-child)]:border-e [&:not(:last-child)]:border-border">
      <Icon className="size-3.5" />{label}
    </button>
  );
}

export function QuestionHover({ q, children }: { q: QuestionStat; children: ReactNode }) {
  const { t } = useI18n();
  return (
    <HoverCard width={300} content={() => (
      <div>
        <div className="flex items-baseline justify-between border-b border-border bg-surface-2/50 px-4 py-3">
          <span className="text-[15px] font-bold">{t("rs.q")} {q.question}</span>
          <span className="text-[12px] text-muted">{t("rs.key")}: <b className="text-accent-strong">{q.key || "—"}</b></span>
        </div>
        <div className="grid grid-cols-3 gap-2 px-4 pt-3 text-center text-[11.5px]">
          <div className="rounded-md bg-surface-2 py-1.5"><div className="text-muted">{t("rs.p")}</div><div className="tabular font-semibold">{q.p == null ? "—" : `${Math.round(q.p * 100)}%`}</div></div>
          <div className="rounded-md bg-surface-2 py-1.5"><div className="text-muted">{t("rs.disc")}</div><div className="tabular font-semibold" dir="ltr">{q.discrimination ?? "—"}</div></div>
          <div className="rounded-md bg-surface-2 py-1.5"><div className="text-muted">{t("rs.blank")}</div><div className="tabular font-semibold">{q.blank_pct}%</div></div>
        </div>
        <div className="space-y-1.5 p-4">
          {q.options.map((o, i) => (
            <div key={o.letter} dir="ltr" className="flex items-center gap-2 text-[12px]">
              <span className={cn("flex size-5 items-center justify-center rounded-full text-[10.5px] font-bold", o.is_key ? "bg-accent text-accent-fg" : q.key_suspect?.letter === o.letter ? "bg-warning text-white" : "bg-surface-2")}>{o.letter}</span>
              <div className="h-2.5 flex-1 overflow-hidden rounded bg-surface-2"><div className={cn("u-grow-x h-full rounded", o.is_key ? "bg-accent" : "bg-border-strong")} style={{ width: `${o.pct}%`, animationDelay: `${i * 40}ms` }} /></div>
              <span className="tabular w-11 text-end text-muted">{o.pct}%</span>
            </div>
          ))}
        </div>
        {q.key_suspect && (
          <div className="flex items-start gap-2 border-t border-warning/30 bg-warning-soft px-4 py-2.5 text-[12px]">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" />{t("ks.badgeTip", { letter: q.key_suspect.letter })} ({q.key_suspect.upper_pct}%)
          </div>
        )}
      </div>
    )}>{children}</HoverCard>
  );
}
