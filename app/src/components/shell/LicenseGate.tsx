import { AlertTriangle, CalendarClock, Check, Copy, KeyRound, ShieldCheck } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Card, Spinner } from "@/components/ui/misc";
import { isTauri } from "@/lib/engine";
import { useI18n, type TKey } from "@/lib/i18n";

export interface LicenseStatus {
  state: "active" | "none" | "invalid" | "device" | "expired" | "clock";
  device_id: string; expires: string | null; days_left: number | null; enforced: boolean;
}

const C = createContext<{ status: LicenseStatus | null; refresh: () => void }>({ status: null, refresh: () => {} });
export const useLicense = () => useContext(C);

/** Keeps a YYYY-MM-DD date in reading order inside Arabic text. */
const ltr = (d: string | null) => (d ? `\u2066${d}\u2069` : "");

async function invokeLicense(cmd: string, args?: Record<string, unknown>): Promise<LicenseStatus> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<LicenseStatus>(cmd, args);
}

/** Shows the activation screen until this computer has a valid code. The
 *  real check is in the desktop shell (the engine doesn't start without it);
 *  this is only its face. In a plain browser (development) there is none. */
export function LicenseGate({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<LicenseStatus | null>(null);
  const refresh = useCallback(() => {
    if (!isTauri()) { setStatus({ state: "active", device_id: "", expires: null, days_left: null, enforced: false }); return; }
    invokeLicense("license_status").then(setStatus).catch(() => setStatus({ state: "active", device_id: "", expires: null, days_left: null, enforced: false }));
  }, []);
  useEffect(refresh, [refresh]);
  if (!status) return <div className="flex h-screen items-center justify-center"><Spinner /></div>;
  if (status.state !== "active") return <Activation status={status} onDone={setStatus} />;
  return <C.Provider value={{ status, refresh }}>{children}</C.Provider>;
}

function Activation({ status, onDone }: { status: LicenseStatus; onDone: (s: LicenseStatus) => void }) {
  const { t, lang, setLang } = useI18n();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [tried, setTried] = useState<LicenseStatus["state"] | null>(null);
  // The reason shown: the last attempt, or why the saved code stopped working.
  const reason = tried ?? (status.state === "none" ? null : status.state);
  const activate = async () => {
    setBusy(true);
    try {
      const s = await invokeLicense("license_activate", { code });
      if (s.state === "active") { onDone(s); window.location.reload(); } else setTried(s.state);
    } catch { setTried("invalid"); } finally { setBusy(false); }
  };
  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas p-6" dir={lang === "ar" ? "rtl" : "ltr"}>
      <Card className="w-[min(560px,100%)] p-7">
        <div className="mb-5 flex items-center gap-3">
          <span className="flex size-12 items-center justify-center rounded-2xl bg-accent-soft text-accent-strong"><KeyRound className="size-6" /></span>
          <div className="flex-1">
            <h1 className="font-display text-[20px] font-bold">{t("lic.title")}</h1>
            <p className="text-[13px] text-muted">{t("lic.subtitle")}</p>
          </div>
          <Button size="sm" variant="ghost" onClick={() => setLang(lang === "ar" ? "en" : "ar")}>{lang === "ar" ? "English" : "عربي"}</Button>
        </div>
        {reason && (
          <div className="mb-4 flex gap-2 rounded-lg bg-danger/10 px-3 py-2.5 text-[13px] text-danger">
            {reason === "clock" ? <CalendarClock className="mt-0.5 size-4 shrink-0" /> : <AlertTriangle className="mt-0.5 size-4 shrink-0" />}
            <span className="flex-1">{t(`lic.why.${reason}` as TKey, { date: ltr(status.expires) })}</span>
            {reason === "clock" && (
              <Button size="sm" onClick={async () => { const s = await invokeLicense("license_status").catch(() => null); if (s?.state === "active") { onDone(s); window.location.reload(); } }}>
                {t("lic.recheck")}</Button>
            )}
          </div>
        )}
        <div className="mb-1.5 text-[12.5px] font-medium text-muted">{t("lic.device")}</div>
        <div className="mb-1 flex items-center gap-2">
          <code dir="ltr" className="flex-1 select-all rounded-lg border border-border bg-surface-2 px-3 py-2.5 text-center font-mono text-[18px] font-semibold tracking-wider">{status.device_id}</code>
          <Button onClick={() => { void navigator.clipboard?.writeText(status.device_id); setCopied(true); window.setTimeout(() => setCopied(false), 1500); }}>
            {copied ? <Check /> : <Copy />}{t(copied ? "lic.copied" : "lic.copy")}</Button>
        </div>
        <p className="mb-5 text-[12px] text-muted">{t("lic.deviceHint")}</p>
        <div className="mb-1.5 text-[12.5px] font-medium text-muted">{t("lic.code")}</div>
        <textarea dir="ltr" rows={4} value={code} onChange={(e) => { setCode(e.target.value); setTried(null); }} spellCheck={false}
          placeholder="XXXXX-XXXXX-XXXXX-…"
          className="mb-4 w-full resize-none rounded-lg border border-border bg-surface px-3 py-2 font-mono text-[13px] outline-none focus:border-accent" />
        <Button variant="primary" size="lg" className="w-full" disabled={busy || code.replace(/[\s-]/g, "").length < 20} onClick={activate}>
          {busy ? <Spinner /> : <ShieldCheck />}{t("lic.activate")}</Button>
      </Card>
    </div>
  );
}

/** Settings card: what this computer's activation allows. */
export function LicenseCard() {
  const { t } = useI18n();
  const { status } = useLicense();
  if (!status?.enforced) return null;
  return (
    <Card className="p-5 text-[13px]">
      <div className="mb-3 flex items-center gap-2 font-semibold"><ShieldCheck className="size-4 text-success" />{t("lic.card")}</div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
        <dt className="text-muted">{t("lic.until")}</dt>
        <dd>{status.expires ? t("lic.untilDate", { date: ltr(status.expires), n: status.days_left ?? 0 }) : t("lic.lifetime")}</dd>
        <dt className="text-muted">{t("lic.device")}</dt>
        <dd dir="ltr" className="font-mono text-start">{status.device_id}</dd>
      </dl>
    </Card>
  );
}

/** A reminder a couple of weeks before a dated code ends. */
export function LicenseReminder() {
  const { t } = useI18n();
  const { status } = useLicense();
  const [hidden, setHidden] = useState(false);
  if (hidden || !status?.enforced || status.days_left == null || status.days_left > 14) return null;
  return (
    <div role="status" className="u-rise fixed bottom-4 start-4 z-50 flex max-w-sm items-start gap-2 rounded-xl border border-warning/40 bg-surface p-3 text-[12.5px] shadow-xl">
      <CalendarClock className="mt-0.5 size-4 shrink-0 text-warning" />
      <span className="flex-1">{t("lic.soon", { n: status.days_left, date: ltr(status.expires) })}</span>
      <button type="button" className="text-muted hover:text-fg" onClick={() => setHidden(true)} aria-label="×">×</button>
    </div>
  );
}
