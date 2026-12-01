import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { api } from "./engine";

export interface JobStatus {
  running: boolean; id?: number; exam_id?: number; exam_name?: string; total: number; done?: number; ok?: number; review?: number; failed?: number;
  started?: number; finished?: number | null; elapsed?: number; error?: string | null;
  recent?: { id: number; status: string; percentage: number | null; full_name: string | null; student_number: string | null; student_number_read: string | null }[];
}
type Ctx = { job: JobStatus | null; start: (examId: number, ids?: number[]) => Promise<void>; cancel: () => void; dismiss: () => void };
const C = createContext<Ctx>({ job: null, start: async () => {}, cancel: () => {}, dismiss: () => {} });

/** The background grading run, visible from every page. */
export function JobProvider({ children }: { children: ReactNode }) {
  const [job, setJob] = useState<JobStatus | null>(null);
  const [dismissed, setDismissed] = useState<number | null>(null);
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
  const cancel = useCallback(() => { void api.scan.jobCancel().then(setJob); }, []);
  const dismiss = useCallback(() => setDismissed(job?.id ?? null), [job]);
  const shown = job && job.id !== dismissed ? job : null;
  return <C.Provider value={{ job: shown, start, cancel, dismiss }}>{children}</C.Provider>;
}

export const useJob = () => useContext(C);
