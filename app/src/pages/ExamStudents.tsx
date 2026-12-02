import { FileSpreadsheet, ListChecks, Trash2, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Badge, Card, Spinner } from "@/components/ui/misc";
import { ProgressLine, useWorkProgress } from "@/components/ui/motion";
import { useToast } from "@/components/ui/toast";
import { api, fileToBase64 } from "@/lib/engine";
import { useI18n } from "@/lib/i18n";
import type { Student } from "@/lib/types";
import { DropHint, useDropZone, type DroppedFile } from "@/lib/drop";

/** This exam's student list (numbers and names), uploaded from Excel/CSV.
 *  It belongs to the exam only: used to put names to the student numbers read
 *  from the sheets, and removed with one click when no longer needed. */
export function ExamStudentsCard({ examId, enrolled, onChanged }: { examId: number; enrolled: number; onChanged: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const confirm = useConfirm();
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const work = useWorkProgress(busy);
  const [open, setOpen] = useState(false);
  const upload = async (f: File | DroppedFile) => {
    setBusy(true);
    try {
      const src = f instanceof File ? { filename: f.name, data_base64: await fileToBase64(f) }
        : "path" in f ? { path: f.path } : { filename: f.name, data_base64: f.data_base64 };
      const r = await api.students.import({ ...src, mode: "commit", update_existing: true, enrol_exam_id: examId });
      const m = await api.scan.rematch(examId);
      toast("success", t("es.uploaded", { n: r.new + r.updated + r.skipped, m: m.matched }) + (r.invalid ? ` · ${t("es.invalid", { n: r.invalid })}` : ""));
      onChanged();
    } catch (e) {
      toast("error", (e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const drop = useDropZone<HTMLDivElement>(["xlsx", "xls", "csv"], (f) => { if (!busy && f[0]) void upload(f[0]); });
  const clear = async () => {
    if (!(await confirm({ message: t("es.clearConfirm"), danger: true, ok: t("es.clear") }))) return;
    try {
      await api.exams.clearStudents(examId);
      await api.scan.rematch(examId);
      toast("success", t("es.cleared"));
      onChanged();
    } catch (e) {
      toast("error", (e as Error).message);
    }
  };
  return (
    <Card ref={drop.ref} className="relative flex flex-col gap-3 p-5">
      <DropHint over={drop.over} label={t("drop.list")} />
      <div className="flex items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-accent-soft text-accent-strong"><FileSpreadsheet className="size-5" /></span>
        <div className="min-w-0 flex-1">
          <div className="text-[15px] font-semibold">{t("es.title")}</div>
          <p className="text-[12.5px] text-muted">{t("es.hint")}</p>
        </div>
        {enrolled > 0 && <Badge tone="accent">{t("es.count", { n: enrolled })}</Badge>}
      </div>
      <input ref={ref} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(e) => {
        const f = e.target.files?.[0];
        e.target.value = "";
        if (f) void upload(f);
      }} />
      <div className="flex flex-wrap gap-2">
        <Button variant={enrolled ? "secondary" : "primary"} size="lg" disabled={busy} onClick={() => ref.current?.click()}>
          {busy ? <Spinner /> : <Upload />}{enrolled ? t("es.replace") : t("es.upload")}
        </Button>
        {enrolled > 0 && <Button variant="ghost" onClick={() => setOpen(true)}><ListChecks />{t("es.view")}</Button>}
        {enrolled > 0 && <Button variant="ghost" className="text-danger" onClick={clear}><Trash2 />{t("es.clear")}</Button>}
      </div>
      <ProgressLine value={work} label={t("prog.loadingList")} />
      <p className="text-[11.5px] text-muted">{t("es.format")}</p>
      <StudentsDialog examId={examId} open={open} onClose={() => setOpen(false)} />
    </Card>
  );
}

function StudentsDialog({ examId, open, onClose }: { examId: number; open: boolean; onClose: () => void }) {
  const { t } = useI18n();
  const [q, setQ] = useState("");
  const [list, setList] = useState<Student[] | null>(null);
  useEffect(() => {
    if (!open) return;
    const h = setTimeout(() => api.students.list({ exam_id: examId, search: q.trim() }).then(setList).catch(() => setList([])), 150);
    return () => clearTimeout(h);
  }, [open, q, examId]);
  return (
    <Dialog open={open} onClose={onClose} title={t("es.title")} className="w-[min(94vw,640px)]">
      <Input autoFocus dir="auto" placeholder={t("pick.placeholder")} value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="mt-3 max-h-[55vh] overflow-auto rounded-lg border border-border">
        {!list ? <div className="p-6"><Spinner /></div> : (
          <table className="w-full text-[13px]">
            <tbody className="divide-y divide-border">
              {list.slice(0, 300).map((s) => (
                <tr key={s.id}><td className="tabular w-28 px-3 py-1.5 text-muted" dir="ltr">{s.student_number}</td><td className="px-3 py-1.5" dir="auto">{s.full_name}</td></tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {list && list.length > 300 && <p className="mt-2 text-[12px] text-muted">{t("es.more", { n: list.length - 300 })}</p>}
    </Dialog>
  );
}
