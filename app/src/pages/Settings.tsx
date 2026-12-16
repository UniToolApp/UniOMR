import { DatabaseBackup, FolderOpen, Keyboard, Sparkles, History, Minus, Plus, RotateCcw } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge, Card, CardHeader, Field, PageHeader, Segmented, Spinner } from "@/components/ui/misc";
import { useToast } from "@/components/ui/toast";
import { useConfirm } from "@/components/ui/confirm";
import { api, isTauri, pickOpenPath, pickSavePath } from "@/lib/engine";
import { useI18n, type TKey } from "@/lib/i18n";
import { ACCENTS, useTheme, ZOOM, type Backdrop, type Density, type NavTone, type ThemeMode } from "@/lib/theme";
import { useAsync } from "@/lib/useAsync";
import { RecognitionSettings } from "./Recognition";
import { NavSettings } from "./NavSettings";
import { startTour } from "@/components/shell/Tour";
import { LicenseCard } from "@/components/shell/LicenseGate";
import { getSoundLevel, getSoundVolume, play, setSoundLevel, setSoundVolume } from "@/lib/sound";
import { cn, formatBytes, formatDate } from "@/lib/utils";

export function SettingsPage() {
  const { t, lang, setLang } = useI18n();
  const confirm = useConfirm();
  const { mode, setMode, accent, setAccent, motion, setMotion, density, setDensity, zoom, setZoom, navTone, setNavTone, backdrop, setBackdrop, perf, setPerf, lite } = useTheme();
  const toast = useToast();
  const info = useAsync(() => api.systemInfo(), []);
  const backups = useAsync(() => api.backup.list(), []);
  const logs = useAsync(() => api.logs(30), []);
  const [busy, setBusy] = useState(false);

  async function run(fn: () => Promise<unknown>, ok: string) {
    setBusy(true);
    try {
      await fn();
      toast("success", ok);
      await Promise.all([backups.reload(), logs.reload()]);
    } catch (e) {
      toast("error", e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title={t("set.title")} subtitle={t("set.subtitle")} />
      <div className="grid gap-6 lg:grid-cols-2">
        <NavSettings />
        <Card>
          <CardHeader title={t("set.appearance")} />
          <div className="grid gap-5 p-5">
            <Field label={t("set.language")}>
              <Segmented value={lang} onChange={setLang} options={[{ value: "ar", label: "العربية" }, { value: "en", label: "English" }]} />
            </Field>
            <Field label={t("set.theme")}>
              <Segmented<ThemeMode> value={mode} onChange={setMode} options={[
                { value: "light", label: t("set.theme.light") },
                { value: "dark", label: t("set.theme.dark") },
                { value: "system", label: t("set.theme.system") },
              ]} />
            </Field>
            <Field label={t("set.accent")}>
              <div role="radiogroup" aria-label={t("set.accent")} className="flex flex-wrap gap-2">
                {ACCENTS.map((a) => (
                  <button key={a.id} type="button" role="radio" aria-checked={accent === a.id} onClick={() => setAccent(a.id)}
                    className={cn("flex items-center gap-2 rounded-md border px-3 py-2 text-[13px] transition-colors",
                      accent === a.id ? "border-fg/60 bg-surface-2 font-semibold" : "border-border hover:bg-surface-2")}>
                    <span className="relative flex size-4 items-center justify-center rounded-full border-2" style={{ borderColor: a.swatch }}>
                      {accent === a.id && <span className="size-2 rounded-full" style={{ background: a.swatch }} />}
                    </span>
                    {t(`set.accent.${a.id}` as TKey)}
                  </button>
                ))}
              </div>
            </Field>
            <Field label={t("ui.density")} hint={t("ui.densityHint")}>
              <Segmented<Density> value={density} onChange={setDensity} options={[
                { value: "comfortable", label: t("ui.density.comfortable") }, { value: "medium", label: t("ui.density.medium") }, { value: "compact", label: t("ui.density.compact") },
              ]} />
            </Field>
            <Field label={t("ui.zoom")} hint={t("ui.zoomHint")}>
              <div className="flex items-center gap-2">
                <Button size="icon" variant="ghost" aria-label={t("kb.zoomOut")} disabled={zoom <= ZOOM.min} onClick={() => setZoom(Math.round((zoom - ZOOM.step) * 10) / 10)}><Minus /></Button>
                <span key={zoom} className="u-pop tabular w-14 text-center text-[14px] font-semibold" dir="ltr">{Math.round(zoom * 100)}%</span>
                <Button size="icon" variant="ghost" aria-label={t("kb.zoomIn")} disabled={zoom >= ZOOM.max} onClick={() => setZoom(Math.round((zoom + ZOOM.step) * 10) / 10)}><Plus /></Button>
                {zoom !== 1 && <Button size="sm" variant="ghost" onClick={() => setZoom(1)}>{t("kb.zoomReset")}</Button>}
              </div>
            </Field>
            <Field label={t("ui.navTone")}>
              <div role="radiogroup" className="flex flex-wrap gap-2">
                {(["dark", "light", "accent"] as NavTone[]).map((v) => (
                  <button key={v} type="button" role="radio" aria-checked={navTone === v} onClick={() => setNavTone(v)}
                    className={cn("flex items-center gap-2 rounded-md border px-3 py-2 text-[13px] transition-colors", navTone === v ? "border-fg/60 bg-surface-2 font-semibold" : "border-border hover:bg-surface-2")}>
                    <span className={cn("h-4 w-6 rounded border border-border", v === "dark" ? "bg-[#161b24]" : v === "light" ? "bg-[#f3f4f6]" : "bg-accent")} />
                    {t(`ui.navTone.${v}` as TKey)}
                  </button>
                ))}
              </div>
            </Field>
            <Field label={t("ui.backdrop")}>
              <div role="radiogroup" className="grid grid-cols-4 gap-2">
                {(["none", "paper", "dots", "gradient"] as Backdrop[]).map((v) => (
                  <button key={v} type="button" role="radio" aria-checked={backdrop === v} onClick={() => setBackdrop(v)}
                    className={cn("flex flex-col items-center gap-1.5 rounded-lg border p-1.5 text-[12px] transition-colors", backdrop === v ? "border-accent ring-2 ring-accent/30" : "border-border hover:bg-surface-2")}>
                    <span className={cn("u-backdrop-swatch h-10 w-full rounded-md border border-border bg-canvas", `u-bd-${v}`)} />
                    {t(`ui.backdrop.${v}` as TKey)}
                  </button>
                ))}
              </div>
            </Field>
            <Field label={t("ux.motion")} hint={t("ux.motionHint")}>
              <Segmented value={motion} onChange={setMotion} options={[{ value: "system", label: t("ux.motion.system") }, { value: "reduce", label: t("ux.motion.reduce") }]} />
            </Field>
            <Field label={t("ux.perf")} hint={t(perf === "auto" ? (lite ? "ux.perfHint.autoLite" : "ux.perfHint.autoFull") : "ux.perfHint")}>
              <Segmented value={perf} onChange={setPerf} options={[{ value: "auto", label: t("ux.perf.auto") }, { value: "lite", label: t("ux.perf.lite") }, { value: "full", label: t("ux.perf.full") }]} />
            </Field>
            <SoundField />
          </div>
        </Card>

        <Card>
          <CardHeader title={t("set.tour")} description={t("set.tourHint")}
            actions={<Button onClick={() => { location.hash = "#/dashboard"; startTour(); }}><Sparkles />{t("set.tourStart")}</Button>} />
        </Card>

        <Card>
          <CardHeader title={t("set.keys")} description={t("set.keysHint")}
            actions={<Button onClick={() => window.dispatchEvent(new Event("uniomr:shortcuts"))}><Keyboard />{t("set.keysOpen")}</Button>} />
        </Card>

        <LicenseCard />

        <Card>
          <CardHeader title={t("set.data")} />
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2.5 p-5 text-[13px]">
            {info.data ? (
              <>
                <dt className="text-muted">{t("set.dataDir")}</dt><dd dir="ltr" className="break-all text-start text-[12px]">{info.data.data_dir}</dd>
                <dt className="text-muted">{t("set.database")}</dt><dd dir="ltr" className="break-all text-start text-[12px]">{info.data.database}</dd>
                <dt className="text-muted">{t("set.engine")}</dt><dd className="tabular">{info.data.engine_version}</dd>
                <dt className="text-muted">{t("set.schema")}</dt><dd className="tabular">{info.data.schema_version}</dd>
              </>
            ) : info.error ? <dd className="col-span-2 text-danger">{info.error.message}</dd> : <Spinner />}
          </dl>
        </Card>

        <Card>
          <CardHeader
            title={t("set.backup")}
            actions={
              <>
                {isTauri() && (
                  <Button size="sm" disabled={busy} onClick={async () => {
                    const p = await pickSavePath(`uniomr-backup-${new Date().toISOString().slice(0, 10)}.sqlite3`, "sqlite3", "SQLite");
                    if (p) await run(() => api.backup.create(p), t("set.backupDone"));
                  }}><FolderOpen />{t("set.backupTo")}</Button>
                )}
                <Button size="sm" variant="primary" disabled={busy} onClick={() => run(() => api.backup.create(), t("set.backupDone"))}><DatabaseBackup />{t("set.backupNow")}</Button>
              </>
            }
          />
          {backups.data?.length ? (
            <ul className="divide-y divide-border">
              {backups.data.map((b) => (
                <li key={b.path} className="flex items-center justify-between gap-3 px-5 py-2.5 text-[13px]">
                  <div className="min-w-0">
                    <div dir="ltr" className="truncate text-start text-[12px]">{b.name}</div>
                    <div className="text-[11.5px] text-muted">{formatDate(b.created, lang)} · {formatBytes(b.bytes)}</div>
                  </div>
                  <Button size="sm" variant="danger" disabled={busy} onClick={async () => { if (await confirm({ message: t("set.restoreConfirm"), danger: true, ok: t("set.restore") })) void run(() => api.backup.restore(b.path), t("set.restored")); }}>
                    <RotateCcw />{t("set.restore")}
                  </Button>
                </li>
              ))}
            </ul>
          ) : <p className="px-5 py-6 text-[13px] text-muted">{t("set.noBackups")}</p>}
          {isTauri() && (
            <div className="border-t border-border px-5 py-3">
              <Button size="sm" variant="ghost" disabled={busy} onClick={async () => {
                const p = await pickOpenPath(["sqlite3", "db"], "SQLite");
                if (p && (await confirm({ message: t("set.restoreConfirm"), danger: true, ok: t("set.restore") }))) await run(() => api.backup.restore(p), t("set.restored"));
              }}><FolderOpen />{t("set.restoreFile")}</Button>
            </div>
          )}
        </Card>

        <Card>
          <CardHeader title={t("set.log")} actions={<History className="size-4 text-muted" />} />
          {logs.data?.length ? (
            <ul className="max-h-80 divide-y divide-border overflow-y-auto">
              {logs.data.map((l) => (
                <li key={l.id} className="flex items-start gap-3 px-5 py-2 text-[12.5px]">
                  <Badge tone={l.level === "error" ? "danger" : l.level === "warning" ? "warning" : "neutral"}>{l.source}</Badge>
                  <span className="flex-1">{l.message}</span>
                  <span className="shrink-0 text-[11px] text-muted">{formatDate(l.ts, lang)}</span>
                </li>
              ))}
            </ul>
          ) : <p className="px-5 py-6 text-[13px] text-muted">{t("set.noLog")}</p>}
        </Card>
        <RecognitionSettings />
      </div>
    </>
  );
}

/** Interface sounds: off / soft / full, with a volume. Changing any of these
 *  plays a short sound so the choice can be heard. */
function SoundField() {
  const { t } = useI18n();
  const [level, setLevel] = useState(getSoundLevel());
  const [vol, setVol] = useState(getSoundVolume());
  return (
    <Field label={t("ux.sound")} hint={t("ux.soundHint")}>
      <Segmented value={level} onChange={(v) => { setSoundLevel(v); setLevel(v); }}
        options={[{ value: "off", label: t("ux.sound.off") }, { value: "soft", label: t("ux.sound.soft") }, { value: "full", label: t("ux.sound.full") }]} />
      {level !== "off" && (
        <div className="mt-2 flex items-center gap-2">
          <span className="text-[12px] text-muted">{t("ux.sound.vol")}</span>
          <input type="range" min={0} max={1} step={0.05} value={vol} className="flex-1 max-w-[200px]"
            onChange={(e) => { const v = Number(e.target.value); setVol(v); setSoundVolume(v); }}
            onPointerUp={() => play("nav")} />
        </div>
      )}
    </Field>
  );
}
