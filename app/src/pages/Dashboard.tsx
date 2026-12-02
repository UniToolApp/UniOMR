import { FileImage, ArrowUpRight, Sparkles, Loader2, Building2, ClipboardList, FileStack, LayoutTemplate, PenTool, Percent, Printer, ScanLine, Users } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useJob } from "@/lib/job";
import { useToast } from "@/components/ui/toast";
import { ErrorPanel } from "@/components/shell/EngineError";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, EmptyState, PageHeader } from "@/components/ui/misc";
import { api } from "@/lib/engine";
import { useI18n } from "@/lib/i18n";
import { navigate } from "@/lib/router";
import { useAsync } from "@/lib/useAsync";
import { CountUp, PageSkeleton } from "@/components/ui/motion";
import { formatDate } from "@/lib/utils";

function Stat({ icon, label, value, note }: { icon: ReactNode; label: string; value: ReactNode; note?: string }) {
  return (
    <Card className="u-lift flex flex-col gap-3 p-4">
      <div className="flex items-center justify-between text-muted">
        <span className="text-[13px]">{label}</span>
        <span className="[&_svg]:size-4">{icon}</span>
      </div>
      <CountUp value={value} className="text-[26px] font-semibold leading-none tracking-tight text-fg" />
      {note && <div className="text-[11.5px] text-muted">{note}</div>}
    </Card>
  );
}

/** One click: an example exam with a student list, the answer key and 24
 *  filled-in sheets, imported like real scans. */
function useDemo() {
  const { t } = useI18n();
  const job = useJob();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const d = await api.demo();
      navigate(`/scan/${d.exam_id}`);
      await job.startImport(d.exam_id, d.files.map((path) => ({ path })));
      toast("success", t("demo.started"));
    } catch (e) {
      toast("error", (e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return { busy, run };
}

function DemoCard() {
  const { t } = useI18n();
  const { busy, run } = useDemo();
  return (
    <Card className="u-lift relative mb-6 flex flex-wrap items-center gap-4 overflow-hidden p-5">
      <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-accent-soft text-accent-strong"><Sparkles className="size-5" /></span>
      <div className="min-w-0 flex-1">
        <div className="text-[15px] font-semibold">{t("demo.title")}</div>
        <div className="text-[13px] text-muted">{t("demo.body")}</div>
      </div>
      <Button variant="primary" className="h-11" disabled={busy} onClick={() => void run()}>
        {busy ? <Loader2 className="animate-spin" /> : <Sparkles />}{busy ? t("demo.making") : t("demo.button")}
      </Button>
    </Card>
  );
}

export function DashboardPage() {
  const { t, lang } = useI18n();
  const { data, error, loading, reload } = useAsync(() => api.dashboard(), []);
  const demo = useDemo();
  if (error) return <ErrorPanel error={error} onRetry={reload} />;
  if (loading || !data) return <PageSkeleton stats={6} rows={5} />;

  return (
    <>
      <PageHeader title={t("dash.title")} subtitle={t("dash.subtitle")} />
      {data.exams === 0 && <DemoCard />}
      {!data.profile_complete && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warning/25 bg-warning-soft px-4 py-3 text-[13.5px] text-fg">
          <span className="flex items-center gap-2"><Building2 className="size-4 text-warning" />{t("dash.profileMissing")}</span>
          <Button size="sm" onClick={() => navigate("/profile")}>{t("dash.completeProfile")}</Button>
        </div>
      )}
      <div className="u-stagger grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
        <Stat icon={<LayoutTemplate />} label={t("dash.templates")} value={data.templates} />
        <Stat icon={<Printer />} label={t("dash.printed")} value={data.sheets_printed} />
        <Stat icon={<ClipboardList />} label={t("dash.exams")} value={data.exams} />
        <Stat icon={<Users />} label={t("dash.students")} value={data.students} />
        <Stat icon={<ScanLine />} label={t("dash.scanned")} value={data.scanned_papers} />
        <Stat
          icon={<Percent />}
          label={t("dash.average")}
          value={data.average_percentage == null ? "—" : `${data.average_percentage}%`}
          note={data.average_percentage == null ? t("dash.averageNone") : undefined}
        />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[1.1fr_1fr]">
        <Card>
          <CardHeader title={t("dash.recentTemplates")} actions={<Button size="sm" variant="ghost" onClick={() => navigate("/templates")}>{t("nav.templates")}<ArrowUpRight className="rtl:-scale-x-100" /></Button>} />
          {data.recent_templates.length === 0 ? (
            <EmptyState icon={<FileStack />} title={t("dash.noTemplates")} action={<Button variant="primary" onClick={() => navigate("/templates?new")}>{t("dash.newTemplate")}</Button>} />
          ) : (
            <ul className="u-stagger divide-y divide-border">
              {data.recent_templates.map((tp) => (
                <li key={tp.id}>
                  <a href={`#/designer/${tp.id}`} className="flex items-center justify-between gap-3 px-5 py-3 text-[13.5px] hover:bg-surface-2">
                    <span className="truncate font-medium">{tp.name}</span>
                    <span className="shrink-0 text-xs text-muted">{formatDate(tp.updated_at, lang)}</span>
                  </a>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card>
          <CardHeader title={t("dash.quick")} />
          <div className="grid gap-2 p-4 sm:grid-cols-2">
            <Button variant="primary" className="h-11 justify-start" onClick={() => navigate("/templates?new")}><PenTool />{t("dash.newTemplate")}</Button>
            <Button className="h-11 justify-start" onClick={() => navigate("/templates?import")}><FileImage />{t("imp.button")}</Button>
            <Button className="h-11 justify-start" onClick={() => navigate("/profile")}><Building2 />{t("dash.editProfile")}</Button>
            <Button className="h-11 justify-start" onClick={() => navigate("/exams")}><ClipboardList />{t("dash.newExam")}</Button>
            <Button className="h-11 justify-start" onClick={() => navigate("/scan")}><ScanLine />{t("dash.scanPapers")}</Button>
            <Button className="h-11 justify-start" disabled={demo.busy} onClick={() => void demo.run()}>{demo.busy ? <Loader2 className="animate-spin" /> : <Sparkles />}{t("demo.button")}</Button>
          </div>
          <div className="border-t border-border px-5 py-3">
            <div className="mb-1.5 text-[13px] font-medium">{t("dash.recentExams")}</div>
            {data.recent_exams.length ? (
              <ul className="divide-y divide-border">
                {data.recent_exams.map((e) => (
                  <li key={e.id}><a href={`#/exams/${e.id}`} className="flex justify-between gap-3 py-1.5 text-[13px] hover:text-accent-strong"><span dir="auto">{e.name}</span><span className="text-xs text-muted">{e.exam_date ?? formatDate(e.created_at, lang)}</span></a></li>
                ))}
              </ul>
            ) : <p className="text-[12.5px] text-muted">{t("dash.noExams")}</p>}
          </div>
        </Card>
      </div>
    </>
  );
}
