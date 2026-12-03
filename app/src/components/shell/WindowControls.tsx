import { Minus, Square, X } from "lucide-react";
import { useEffect, useState } from "react";
import { isTauri } from "@/lib/engine";
import { useI18n } from "@/lib/i18n";
import { useNavPrefs } from "@/lib/navprefs";
import { cn } from "@/lib/utils";

/** The window has no Windows title bar (decorations: false); UniOMR draws
 *  its own minimise / maximise / close buttons in the navigation bar, like
 *  VS Code or Teams. Empty space carrying data-tauri-drag-region moves the
 *  window, and a double-click there maximises or restores it. */
type Win = { minimize(): Promise<void>; toggleMaximize(): Promise<void>; close(): Promise<void>; isMaximized(): Promise<boolean>; onResized(cb: () => void): Promise<() => void> };
let winPromise: Promise<Win> | null = null;
const getWin = () => (winPromise ??= isTauri()
  ? import("@tauri-apps/api/window").then((m) => m.getCurrentWindow() as unknown as Win)
  : new Promise<Win>(() => {}));

/** True in the desktop app, where the native title bar is hidden.
 *  (localStorage "uniomr.previewTitlebar" = "1" shows it in a browser, for
 *  checking the layout during development; the buttons do nothing there.) */
export const customTitleBar = () => {
  if (isTauri()) return true;
  try { return localStorage.getItem("uniomr.previewTitlebar") === "1"; } catch { return false; }
};

/** The bar on top only exists when the navigation sits on top (and is not
 *  auto-hidden); otherwise a slim title bar carries the window buttons. */
export function useTitleBar() {
  const { prefs, focus } = useNavPrefs();
  return customTitleBar() && (focus || prefs.position !== "top" || prefs.size === "auto");
}

export function WindowControls({ className }: { className?: string }) {
  const { t } = useI18n();
  const [max, setMax] = useState(false);
  useEffect(() => {
    if (!customTitleBar()) return;
    let off: (() => void) | undefined;
    let alive = true;
    void getWin().then(async (w) => {
      const sync = () => void w.isMaximized().then((v) => alive && setMax(v));
      sync();
      off = await w.onResized(sync);
    });
    return () => { alive = false; off?.(); };
  }, []);
  if (!customTitleBar()) return null;
  const btn = "flex h-full w-[46px] items-center justify-center text-sidebar-fg transition-colors duration-150 hover:bg-white/10 hover:text-sidebar-strong";
  return (
    <div dir="ltr" className={cn("flex h-full shrink-0 items-stretch", className)} data-window-controls>
      <button type="button" title={t("win.minimize")} aria-label={t("win.minimize")} className={btn} onClick={() => void getWin().then((w) => w.minimize())}>
        <Minus className="size-4" strokeWidth={1.5} />
      </button>
      <button type="button" title={t(max ? "win.restore" : "win.maximize")} aria-label={t(max ? "win.restore" : "win.maximize")} className={btn} onClick={() => void getWin().then((w) => w.toggleMaximize())}>
        {max ? (
          <svg viewBox="0 0 16 16" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="1.2"><rect x="2.5" y="4.5" width="9" height="9" rx="1" /><path d="M5 4.5V3.5a1 1 0 0 1 1-1h6.5a1 1 0 0 1 1 1V10a1 1 0 0 1-1 1h-1" /></svg>
        ) : <Square className="size-3.5" strokeWidth={1.5} />}
      </button>
      <button type="button" title={t("win.close")} aria-label={t("win.close")} className={cn(btn, "hover:bg-[#c42b1c] hover:text-white")} onClick={() => void getWin().then((w) => w.close())}>
        <X className="size-[18px]" strokeWidth={1.5} />
      </button>
    </div>
  );
}

/** Slim title bar for the side / dock / focus layouts. */
export function TitleBar() {
  if (!useTitleBar()) return null;
  return (
    <div data-tauri-drag-region dir="ltr" className="relative z-50 flex h-8 shrink-0 select-none items-center bg-sidebar ps-3 text-sidebar-muted">
      <span data-tauri-drag-region className="pointer-events-none flex items-center gap-2 text-[12px]">
        <img src="/icon.svg" alt="" className="size-4 rounded-[4px]" onError={(e) => { e.currentTarget.style.display = "none"; }} />
        <b className="font-display text-[12.5px] font-bold text-sidebar-strong">UniOMR</b>
        <span dir="ltr" className="tabular opacity-70">v{__APP_VERSION__}</span>
      </span>
      <div data-tauri-drag-region className="h-full flex-1" />
      <WindowControls />
    </div>
  );
}
