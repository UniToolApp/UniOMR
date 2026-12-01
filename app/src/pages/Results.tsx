import { FileSpreadsheet, FileText } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { ErrorPanel } from "@/components/shell/EngineError";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input, Select } from "@/components/ui/input";
import { Badge, Card, CardHeader, EmptyState, PageHeader, Segmented, Spinner } from "@/components/ui/misc";
import { useToast } from "@/components/ui/toast";
import { api, saveGenerated } from "@/lib/engine";
import { useI18n, type TKey } from "@/lib/i18n";
import { navigate } from "@/lib/router";
import type { QuestionStat, ResultRow, ResultSummary, StudentResult } from "@/lib/types";
import { useAsync } from "@/lib/useAsync";
import { cn } from "@/lib/utils";
import { ExamPicker, NoExams } from "./Scan";

export function ResultsPage({ examId }: { examId?: number }) {
  const { t } = useI18n();
  const exams = useAsync(() => api.exams.list(), []);
  if (exams.error) return <ErrorPanel error={exams.error} onRetry={exams.reload} />;
  return (
    <>
      <PageHeader title={t("rs.title")} subtitle={t("rs.subtitle")} actions={exams.data?.length ? <ExamPicker value={examId} base="results" /> : undefined} />
      {exams.data && !exams.data.length ? <NoExams /> : examId ? <ResultsView key={examId} examId={examId} /> : <Spinner />}
    </>
  );
}

function Stat({ label, value }: { label: string; value: string | number | null | undefined }) {
  return <Card className="px-4 py-3"><div className="text-[12px] text-muted">{label}</div><div className="tabular text-xl font-semibold">{value ?? "—"}</div></Card>;
}

function ResultsView({ examId }: { examId: number }) {
  const { t } = useI18n();
  const summary = useAsync(() => api.results.summary(examId), [examId]);
  const exam = useAsync(() => api.exams.get(examId), [examId]);
  const [tab, setTab] = useState<"students" | "questions">("students");
  if (summary.error) return <ErrorPanel error={summary.error} onRetry={summary.reload} />;
  const s = summary.data;
  if (!s) return <Spinner />;
  const pct = (v: number | null) => (v == null ? "—" : `${v}%`);
  return (
    <>
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
        <Stat label={t("rs.graded")} value={`${s.graded}${s.enrolled ? ` / ${s.enrolled}` : ""}`} />
        <Stat label={t("rs.mean")} value={pct(s.mean)} />
        <Stat label={t("rs.median")} value={pct(s.median)} />
        <Stat label={t("rs.stdev")} value={s.stdev} />
        <Stat label={t("rs.highest")} value={pct(s.highest)} />
        <Stat label={t("rs.lowest")} value={pct(s.lowest)} />
        <Stat label={t("rs.passRate")} value={pct(s.pass_rate)} />
        <Stat label={t("rs.absent")} value={s.enrolled ? s.absent : "—"} />
      </div>
      {s.papers.review > 0 && (
        <div className="mb-4 flex items-center gap-3 rounded-lg border border-warning/30 bg-warning-soft px-4 py-2.5 text-[13px]">
          <Badge tone="warning">{s.papers.review}</Badge>{t("sc.status.needs_review")}
          <Button size="sm" className="ms-auto" onClick={() => navigate(`/scan/${examId}`)}>{t("sc.review")}</Button>
        </div>
      )}
      {!s.graded ? <Card><EmptyState icon={<FileText />} title={t("rs.empty")} action={<Button variant="primary" onClick={() => navigate(`/scan/${examId}`)}>{t("ex.scanNow")}</Button>} /></Card> : (
        <>
          <div className="mb-4 grid gap-4 lg:grid-cols-2">
            <Distribution s={s} />
            <Card>
              <CardHeader title={t("rs.grades")} />
              <ul className="space-y-1.5 p-4">
                {s.grade_distribution.map((g) => (
                  <li key={g.grade} className="flex items-center gap-3 text-[12.5px]">
                    <span className="w-40 truncate" dir="auto">{g.grade}</span>
                    <div className="h-3 flex-1 overflow-hidden rounded bg-surface-2"><div className="h-full bg-accent/80" style={{ width: `${s.graded ? (100 * g.count) / s.graded : 0}%` }} /></div>
                    <span className="tabular w-8 text-end">{g.count}</span>
                  </li>
                ))}
              </ul>
            </Card>
          </div>
          <Segmented className="mb-3" value={tab} onChange={setTab} options={[{ value: "students", label: t("rs.tab.students") }, { value: "questions", label: t("rs.tab.questions") }]} />
          {tab === "students" ? <StudentTable examId={examId} /> : <QuestionTable examId={examId} versions={exam.data?.version_letters ?? ["A"]} />}
        </>
      )}
    </>
  );
}

