/** Drop scanned sheets anywhere in the app: a full-window overlay asks which
 *  exam they belong to, then opens that exam's scan page and imports them. */
import { ClipboardList, FileUp } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "@/lib/engine";
import { useI18n } from "@/lib/i18n";
import { useJob } from "@/lib/job";
import { navigate, useRoute } from "@/lib/router";
import { useDropZone, useWindowFileDrag, type DroppedFile } from "@/lib/drop";
import type { Exam } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useToast } from "@/components/ui/toast";

const SHEETS = ["pdf", "png", "jpg", "jpeg", "tif", "tiff", "bmp"];

export function GlobalDrop() {
  const dragging = useWindowFileDrag();
  const route = useRoute();
  const { t } = useI18n();
  const [exams, setExams] = useState<Exam[] | null>(null);
  // Pages that take dropped files themselves keep doing so.
  const own = (route[0] === "scan" && route[1]) || route[0] === "designer";
  useEffect(() => { if (dragging && !own) api.exams.list().then((l) => setExams(l.filter((e) => e.status !== "closed").slice(0, 6))).catch(() => setExams([])); }, [dragging, own]);
  if (!dragging || own) return null;
  return (
    <div className="u-fade fixed inset-0 z-[280] flex items-center justify-center bg-[rgb(10_14_20/0.5)] p-8 backdrop-blur-[3px]">
      <div className="u-scale-in w-[min(860px,100%)] rounded-2xl border-2 border-dashed border-accent bg-surface/95 p-6 shadow-2xl">
        <div className="mb-5 flex items-center gap-3">
          <span className="flex size-11 items-center justify-center rounded-2xl bg-accent-soft text-accent-strong"><FileUp className="size-5.5" /></span>
          <div>
            <div className="text-[17px] font-semibold">{t("gd.title")}</div>
            <div className="text-[13px] text-muted">{t("gd.sub")}</div>
          </div>
        </div>
        {exams && !exams.length ? <p className="py-8 text-center text-[13px] text-muted">{t("gd.none")}</p> : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {(exams ?? []).map((e) => <ExamTarget key={e.id} exam={e} />)}
          </div>
        )}
      </div>
    </div>
  );
}

function ExamTarget({ exam }: { exam: Exam }) {
  const { t } = useI18n();
  const job = useJob();
  const toast = useToast();
  const drop = useDropZone<HTMLDivElement>(SHEETS, (files: DroppedFile[]) => {
    navigate(`/scan/${exam.id}`);
    job.startImport(exam.id, files).catch((e) => toast("error", (e as Error).message));
  });
  return (
    <div ref={drop.ref} className={cn("flex min-h-28 flex-col gap-2 rounded-xl border-2 p-4 transition-all duration-150",
      drop.over ? "scale-[1.03] border-accent bg-accent-soft shadow-lg" : "border-border bg-surface-2/60")}>
      <div className="flex items-center gap-2">
        <ClipboardList className={cn("size-4 shrink-0", drop.over ? "text-accent-strong" : "text-muted")} />
        <span className="truncate text-[14px] font-semibold" dir="auto">{exam.name}</span>
      </div>
      <div className="text-[12px] text-muted">{exam.question_count} {t("ex.questions")}{exam.exam_date ? ` · ${exam.exam_date}` : ""} · {t("grid.papersN", { n: exam.papers })}</div>
      <div className={cn("mt-auto text-[12px] font-semibold", drop.over ? "text-accent-strong" : "text-muted/70")}>{drop.over ? t("gd.release") : t("gd.dropHere")}</div>
    </div>
  );
}
