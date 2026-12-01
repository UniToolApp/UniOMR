import { ChevronDown, ShieldAlert, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { Badge, Card, CardHeader, EmptyState, Spinner } from "@/components/ui/misc";
import { api } from "@/lib/engine";
import { useI18n } from "@/lib/i18n";
import type { SimilarityPair, SimilarityResult } from "@/lib/types";
import { useAsync } from "@/lib/useAsync";
import { cn } from "@/lib/utils";

/** Pairs of papers with unusually many identical wrong answers. */
export function SimilarityView({ examId }: { examId: number }) {
  const { t } = useI18n();
  const { data } = useAsync<SimilarityResult>(() => api.results.similarity(examId), [examId]);
  if (!data) return <Spinner />;
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader title={t("sim.title")} description={t("sim.hint")}
          actions={<span className="tabular text-[12.5px] text-muted">{t("sim.compared", { n: data.pairs_compared })}</span>} />
        {!data.pairs.length ? (
          <EmptyState icon={<ShieldCheck />} title={t("sim.none")} body={t("sim.noneHint")} />
        ) : (
          <ul className="divide-y divide-border">
            {data.pairs.map((p, i) => <PairRow key={i} p={p} />)}
          </ul>
        )}
      </Card>
      <p className="text-[12px] leading-relaxed text-muted">{t("sim.method")}</p>
    </div>
  );
}

function PairRow({ p }: { p: SimilarityPair }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(p.level === "high");
  const who = (x: SimilarityPair["a"]) => (
    <span className="min-w-0">
      <span dir="auto" className="font-medium">{x.name ?? t("rs.unknownStudent")}</span>
      <span className="tabular ms-2 text-[12px] text-muted">{x.number ?? "—"}{x.serial ? ` · #${x.serial}` : ""} · {x.percentage}%</span>
    </span>
  );
  const same = new Set(p.questions);
  return (
    <li>
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="flex w-full items-center gap-3 px-5 py-3 text-start hover:bg-surface-2/60">
        {p.level === "high" ? <ShieldAlert className="size-5 shrink-0 text-danger" /> : <ShieldAlert className="size-5 shrink-0 text-warning" />}
        <Badge tone={p.level === "high" ? "danger" : "warning"}>{t(p.level === "high" ? "sim.high" : "sim.check")}</Badge>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5 text-[13.5px]">{who(p.a)}{who(p.b)}</div>
        <div className="hidden text-end text-[12.5px] sm:block">
          <div><b className="tabular">{p.identical_wrong}</b> {t("sim.identical")}</div>
          <div className="text-muted">{t("sim.expected", { n: p.expected })}</div>
        </div>
        <ChevronDown className={cn("size-4 shrink-0 text-muted transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div className="space-y-2 bg-surface-2/40 px-5 py-3">
          <div className="flex flex-wrap gap-x-5 gap-y-1 text-[12px] text-muted">
            <span>{t("sim.bothWrong")}: <b className="tabular text-fg">{p.both_wrong}</b></span>
            <span>{t("sim.differences")}: <b className="tabular text-fg">{p.differences}</b></span>
            <span>z: <b className="tabular text-fg">{p.z}</b></span>
            <span>Harpp-Hogan: <b className="tabular text-fg">{p.harpp_hogan}</b></span>
            {p.version !== "A" && <span>{t("ex.version")}: <b className="text-fg">{p.version}</b></span>}
          </div>
          {/* Answer strips: identical wrong answers in red. */}
          <div dir="ltr" className="overflow-x-auto">
            <table className="border-separate border-spacing-0 text-[11.5px]">
              <tbody>
                {([["#", null], [t("sim.key"), p.key], [p.a.name ?? "1", p.answers_a], [p.b.name ?? "2", p.answers_b]] as [string, string | null][]).map(([label, str], ri) => (
                  <tr key={ri}>
                    <th className="sticky left-0 z-10 max-w-36 truncate bg-surface-2 px-2 py-0.5 text-start font-medium" dir="auto">{label}</th>
                    {p.qs.map((q, k) => {
                      const v = str === null ? String(q) : str[k] ?? "";
                      const hit = ri >= 2 && same.has(q);
                      return <td key={q} className={cn("tabular min-w-[22px] px-0.5 text-center", ri === 0 && "text-muted", ri === 1 && "font-semibold text-success",
                        hit && "rounded bg-danger-soft font-bold text-danger")}>{v}</td>;
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </li>
  );
}
