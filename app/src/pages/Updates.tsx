import { AlertTriangle, ArrowDownCircle, CheckCircle2, Download, ExternalLink, PackageCheck, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardHeader, PageHeader, Spinner, Switch } from "@/components/ui/misc";
import { useToast } from "@/components/ui/toast";
import { useI18n, type TKey } from "@/lib/i18n";
import { EngineError } from "@/lib/engine";
import { autoCheckEnabled, bundledNotes, openProjectPage, RELEASES_PAGE, rememberCheck, setAutoCheck, updatesApi, type DownloadState, type ReleaseInfo, type UpdateCheck } from "@/lib/updates";
import { cn, formatBytes, formatDate } from "@/lib/utils";

export function UpdatesPage() {
  const { t, lang } = useI18n();
  const errorText = (code: string, message: string) => (ERROR_KEYS[code] ? t(ERROR_KEYS[code]) : message);
  const toast = useToast();
  const [check, setCheck] = useState<UpdateCheck>();
  const [error, setError] = useState<{ code: string; message: string; details: string[] }>();
  const [showDetails, setShowDetails] = useState(false);
  const [loading, setLoading] = useState(false);
  const [auto, setAuto] = useState(autoCheckEnabled());
  const [dl, setDl] = useState<DownloadState>({ state: "idle" });

  const run = useCallback(async (force = false) => {
    setLoading(true);
    setError(undefined);
    try {
      const r = await updatesApi.check(force);
      setCheck(r);
      rememberCheck(r);
    } catch (e) {
      const data = e instanceof EngineError ? (e.data as { errors?: { source: string; code: string; reason: string; detail: string }[] } | undefined) : undefined;
      setError({
        code: e instanceof EngineError ? e.code : "offline",
        message: e instanceof Error ? e.message : String(e),
        details: (data?.errors ?? []).map((x) => `${x.source}: ${x.code} — ${x.detail}`),
      });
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
        actions={<Button variant="secondary" onClick={() => run(true)} disabled={loading}>{loading ? <Spinner /> : <RefreshCw />}{t("upd.check")}</Button>} />

      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <div className="grid content-start gap-6">
          <Card className={cn(latest && "border-accent/40")}>
            <div className="flex flex-wrap items-center gap-4 p-5">
              <div className={cn("flex size-12 items-center justify-center rounded-2xl", latest ? "bg-accent-soft text-accent-strong" : "bg-surface-2 text-muted")}>
                {error ? <AlertTriangle className="size-6 text-warning" /> : latest ? <ArrowDownCircle className="size-6" /> : <CheckCircle2 className="size-6" />}
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[16px] font-semibold">
                  {error ? t("upd.offline") : !check ? t("upd.checking") : latest ? t("upd.available", { v: latest.version }) : t("upd.upToDate")}
                </div>
                <div className="text-[13px] text-muted">{error ? errorText(error.code, error.message) : t("upd.current", { v: __APP_VERSION__ })}</div>
              </div>
              {latest && latest.installer && (
                updatesApi.canInstall() ? (
                  dl.state === "ready" && dl.version === latest.version ? (
                    <Button onClick={install}><PackageCheck />{t("upd.installNow")}</Button>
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
                  <Button variant="secondary" onClick={() => void openProjectPage(latest.url || RELEASES_PAGE)}><ExternalLink />{t("upd.openPage")}</Button>
                )
              )}
            </div>
            {error && (
              <div className="grid gap-3 border-t border-border px-5 py-4 text-[13px]">
                <div className="flex flex-wrap gap-2">
                  <Button variant="primary" onClick={() => run(true)} disabled={loading}>{loading ? <Spinner /> : <RefreshCw />}{t("upd.retry")}</Button>
                  <Button variant="secondary" onClick={() => void openProjectPage(RELEASES_PAGE)}><ExternalLink />{t("upd.openInBrowser")}</Button>
                  {error.details.length > 0 && <Button variant="ghost" onClick={() => setShowDetails((v) => !v)}>{t("upd.details")}</Button>}
                </div>
                <p className="text-[12.5px] text-muted">{t("upd.manualHint")}</p>
                {showDetails && <pre dir="ltr" className="overflow-auto whitespace-pre-wrap rounded-lg bg-surface-2 p-3 text-[11.5px] text-muted">{error.details.join("\n")}</pre>}
              </div>
            )}
            {dl.state === "failed" && (
              <div className="flex flex-wrap items-center gap-3 border-t border-border px-5 py-3 text-[13px]">
                <span className="flex-1 text-danger">{dl.error}</span>
                <Button size="sm" variant="secondary" onClick={() => void openProjectPage(latest?.url || RELEASES_PAGE)}><ExternalLink />{t("upd.openInBrowser")}</Button>
              </div>
            )}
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
                      <button type="button" onClick={() => void openProjectPage(r.url || RELEASES_PAGE)} className="ms-auto text-[12px] text-accent-strong hover:underline">{t("upd.details")}</button>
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

const ERROR_KEYS: Record<string, TKey> = {
  rate_limited: "upd.err.rate_limited", certificate: "upd.err.certificate", tls: "upd.err.tls", dns: "upd.err.dns",
  timeout: "upd.err.timeout", blocked: "upd.err.blocked", offline: "upd.err.offline", http_error: "upd.err.http_error",
};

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