function Distribution({ s }: { s: ResultSummary }) {
  const { t } = useI18n();
  const max = Math.max(1, ...s.histogram.map((h) => h.count));
  return (
    <Card>
      <CardHeader title={t("rs.distribution")} />
      <div dir="ltr" className="flex h-40 items-end gap-1.5 px-5 pb-2 pt-4">
        {s.histogram.map((h) => (
          <div key={h.from} className="flex flex-1 flex-col items-center gap-1">
            <span className="tabular text-[11px] text-muted">{h.count || ""}</span>
            <div className={cn("w-full rounded-t", h.from >= s.pass_percentage ? "bg-accent" : "bg-danger/60")} style={{ height: `${(100 * h.count) / max}px` }} />
          </div>
        ))}
      </div>
      <div dir="ltr" className="flex gap-1.5 px-5 pb-3 text-[10.5px] text-muted">{s.histogram.map((h) => <span key={h.from} className="flex-1 text-center">{h.from}</span>)}</div>
    </Card>
  );
}

function StudentTable({ examId }: { examId: number }) {
  const { t } = useI18n();
  const [search, setSearch] = useState("");
  const [dept, setDept] = useState("");
  const [q, setQ] = useState({ search: "", dept: "" });
  useEffect(() => {
    const h = setTimeout(() => setQ({ search, dept }), 250);
    return () => clearTimeout(h);
  }, [search, dept]);
  const rows = useAsync(() => api.results.list(examId, q.search, q.dept), [examId, q.search, q.dept]);
  const all = useAsync(() => api.results.list(examId), [examId]);
  const depts = useMemo(() => [...new Set((all.data ?? []).map((r) => r.department).filter(Boolean))] as string[], [all.data]);
  const [detail, setDetail] = useState<ResultRow>();
  return (
    <Card>
      <div className="flex flex-wrap gap-2 border-b border-border p-3">
        <Input className="max-w-xs" dir="auto" placeholder={t("st.search")} value={search} onChange={(e) => setSearch(e.target.value)} />
        <Select className="w-48" value={dept} onChange={(e) => setDept(e.target.value)}>
          <option value="">{t("st.allDepartments")}</option>{depts.map((d) => <option key={d}>{d}</option>)}
        </Select>
      </div>
      <div className="max-h-[60vh] overflow-auto">
        <table className="w-full text-[13px]">
          <thead className="sticky top-0 bg-surface-2 text-[12px] text-muted">
            <tr>{["rs.rank", "st.number", "st.name", "st.department", "rs.correct", "rs.wrong", "rs.blank", "sc.score", "rs.grade"].map((k) => <th key={k} className="px-3 py-2 text-start font-medium">{t(k as TKey)}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-border">
            {(rows.data ?? []).map((r) => (
              <tr key={r.paper_id} className="cursor-pointer hover:bg-surface-2/60" onClick={() => setDetail(r)}>
                <td className="tabular px-3 py-2 font-semibold">{r.rank}</td>
                <td className="tabular px-3 py-2">{r.student_number ?? r.student_number_read ?? "—"}</td>
                <td className="px-3 py-2 font-medium" dir="auto">{r.full_name ?? t("rs.unknownStudent")}</td>
                <td className="px-3 py-2" dir="auto">{r.department}</td>
                <td className="tabular px-3 py-2 text-success">{r.correct}</td>
                <td className="tabular px-3 py-2 text-danger">{r.incorrect}</td>
                <td className="tabular px-3 py-2 text-muted">{r.unanswered}</td>
                <td className="tabular px-3 py-2"><span dir="ltr">{r.score} / {r.max_score}</span> <span className="text-muted">(<span dir="ltr">{r.percentage}%</span>)</span></td>
                <td className="px-3 py-2" dir="auto">{r.grade}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {detail && <StudentDialog row={detail} onClose={() => setDetail(undefined)} />}
    </Card>
  );
}

function StudentDialog({ row, onClose }: { row: ResultRow; onClose: () => void }) {
  const { t, lang } = useI18n();
  const toast = useToast();
  const { data } = useAsync<StudentResult>(() => api.results.student(row.paper_id), [row.paper_id]);
  return (
    <Dialog open onClose={onClose} title={<span dir="auto">{row.full_name ?? t("rs.unknownStudent")}</span>} className="w-[min(94vw,760px)]"
      footer={<>
        <Button onClick={() => navigate(`/scan/${row.exam_id}/review/${row.paper_id}`)}>{t("sc.review")}</Button>
        <Button variant="primary" onClick={async () => {
          try { await saveGenerated((o) => api.reports.pdf({ exam_id: row.exam_id, kind: "students", lang, paper_ids: [row.paper_id], ...o }), `${row.full_name ?? row.paper_id}.pdf`, "pdf", "application/pdf"); }
          catch (e) { toast("error", (e as Error).message); }
        }}><FileText />PDF</Button>
      </>}>
      <div className="mb-3 flex flex-wrap gap-4 text-[13px]">
        <span>{t("sc.score")}: <b className="tabular">{row.score} / {row.max_score}</b> ({row.percentage}%)</span>
        <span dir="auto">{row.grade}</span><span>{t("rs.rank")} {row.rank}</span>
      </div>
      {!data ? <Spinner /> : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(120px,1fr))] gap-1.5 text-[12.5px]">
          {data.answers.map((a) => (
            <div key={a.question} className={cn("flex items-center gap-2 rounded border px-2 py-1",
              a.outcome === "correct" ? "border-success/30 bg-success-soft" : a.outcome === "blank" ? "border-border" : a.outcome ? "border-danger/30 bg-danger-soft" : "border-border")}>
              <span className="tabular w-6 font-semibold text-muted">{a.question}</span>
              <span className="font-semibold">{a.answer || "–"}</span>
              <span className="ms-auto text-muted">{a.key}</span>
            </div>
          ))}
        </div>
      )}
    </Dialog>
  );
}

function QuestionTable({ examId, versions }: { examId: number; versions: string[] }) {
  const { t } = useI18n();
  const [version, setVersion] = useState(versions[0] ?? "A");
  const { data } = useAsync<QuestionStat[]>(() => api.results.questions(examId, version), [examId, version]);
  if (!data) return <Spinner />;
  const keyed = data.filter((q) => q.p != null);
  const hardest = [...keyed].sort((a, b) => a.p! - b.p!).slice(0, 5);
  const wrong = [...keyed].sort((a, b) => (b.incorrect_pct ?? 0) - (a.incorrect_pct ?? 0)).slice(0, 5);
  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_300px]">
      {versions.length > 1 && (
        <div className="flex items-center gap-2 xl:col-span-2">
          <span className="text-[13px] text-muted">{t("ex.version")}</span>
          <Segmented value={version} onChange={setVersion} options={versions.map((v) => ({ value: v, label: v }))} />
        </div>
      )}
      <Card className="overflow-hidden">
        <div className="max-h-[65vh] overflow-auto">
          <table className="w-full text-[12.5px]">
            <thead className="sticky top-0 bg-surface-2 text-[12px] text-muted">
              <tr>{["rs.q", "rs.key", "rs.p", "rs.disc", "rs.options", "rs.blank"].map((k) => <th key={k} className="px-3 py-2 text-start font-medium">{t(k as TKey)}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-border">
              {data.map((q) => (
                <tr key={q.question}>
                  <td className="tabular px-3 py-1.5 font-semibold">{q.question}</td>
                  <td className="px-3 py-1.5 font-semibold text-accent-strong">{q.policy && q.policy !== "normal" ? <Badge tone="accent">{t(`ex.policy.${q.policy}` as TKey)}</Badge> : q.key || "—"}</td>
                  <td className="px-3 py-1.5">{q.p == null ? "—" : <><span className="tabular">{Math.round(q.p * 100)}%</span> {q.difficulty && <Badge tone={q.difficulty === "very_hard" ? "danger" : q.difficulty === "hard" ? "warning" : q.difficulty === "easy" ? "success" : "neutral"}>{t(`diff.${q.difficulty}` as TKey)}</Badge>}</>}</td>
                  <td className={cn("tabular px-3 py-1.5", q.discrimination != null && q.discrimination < 0.2 && "text-warning")}><span dir="ltr">{q.discrimination ?? "—"}</span></td>
                  <td className="px-3 py-1.5">
                    <div dir="ltr" className="flex h-5 w-56 overflow-hidden rounded bg-surface-2">
                      {q.options.map((o) => o.pct > 0 && (
                        <div key={o.letter} title={`${o.letter}: ${o.pct}%`} className={cn("flex items-center justify-center text-[10px] font-semibold", o.is_key ? "bg-accent text-accent-fg" : "bg-border-strong/70 text-fg")} style={{ width: `${o.pct}%` }}>
                          {o.pct >= 9 ? o.letter : ""}
                        </div>
                      ))}
                    </div>
                  </td>
                  <td className="tabular px-3 py-1.5 text-muted">{q.blank_pct}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <div className="space-y-4">
        {([["rs.hardest", hardest, (q: QuestionStat) => `${Math.round(q.p! * 100)}%`], ["rs.mostWrong", wrong, (q: QuestionStat) => `${q.incorrect_pct}%${q.most_common_wrong ? ` → ${q.most_common_wrong.letter}` : ""}`]] as const).map(([title, list, fmt]) => (
          <Card key={title}>
            <CardHeader title={t(title)} />
            <ul className="divide-y divide-border">{list.map((q) => <li key={q.question} className="flex justify-between px-4 py-1.5 text-[13px]"><span>{t("rs.q")} {q.question} <span className="text-muted">({q.key})</span></span><span className="tabular">{fmt(q)}</span></li>)}</ul>
          </Card>
        ))}
      </div>
    </div>
  );
}

export function ReportsPage({ examId }: { examId?: number }) {
  const { t, lang } = useI18n();
  const toast = useToast();
  const exams = useAsync(() => api.exams.list(), []);
  const [rlang, setRlang] = useState<"ar" | "en">(lang);
  const [busy, setBusy] = useState<string>();
  const exam = exams.data?.find((e) => e.id === examId);
  if (exams.error) return <ErrorPanel error={exams.error} onRetry={exams.reload} />;
  const items: { kind: string; title: TKey; hint: TKey; ext: "xlsx" | "pdf"; icon: typeof FileText }[] = [
    { kind: "excel", title: "rp.excel", hint: "rp.excelHint", ext: "xlsx", icon: FileSpreadsheet },
    { kind: "results", title: "rp.results", hint: "rp.resultsHint", ext: "pdf", icon: FileText },
    { kind: "students", title: "rp.students", hint: "rp.studentsHint", ext: "pdf", icon: FileText },
    { kind: "questions", title: "rp.questions", hint: "rp.questionsHint", ext: "pdf", icon: FileText },
    { kind: "statistics", title: "rp.statistics", hint: "rp.statisticsHint", ext: "pdf", icon: FileText },
  ];
  const run = async (kind: string, ext: string) => {
    if (!exam) return;
    setBusy(kind);
    try {
      const name = `${exam.name}-${kind}.${ext}`;
      const r = await saveGenerated(
        (o) => (kind === "excel" ? api.reports.excel({ exam_id: exam.id, lang: rlang, ...o }) : api.reports.pdf({ exam_id: exam.id, kind, lang: rlang, ...o })),
        name, ext, ext === "pdf" ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      );
      if (r) toast("success", t("rp.done", { file: r.file_name }));
    } catch (e) {
      toast("error", (e as Error).message);
    } finally {
      setBusy(undefined);
    }
  };
  return (
    <>
      <PageHeader title={t("rp.title")} subtitle={t("rp.subtitle")} actions={exams.data?.length ? <ExamPicker value={examId} base="reports" /> : undefined} />
      {exams.data && !exams.data.length ? <NoExams /> : !exam ? <Spinner /> : (
        <>
          <div className="mb-4 flex items-center gap-3 text-[13px]"><span>{t("rp.lang")}</span>
            <Segmented value={rlang} onChange={setRlang} options={[{ value: "ar", label: "العربية" }, { value: "en", label: "English" }]} /></div>
          {!exam.graded && <p className="mb-4 text-[13px] text-warning">{t("rp.noResults")}</p>}
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {items.map((it) => (
              <Card key={it.kind} className="flex flex-col gap-3 p-4">
                <div className="flex items-start gap-3">
                  <it.icon className="mt-0.5 size-5 text-accent" />
                  <div><div className="font-semibold">{t(it.title)}</div><div className="text-[12.5px] text-muted">{t(it.hint)}</div></div>
                </div>
                <Button className="self-start" variant="primary" disabled={!exam.graded || !!busy} onClick={() => run(it.kind, it.ext)}>{busy === it.kind ? <Spinner /> : null}{t("rp.generate")}</Button>
              </Card>
            ))}
          </div>
        </>
      )}
    </>
  );
}
