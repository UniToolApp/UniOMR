import { Gauge, RotateCcw, Save } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { NumberInput, Select } from "@/components/ui/input";
import { Card, CardHeader, Segmented, Spinner } from "@/components/ui/misc";
import { useToast } from "@/components/ui/toast";
import { api } from "@/lib/engine";
import { useI18n, type TKey } from "@/lib/i18n";
import type { Calibration, OmrParams } from "@/lib/types";
import { useAsync } from "@/lib/useAsync";

const KEYS: { k: Exclude<keyof OmrParams, "unclear_policy">; step: number; min: number; max: number }[] = [
  { k: "filled_threshold", step: 0.01, min: 0.05, max: 0.95 },
  { k: "empty_threshold", step: 0.01, min: 0.01, max: 0.9 },
  { k: "pixel_dark_level", step: 1, min: 40, max: 230 },
  { k: "dominance_margin", step: 0.01, min: 0.05, max: 0.9 },
  { k: "review_confidence", step: 0.05, min: 0, max: 1 },
  { k: "max_alignment_error_mm", step: 0.1, min: 0.2, max: 5 },
];

export function RecognitionSettings() {
  const { t } = useI18n();
  const toast = useToast();
  const params = useAsync(() => api.omr.params(), []);
  const exams = useAsync(() => api.exams.list(), []);
  const [p, setP] = useState<OmrParams>();
  const [examId, setExamId] = useState<number>();
  const [cal, setCal] = useState<Calibration>();
  useEffect(() => { if (params.data) setP(params.data.params); }, [params.data]);
  useEffect(() => { if (!examId && exams.data?.length) setExamId(exams.data[0].id); }, [exams.data, examId]);
  const save = async (v: OmrParams) => {
    try { const r = await api.omr.setParams(v); setP(r.params); toast("success", t("set.paramsSaved")); } catch (e) { toast("error", (e as Error).message); }
  };
  return (
    <Card className="lg:col-span-2">
      <CardHeader title={t("set.recognition")} description={t("set.recognitionHint")}
        actions={p && params.data && <>
          <Button size="sm" variant="ghost" onClick={() => save(params.data!.defaults)}><RotateCcw />{t("set.resetDefaults")}</Button>
          <Button size="sm" variant="primary" onClick={() => save(p)}><Save />{t("common.save")}</Button>
        </>} />
      {!p ? <div className="p-5"><Spinner /></div> : (
        <div className="grid gap-6 p-5 lg:grid-cols-2">
          <div className="space-y-2 rounded-lg border border-border bg-surface-2/50 p-4 lg:col-span-2">
            <div className="text-[13.5px] font-semibold">{t("set.unclear")}</div>
            <p className="text-[12.5px] text-muted">{t("set.unclearHint")}</p>
            <Segmented value={p.unclear_policy ?? "ask"} onChange={(v) => void save({ ...p, unclear_policy: v })} options={[
              { value: "ask", label: t("set.unclear.ask") }, { value: "wrong", label: t("set.unclear.wrong") },
            ]} />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {KEYS.map(({ k, step, min, max }) => (
              <label key={k} className="flex flex-col gap-1 text-[13px]">
                <span>{t(`set.p.${k}` as TKey)}</span>
                <NumberInput className="h-9" value={p[k]} step={step} min={min} max={max} onChange={(v) => setP({ ...p, [k]: v })} />
              </label>
            ))}
          </div>
          <div className="space-y-3 text-[13px]">
            <div className="font-medium">{t("set.calibrate")}</div>
            <p className="text-[12.5px] text-muted">{t("set.calibrateHint")}</p>
            <div className="flex gap-2">
              <Select value={examId ?? ""} onChange={(e) => setExamId(Number(e.target.value))}>{exams.data?.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</Select>
              <Button disabled={!examId} onClick={async () => { try { setCal(await api.omr.calibrate(examId!)); } catch (e) { setCal(undefined); toast("error", (e as Error).message); } }}><Gauge />{t("set.calRun")}</Button>
            </div>
            {cal && (
              <div className="space-y-2 rounded-lg border border-border p-3">
                <div>{t("set.calSeparation")}: <b className="tabular">{cal.separation}</b></div>
                <div dir="ltr" className="flex h-24 items-end gap-px">
                  {cal.histogram.marked.map((m, i) => {
                    const e = cal.histogram.empty[i];
                    const max = Math.max(1, ...cal.histogram.marked, ...cal.histogram.empty);
                    const h = (v: number) => `${Math.max(v ? 3 : 0, (Math.log1p(v) / Math.log1p(max)) * 90)}px`;
                    return <div key={i} className="flex flex-1 items-end gap-px" title={`${cal.histogram.bins[i]}–${cal.histogram.bins[i + 1]}: ${e} / ${m}`}>
                      <div className="flex-1 bg-border-strong" style={{ height: h(e) }} /><div className="flex-1 bg-accent" style={{ height: h(m) }} />
                    </div>;
                  })}
                </div>
                <div className="flex gap-4 text-[11.5px] text-muted"><span>■ {t("set.calEmpty")} ({cal.empty.count})</span><span className="text-accent">■ {t("set.calMarked")} ({cal.marked.count})</span></div>
                {cal.suggestion ? (
                  <div className="flex items-center justify-between gap-2">
                    <span>{t("set.calSuggest", { e: cal.suggestion.empty_threshold, f: cal.suggestion.filled_threshold })}</span>
                    <Button size="sm" onClick={() => setP({ ...p, ...cal.suggestion! })}>{t("set.calApply")}</Button>
                  </div>
                ) : <p className="text-warning">{t("set.calNone")}</p>}
              </div>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}
