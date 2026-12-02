import { CheckCircle2, ScanLine, X } from "lucide-react";
import { useJob } from "@/lib/job";
import { useI18n } from "@/lib/i18n";
import { navigate, useRoute } from "@/lib/router";
import { cn } from "@/lib/utils";

/** Import progress: bytes read from the files (big PDFs), else files done. */
export function importPct(job: { bytes_done?: number; bytes_total?: number; files_done?: number; files?: number }) {
  if (job.bytes_total) return Math.min(100, Math.round((100 * (job.bytes_done ?? 0)) / job.bytes_total));
  return Math.round(((job.files_done ?? 0) / Math.max(1, job.files ?? 1)) * 100);
}

/** Grading progress at the top of every page: a thin bar across the window
 *  and a small pill with the percentage. Click it to open the exam. */
export function JobBar() {
  const { t } = useI18n();
  const { job, dismiss } = useJob();
  const route = useRoute();
  if (!job || (!job.total && job.phase !== "import")) return null;
  const importing = job.phase === "import";
  const pct = importing ? importPct(job) : Math.round(((job.done ?? 0) / Math.max(1, job.total)) * 100);
  const onItsPage = route[0] === "scan" && Number(route[1]) === job.exam_id && !route[2];
  const left = !importing && job.running && job.done ? Math.round(((job.elapsed ?? 0) / job.done) * (job.total - job.done)) : null;
  return (
    <>
      <div className="pointer-events-none fixed inset-x-0 top-0 z-[70] h-[3px] bg-accent/15" aria-hidden>
        <div className={cn("h-full bg-accent transition-[width] duration-500", !job.running && "bg-success")} style={{ width: `${pct}%` }} />
        {job.running && <div className="absolute inset-y-0 w-24 animate-[u-splash-bar_1.2s_ease-in-out_infinite] bg-gradient-to-r from-transparent via-white/70 to-transparent" />}
      </div>
      {!onItsPage && (
        <div role="status" className="u-scale-in fixed start-1/2 top-3 z-[70] flex -translate-x-1/2 items-center gap-3 rounded-full border border-border bg-surface/95 py-1.5 pe-2 ps-3 text-[12.5px] shadow-lg backdrop-blur rtl:translate-x-1/2">
          <button type="button" onClick={() => navigate(`/scan/${job.exam_id}`)} className="flex items-center gap-2.5">
            {job.running ? (
              <span className="relative flex size-5 items-center justify-center">
                <svg viewBox="0 0 20 20" className="absolute inset-0 -rotate-90">
                  <circle cx="10" cy="10" r="8" fill="none" stroke="var(--surface-2)" strokeWidth="2.5" />
                  <circle cx="10" cy="10" r="8" fill="none" stroke="var(--accent)" strokeWidth="2.5" strokeLinecap="round"
                    strokeDasharray={50.3} strokeDashoffset={50.3 * (1 - pct / 100)} style={{ transition: "stroke-dashoffset 500ms" }} />
                </svg>
                <ScanLine className="size-2.5 text-accent" />
              </span>
            ) : <CheckCircle2 className="u-pop size-5 text-success" />}
            <span className="max-w-56 truncate font-medium" dir="auto">{importing ? t("job.importing") : job.running ? t("job.running") : t("job.done")} · {job.exam_name}</span>
            <span className="tabular font-semibold text-accent-strong" dir="ltr">{pct}%</span>
            <span className="tabular text-muted" dir="ltr">{importing ? `${job.files_done ?? 0}/${job.files}` : `${job.done}/${job.total}`}</span>
            {left != null && <span className="text-muted">{t("job.left", { s: left })}</span>}
          </button>
          {!job.running && (
            <button type="button" aria-label={t("common.close")} onClick={dismiss} className="rounded-full p-1 text-muted hover:bg-surface-2 hover:text-fg"><X className="size-3.5" /></button>
          )}
        </div>
      )}
    </>
  );
}
