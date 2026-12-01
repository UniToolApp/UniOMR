import { CheckCircle2, Download, ExternalLink, RefreshCw, Rocket, Sparkles } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardHeader, PageHeader, Spinner, Switch } from "@/components/ui/misc";
import { useToast } from "@/components/ui/toast";
import { useI18n } from "@/lib/i18n";
import { autoCheckEnabled, bundledNotes, rememberCheck, setAutoCheck, updatesApi, type DownloadState, type ReleaseInfo, type UpdateCheck } from "@/lib/updates";
import { cn, formatBytes, formatDate } from "@/lib/utils";

export function UpdatesPage() {
  const { t, lang } = useI18n();
  const toast = useToast();
  const [check, setCheck] = useState<UpdateCheck>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [auto, setAuto] = useState(autoCheckEnabled());
  const [dl, setDl] = useState<DownloadState>({ state: "idle" });

  const run = useCallback(async () => {
    setLoading(true);
    setError(undefined);
    try {
      const r = await updatesApi.check();
      setCheck(r);
      rememberCheck(r);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    run();
    updatesApi.status().then(setDl).catch(() => {});
  }, [run]);

  // Poll the download while it runs.
  useEffect(() => {
    if (dl.state !== "downloading" && dl.state !== "verifying") return;
    const h = setInterval(() => updatesApi.status().then(setDl).catch(() => {}), 500);
    return () => clearInterval(h);
  }, [dl.state]);

  const latest = check?.releases.find((r) => r.newer);

  async function download(r: ReleaseInfo) {
    try {
      setDl(await updatesApi.download(r.version));
    } catch (e) {
      toast("error", e instanceof Error ? e.message : String(e));
    }
  }
  async function install() {
    const name = dl.path?.split(/[\\/]/).pop();
    if (!name) return;
    try {
      await updatesApi.install(name);
    } catch (e) {
      toast("error", e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <>
      <PageHeader title={t("upd.title")} subtitle={t("upd.subtitle")}
        actions={<Button variant="secondary" onClick={run} disabled={loading}>{loading ? <Spinner /> : <RefreshCw />}{t("upd.check")}</Button>} />

      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <div className="grid content-start gap-6">
          <Card className={cn(latest && "border-accent/40")}>
            <div className="flex flex-wrap items-center gap-4 p-5">
              <div className={cn("flex size-12 items-center justify-center rounded-2xl", latest ? "bg-accent-soft text-accent-strong" : "bg-surface-2 text-muted")}>
                {latest ? <Sparkles className="size-6" /> : <CheckCircle2 className="size-6" />}
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[16px] font-semibold">
                  {error ? t("upd.offline") : !check ? t("upd.checking") : latest ? t("upd.available", { v: latest.version }) : t("upd.upToDate")}
                </div>
                <div className="text-[13px] text-muted">{error || t("upd.current", { v: __APP_VERSION__ })}</div>
              </div>
              {latest && latest.installer && (
                updatesApi.canInstall() ? (
                  dl.state === "ready" && dl.version === latest.version ? (
                    <Button onClick={install}><Rocket />{t("upd.installNow")}</Button>
                  ) : dl.state === "downloading" || dl.state === "verifying" ? (
                    <div className="w-56">
                      <div className="mb-1 flex justify-between text-[12px] text-muted">
                        <span>{dl.state === "verifying" ? t("upd.verifying") : t("upd.downloading")}</span>
                        <span dir="ltr">{formatBytes(dl.received || 0)}{dl.total ? ` / ${formatBytes(dl.total)}` : ""}</span>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-surface-2">
                        <div className="h-full rounded-full bg-accent transition-all" style={{ width: `${dl.total ? Math.min(100, (100 * (dl.received || 0)) / dl.total) : 30}%` }} />
                      </div>
                    </div>
                  ) : (
                    <Button onClick={() => download(latest)}><Download />{t("upd.download")}{latest.installer.size ? ` (${formatBytes(latest.installer.size)})` : ""}</Button>
                  )
                ) : (
                  <a href={latest.url} target="_blank" rel="noreferrer"><Button variant="secondary"><ExternalLink />{t("upd.openPage")}</Button></a>
                )
              )}
            </div>
            {dl.state === "failed" && <p className="border-t border-border px-5 py-3 text-[13px] text-danger">{dl.error}</p>}
            {dl.state === "ready" && latest && dl.version === latest.version && (
              <p className="border-t border-border px-5 py-3 text-[12.5px] text-muted">{t("upd.installHint")}</p>
            )}
          </Card>

          <Card>
            <CardHeader title={t("upd.history")} />
            {!check ? (
              <div className="flex justify-center p-8">{error ? <span className="text-[13px] text-muted">{t("upd.noList")}</span> : <Spinner />}</div>
            ) : (
              <ol className="divide-y divide-border">
                {check.releases.map((r) => (
                  <li key={r.version} className="p-5">
                    <div className="mb-2 flex flex-wrap items-center gap-2">
                      <span className="text-[15px] font-semibold" dir="ltr">v{r.version}</span>
                      {r.newer && <Badge tone="accent">{t("upd.new")}</Badge>}
                      {r.current && <Badge tone="success">{t("upd.installed")}</Badge>}
                      <span className="text-[12px] text-muted">{r.date ? formatDate(r.date, lang) : ""}</span>
                      <a href={r.url} target="_blank" rel="noreferrer" className="ms-auto text-[12px] text-accent-strong hover:underline">{t("upd.details")}</a>
                    </div>
                    <Notes text={r.notes || bundledNotes(r.version)} empty={t("upd.noNotes")} />
                  </li>
                ))}
              </ol>
            )}
          </Card>
        </div>

        <Card className="self-start">
          <CardHeader title={t("upd.settings")} />
          <div className="grid gap-3 p-5 text-[13px]">
            <Switch label={t("upd.auto")} checked={auto} onChange={(v) => { setAuto(v); setAutoCheck(v); }} />
            <p className="text-[12px] leading-relaxed text-muted">{t("upd.privacy")}</p>
          </div>
        </Card>
      </div>
    </>
  );
}

/** Minimal Markdown: headings (#), bullets (- / *), bold (**x**). */
function Notes({ text, empty }: { text: string; empty: string }) {
  if (!text.trim()) return <p className="text-[13px] text-muted">{empty}</p>;
  const bold = (s: string) => s.split(/(\*\*[^*]+\*\*)/g).map((p, i) => (p.startsWith("**") && p.endsWith("**") ? <strong key={i}>{p.slice(2, -2)}</strong> : p));
  return (
    <div className="grid gap-1 text-[13.5px] leading-relaxed" dir="auto">
      {text.split("\n").map((line, i) => {
        const l = line.trim();
        if (!l) return null;
        if (l.startsWith("#")) return <div key={i} className="mt-1 font-semibold">{bold(l.replace(/^#+\s*/, ""))}</div>;
        if (/^[-*]\s+/.test(l)) return <div key={i} className="flex gap-2"><span className="text-accent">•</span><span>{bold(l.replace(/^[-*]\s+/, ""))}</span></div>;
        return <p key={i}>{bold(l)}</p>;
      })}
    </div>
  );
}
