import { Calculator, RotateCcw } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useCelebrate } from "@/components/ui/celebrate";
import { Dialog } from "@/components/ui/dialog";
import { Card, Spinner } from "@/components/ui/misc";
import { useToast } from "@/components/ui/toast";
import { api } from "@/lib/engine";
import { useI18n } from "@/lib/i18n";
import type { Exam, PaperRow } from "@/lib/types";
import { cn, formatDate } from "@/lib/utils";

/** Step 3: grading is its own step. Sheets are read first and can be checked
 *  and corrected at leisure; this button then computes every score at once. */
export function GradeBar({ exam, rows, busy, onGraded }: { exam: Exam; rows: PaperRow[]; busy: boolean; onGraded: () => void }) {
  const { t, lang } = useI18n();
  const toast = useToast();
  const celebrate = useCelebrate();
  const [asking, setAsking] = useState(false);
  const [working, setWorking] = useState(false);
  const n = (s: PaperRow["status"][]) => rows.filter((r) => s.includes(r.status)).length;
  const read = n(["processed", "approved", "needs_review"]);
  const ready = n(["processed", "approved"]);
  const review = n(["needs_review"]);
  const pending = n(["pending"]);
  const graded = !!exam.graded_at;

  const grade = async (includeReview: boolean) => {
    setAsking(false);
    setWorking(true);
    try {
      const g = await api.exams.grade(exam.id, includeReview);
      onGraded();
      celebrate({
        title: t("cel.graded"),
        subtitle: t("cel.gradedSub", { n: g.graded, exam: exam.name }),
        stats: [
          { label: t("cel.mean"), value: g.mean == null ? "—" : `${g.mean}%`, tone: "success" },
          { label: t("cel.pass"), value: g.pass_rate == null ? "—" : `${g.pass_rate}%`, tone: "success" },
          { label: t("cel.left"), value: g.papers - g.graded, tone: g.papers - g.graded ? "warning" : undefined },
        ],
        actions: [{ label: t("nav.results"), to: `/results/${exam.id}`, primary: true }, { label: t("nav.reports"), to: `/reports/${exam.id}` }],
      });
    } catch (e) {
      toast("error", (e as Error).message);
    } finally {
      setWorking(false);
    }
  };
  const press = () => {
    if (!read) return toast("info", t("gb.nothing"));
    if (review) setAsking(true);
    else void grade(true);
  };

  return (
    <Card className={cn("u-scale-in mb-4 flex flex-col gap-4 overflow-hidden p-5 md:flex-row md:items-center", graded ? "border-success/40" : "border-accent/40")}>
      <span className={cn("flex size-12 shrink-0 items-center justify-center rounded-2xl", graded ? "bg-success-soft text-success" : "bg-accent-soft text-accent-strong")}>
        <Calculator className="size-6" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-[16px] font-semibold">{t("gb.title")}</div>
        <p className="text-[12.5px] text-muted">{t("gb.hint")}</p>
        <div className="mt-2 flex flex-wrap gap-2 text-[12.5px]">
          <Pill n={read} label={t("gb.read")} />
          <Pill n={ready} label={t("gb.ready")} tone="success" />
          {review > 0 && <Pill n={review} label={t("gb.review")} tone="warning" />}
          {pending > 0 && <Pill n={pending} label={t("gb.pending")} />}
          <span className="self-center text-muted">· {graded ? t("gb.gradedAt", { t: formatDate(exam.graded_at!, lang) }) : t("gb.notYet")}</span>
        </div>
      </div>
      <Button size="lg" variant="primary" className={cn("h-12 min-w-44 px-6 text-[15px]", !graded && read > 0 && !busy && "u-pulse")} disabled={busy || working || pending === rows.length} onClick={press}>
        {working ? <Spinner /> : graded ? <RotateCcw /> : <Calculator />}{graded ? t("gb.regrade") : t("gb.grade")}
      </Button>
      <Dialog open={asking} onClose={() => setAsking(false)} title={t("gb.askTitle")} className="w-[min(92vw,520px)]"
        footer={<>
          <Button variant="ghost" onClick={() => setAsking(false)}>{t("gb.back")}</Button>
          <Button onClick={() => grade(false)}>{t("gb.readyOnly")}</Button>
          <Button variant="primary" onClick={() => grade(true)}>{t("gb.all")}</Button>
        </>}>
        <p className="text-[13.5px] leading-relaxed">{t("gb.ask", { n: review })}</p>
      </Dialog>
    </Card>
  );
}

function Pill({ n, label, tone }: { n: number; label: string; tone?: "success" | "warning" }) {
  return (
    <span className={cn("rounded-full border px-2.5 py-0.5", tone === "success" ? "border-success/30 bg-success-soft text-success" : tone === "warning" ? "border-warning/30 bg-warning-soft text-warning" : "border-border bg-surface-2")}>
      <b className="tabular">{n}</b> {label}
    </span>
  );
}
