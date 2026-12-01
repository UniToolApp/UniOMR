import { ArrowUpRight, FileSpreadsheet, GitCompareArrows } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { Badge, Card, CardHeader, EmptyState, Field, Spinner } from "@/components/ui/misc";
import { useToast } from "@/components/ui/toast";
import { api, EngineError, fileToBase64, isTauri, pickOpenPaths } from "@/lib/engine";
import { useI18n } from "@/lib/i18n";
import { navigate } from "@/lib/router";
import type { RemarkComparison } from "@/lib/types";
import { cn } from "@/lib/utils";

type FileRef = { path: string } | { name: string; data_base64: string };

/** Upload Remark Office OMR's results and compare them with UniOMR's. */
export function RemarkCompare({ examId }: { examId: number }) {
  const { t } = useI18n();
  const toast = useToast();
  const ref = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<FileRef>();
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<RemarkComparison>();
  const [header, setHeader] = useState<string[]>();
  const [cols, setCols] = useState<{ id?: number; score?: number }>({});

  const run = async (f: FileRef, c = cols) => {
    setBusy(true);
    setFile(f);
    try {
      const r = await api.compare.remark(examId, f, c.id, c.score);
      setRes(r);
      setHeader(r.detected.header);
      setCols({ id: r.detected.id_col ?? undefined, score: r.detected.score_col ?? -1 });
    } catch (e) {
      if (e instanceof EngineError && e.code === "no_id") {
        const d = (e.data as { detected: RemarkComparison["detected"] }).detected;
        setHeader(d.header);
        setRes(undefined);
        toast("error", e.message);
      } else toast("error", (e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const pick = async () => {
    if (isTauri()) {
      const p = await pickOpenPaths(["xlsx", "csv"], "Remark");
      if (p?.[0]) await run({ path: p[0] }, {});
    } else ref.current?.click();
  };
  const pct = (v: number | null) => (v == null ? "—" : `${v}%`);

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader title={t("rmk.title")} description={t("rmk.hint")}
          actions={<Button variant="primary" onClick={pick} disabled={busy}>{busy ? <Spinner /> : <FileSpreadsheet />}{res ? t("rmk.another") : t("rmk.upload")}</Button>} />
        <input ref={ref} type="file" accept=".xlsx,.csv,.txt" className="hidden" onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) await run({ name: f.name, data_base64: await fileToBase64(f) }, {});
        }} />
        {header && file && (
          <div className="flex flex-wrap items-end gap-3 border-b border-border bg-surface-2/40 px-5 py-3 text-[13px]">
            <Field label={t("rmk.idCol")} className="w-56">
              <Select value={cols.id ?? ""} onChange={(e) => { const c = { ...cols, id: Number(e.target.value) }; setCols(c); void run(file, c); }}>
                <option value="" disabled>—</option>
                {header.map((h, i) => <option key={i} value={i}>{h || `#${i + 1}`}</option>)}
              </Select>
            </Field>
            <Field label={t("rmk.scoreCol")} className="w-56">
              <Select value={cols.score ?? -1} onChange={(e) => { const c = { ...cols, score: Number(e.target.value) }; setCols(c); void run(file, c); }}>
                <option value={-1}>{t("rmk.none")}</option>
                {header.map((h, i) => <option key={i} value={i}>{h || `#${i + 1}`}</option>)}
              </Select>
            </Field>
            {res && <span className="pb-2 text-[12px] text-muted">{t("rmk.detectedQ", { n: Object.keys(res.detected.questions).length })}</span>}
          </div>
        )}
        {!res ? (
          <EmptyState icon={<GitCompareArrows />} title={t("rmk.emptyTitle")} body={t("rmk.emptyBody")} />
        ) : (
          <div className="grid grid-cols-2 gap-px bg-border md:grid-cols-4">
            {([
              ["rmk.agreement", pct(res.answer_agreement), `${res.answers_agree} / ${res.answers_compared}`],
              ["rmk.identical", `${res.students_identical} / ${res.matched}`, t("rmk.identicalHint")],
              ["rmk.scoreAgreement", pct(res.score_agreement), res.mean_abs_score_diff != null ? t("rmk.meanDiff", { n: res.mean_abs_score_diff }) : "—"],
              ["rmk.matched", `${res.matched}`, t("rmk.matchedHint", { r: res.students_remark, u: res.students_uniomr })],
            ] as const).map(([k, v, sub]) => (
              <div key={k} className="bg-surface px-5 py-4">
                <div className="text-[12px] text-muted">{t(k)}</div>
                <div className="tabular font-display text-[24px] font-bold">{v}</div>
                <div className="tabular text-[11.5px] text-muted">{sub}</div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {res && res.students.some((s) => s.differences.length || (s.score_diff ?? 0) !== 0) && (
        <Card className="overflow-hidden">
          <CardHeader title={t("rmk.diffTitle")} description={t("rmk.diffHint")} />
          <ul className="divide-y divide-border">
            {res.students.filter((s) => s.differences.length || (s.score_diff ?? 0) !== 0).map((s) => (
              <li key={s.student_number} className="flex flex-wrap items-start gap-3 px-5 py-3 text-[13px]">
                <div className="w-56 min-w-0">
                  <div className="truncate font-medium" dir="auto">{s.name ?? "—"}</div>
                  <div className="tabular text-[11.5px] text-muted">{s.student_number}</div>
                </div>
                <div className="tabular w-40 text-[12px]">
                  UniOMR <b>{s.uniomr_score}</b> · Remark <b>{s.remark_score ?? "—"}</b>
                  {!!s.score_diff && <div className={cn("font-semibold", s.score_diff > 0 ? "text-success" : "text-danger")}>{s.score_diff > 0 ? "+" : ""}{s.score_diff}</div>}
                </div>
                <div className="flex min-w-0 flex-1 flex-wrap gap-1.5">
                  {s.differences.map((d) => (
                    <span key={d.question} className="tabular inline-flex items-center gap-1 rounded-md border border-border bg-surface-2 px-2 py-0.5 text-[12px]" dir="ltr">
                      <b>{t("rs.q")}{d.question}</b>
                      <span className="text-accent-strong">{d.uniomr || "–"}</span>/<span className="text-warning">{d.remark === "*" ? "✱" : d.remark || "–"}</span>
                      {d.reviewed && <Badge tone="accent" className="ms-1">{t("rmk.reviewed")}</Badge>}
                    </span>
                  ))}
                </div>
                <Button size="sm" variant="ghost" onClick={() => navigate(`/scan/${examId}/review/${s.paper_id}`)}>{t("rmk.open")}<ArrowUpRight /></Button>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
