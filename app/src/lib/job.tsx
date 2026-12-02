import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { api } from "./engine";
import { useCelebrate } from "@/components/ui/celebrate";
import { useI18n } from "./i18n";
import { useToast } from "@/components/ui/toast";

export interface JobStatus {
  running: boolean; id?: number; exam_id?: number; exam_name?: string; total: number;
  phase?: "import" | "grade"; files?: number; files_done?: number;
  imported?: { added: number; duplicates: number; errors: { file: string; error: string }[] } | null; done?: number; ok?: number; review?: number; failed?: number;
  started?: number; finished?: number | null; elapsed?: number; error?: string | null;
  recent?: { id: number; status: string; percentage: number | null; full_name: string | null; student_number: string | null; student_number_read: string | null }[];
}
type Files = ({ path: string } | { name: string; data_base64: string })[];
type Ctx = { job: JobStatus | null; start: (examId: number, ids?: number[]) => Promise<void>; startImport: (examId: number, files: Files, group?: string) => Promise<void>;
  cancel: () => void; dismiss: () => void };
const C = createContext<Ctx>({ job: null, start: async () => {}, startImport: async () => {}, cancel: () => {}, dismiss: () => {} });

/** The background grading run, visible from every page. */
export function JobProvider({ children }: { children: ReactNode }) {
  const [job, setJob] = useState<JobStatus | null>(null);
  const [dismissed, setDismissed] = useState<number | null>(null);
  const celebrate = useCelebrate();
  const { t } = useI18n();
  // When a run we watched finishes: a short celebration with quick links.
  const watching = useRef<number | null>(null);
  useEffect(() => {
    if (!job) return;
    if (job.running) { watching.current = job.id ?? null; return; }
    if (watching.current !== job.id || !job.done) return;
    watching.current = null;
    const e = job.exam_id;
    celebrate({
      title: t("cel.graded"),
      subtitle: t("cel.gradedSub", { n: job.done, s: Math.round(job.elapsed ?? 0), exam: job.exam_name ?? "" }),
      stats: [{ label: t("live.ok"), value: job.ok ?? 0, tone: "success" }, { label: t("live.review"), value: job.review ?? 0, tone: "warning" },
        { label: t("live.failed"), value: job.failed ?? 0, tone: "danger" }],
      actions: [{ label: t("nav.results"), to: `/results/${e}`, primary: true }, { label: t("nav.reports"), to: `/reports/${e}` },
        ...(job.review ? [{ label: t("cel.review", { n: job.review }), to: `/scan/${e}` }] : [])],
    });
  }, [job?.running, job?.id]);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const poll = useCallback(async () => {
    clearTimeout(timer.current);
    try {
      const s = await api.scan.jobStatus();
      setJob(s.total || s.running ? s : null);
      if (s.running) timer.current = setTimeout(poll, 700);
    } catch {
      timer.current = setTimeout(poll, 2000);
    }
  }, []);
  useEffect(() => { void poll(); return () => clearTimeout(timer.current); }, [poll]);
  const start = useCallback(async (examId: number, ids?: number[]) => {
    setJob(await api.scan.jobStart(examId, ids));
    setDismissed(null);
    timer.current = setTimeout(poll, 400);
  }, [poll]);
  // Import (copying big PDFs, counting pages) and grading run in the engine
  // in the background; the window never waits for them.
  const startImport = useCallback(async (examId: number, files: Files, group?: string) => {
    setJob(await api.scan.jobImport(examId, files, group));
    setDismissed(null);
    timer.current = setTimeout(poll, 300);
  }, [poll]);
  const toast = useToast();
  const told = useRef<number | null>(null);
  useEffect(() => {
    if (!job?.imported || told.current === job.id) return;
    told.current = job.id ?? null;
    const im = job.imported;
    toast(im.added ? "success" : "info", `${t("sc.imported", { n: im.added })}${im.duplicates ? ` · ${t("sc.dupSkipped", { n: im.duplicates })}` : ""}`);
    for (const e of im.errors) toast("error", `${e.file}: ${e.error}`);
  }, [job?.imported, job?.id]);
  const cancel = useCallback(() => { void api.scan.jobCancel().then(setJob); }, []);
  const dismiss = useCallback(() => setDismissed(job?.id ?? null), [job]);
  const shown = job && job.id !== dismissed ? job : null;
  return <C.Provider value={{ job: shown, start, startImport, cancel, dismiss }}>{children}</C.Provider>;
}

export const useJob = () => useContext(C);
