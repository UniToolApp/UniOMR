import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { api } from "./engine";
import { useI18n } from "./i18n";
import { useToast } from "@/components/ui/toast";
import { notifyDone, primeNotifications } from "./notify";

export interface JobStatus {
  running: boolean; id?: number; exam_id?: number; exam_name?: string; total: number;
  phase?: "import" | "grade"; files?: number; files_done?: number; bytes_done?: number; bytes_total?: number;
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
  const { t } = useI18n();
  // When a run we watched finishes: a short celebration with quick links.
  const watching = useRef<number | null>(null);
  useEffect(() => {
    if (!job) return;
    if (job.running) { watching.current = job.id ?? null; return; }
    if (watching.current !== job.id || !job.done) return;
    watching.current = null;
    // Reading done: no celebration yet (that comes with the Grade button),
    // just a note on what to do next.
    toast("info", t("job.readDone", { n: job.done }), { duration: 7000 });
    notifyDone(t("job.notifyTitle", { name: job.exam_name ?? "" }), t("job.readDone", { n: job.done }));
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
    primeNotifications();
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
