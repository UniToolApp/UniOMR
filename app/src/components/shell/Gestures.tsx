import { ArrowLeft, ArrowRight, Keyboard } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Dialog } from "@/components/ui/dialog";
import { useI18n, type TKey } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/** Two-finger swipe on a touchpad goes back / forward between pages. A round
 *  arrow follows the fingers in from the edge and fills; past the threshold
 *  the page changes. Ignored over anything that scrolls sideways itself. */
export function SwipeNavigation() {
  const { lang } = useI18n();
  const [pull, setPull] = useState(0); // -1 .. 1 (negative: back)
  const acc = useRef(0);
  const idle = useRef<number>(0);
  const fired = useRef(false);
  useEffect(() => {
    const rtl = lang === "ar";
    const scrollsSideways = (el: Element | null, dx: number) => {
      for (let n = el as HTMLElement | null; n && n !== document.body; n = n.parentElement) {
        const cs = getComputedStyle(n);
        if (/(auto|scroll)/.test(cs.overflowX) && n.scrollWidth > n.clientWidth + 1) {
          const max = n.scrollWidth - n.clientWidth;
          const pos = Math.abs(n.scrollLeft);
          if ((dx > 0 && pos < max - 1) || (dx < 0 && pos > 1)) return true;
        }
      }
      return false;
    };
    const wheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaX) < Math.abs(e.deltaY) * 1.5 || e.ctrlKey) return;
      if (scrollsSideways(e.target as Element, e.deltaX)) return;
      window.clearTimeout(idle.current);
      if (!fired.current) {
        acc.current = Math.max(-220, Math.min(220, acc.current + e.deltaX));
        // Fingers moving right (deltaX < 0) mean "back" in a left-to-right UI.
        const back = rtl ? acc.current > 0 : acc.current < 0;
        const p = Math.min(1, Math.abs(acc.current) / 160);
        setPull(back ? -p : p);
        if (p >= 1) {
          fired.current = true;
          if (back) history.back(); else history.forward();
        }
      }
      idle.current = window.setTimeout(() => { acc.current = 0; fired.current = false; setPull(0); }, 180);
    };
    window.addEventListener("wheel", wheel, { passive: true });
    return () => window.removeEventListener("wheel", wheel);
  }, [lang]);
  if (!pull) return null;
  const back = pull < 0;
  const p = Math.abs(pull);
  const rtl = lang === "ar";
  const left = back !== rtl; // back arrow on the left edge in LTR, the right in RTL
  const Icon = left ? ArrowLeft : ArrowRight;
  return (
    <div className={cn("pointer-events-none fixed top-1/2 z-[150] -translate-y-1/2", left ? "left-0" : "right-0")}
      style={{ transform: `translate(${(left ? 1 : -1) * (p * 56 - 40)}px, -50%)` }}>
      <div className={cn("flex size-12 items-center justify-center rounded-full shadow-xl transition-colors duration-150", p >= 1 ? "bg-accent text-accent-fg" : "bg-surface text-fg")}
        style={{ background: p < 1 ? `conic-gradient(var(--accent) ${p * 100}%, var(--surface) 0)` : undefined }}>
        <span className="flex size-10 items-center justify-center rounded-full bg-surface"><Icon className={cn("size-5", p >= 1 && "text-accent")} /></span>
      </div>
    </div>
  );
}

const SHORTCUTS: { group: TKey; items: { keys: string[]; label: TKey }[] }[] = [
  { group: "kb.general", items: [
    { keys: ["Ctrl", "K"], label: "kb.search" }, { keys: ["?"], label: "kb.help" }, { keys: ["F11"], label: "kb.focus" },
    { keys: ["Esc"], label: "kb.escape" }, { keys: ["Ctrl", "+"], label: "kb.zoomIn" }, { keys: ["Ctrl", "−"], label: "kb.zoomOut" },
    { keys: ["Ctrl", "0"], label: "kb.zoomReset" },
  ] },
  { group: "kb.navigation", items: [
    { keys: ["⟵⟶"], label: "kb.swipe" }, { keys: ["Hold"], label: "kb.hold" }, { keys: ["Right-click"], label: "kb.context" },
    { keys: ["Alt", "←"], label: "kb.back" }, { keys: ["Alt", "→"], label: "kb.forward" },
  ] },
  { group: "kb.grid", items: [
    { keys: ["A", "–", "E"], label: "kb.letter" }, { keys: ["Shift", "A–E"], label: "kb.addLetter" }, { keys: ["Enter"], label: "kb.nextError" },
    { keys: ["Shift", "Enter"], label: "kb.prevError" }, { keys: ["↑", "↓", "←", "→"], label: "kb.move" }, { keys: ["Space"], label: "kb.blank" },
  ] },
  { group: "kb.designer", items: [
    { keys: ["Ctrl", "A"], label: "kb.selectAll" }, { keys: ["Ctrl", "Z"], label: "kb.undo" }, { keys: ["Ctrl", "Y"], label: "kb.redo" }, { keys: ["Ctrl", "C"], label: "kb.copy" },
    { keys: ["Ctrl", "V"], label: "kb.paste" }, { keys: ["Ctrl", "D"], label: "kb.duplicate" }, { keys: ["Delete"], label: "kb.delete" },
    { keys: ["↑", "↓", "←", "→"], label: "kb.nudge" }, { keys: ["Ctrl", "Wheel"], label: "kb.zoom" },
  ] },
];

/** "?" opens a panel of every keyboard shortcut and gesture. */
export function ShortcutsPanel() {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.closest("input, textarea, select, [contenteditable=true]")) return;
      if (e.key === "?" || (e.key === "/" && e.shiftKey)) { e.preventDefault(); setOpen((v) => !v); }
      if (e.altKey && e.key === "ArrowLeft") history.back();
      if (e.altKey && e.key === "ArrowRight") history.forward();
    };
    const show = () => setOpen(true);
    window.addEventListener("keydown", key);
    window.addEventListener("uniomr:shortcuts", show);
    return () => { window.removeEventListener("keydown", key); window.removeEventListener("uniomr:shortcuts", show); };
  }, []);
  let n = 0;
  const keyName = (k: string) => ({ Hold: t("kbk.hold"), "Right-click": t("kbk.right"), Wheel: t("kbk.wheel"), Space: t("kbk.space") } as Record<string, string>)[k] ?? k;
  return (
    <Dialog open={open} onClose={() => setOpen(false)} title={<span className="flex items-center gap-2"><Keyboard className="size-5 text-accent" />{t("kb.title")}</span>} className="w-[min(94vw,820px)]">
      <div className="grid gap-6 md:grid-cols-2">
        {SHORTCUTS.map((g) => (
          <div key={g.group}>
            <div className="mb-2 text-[12px] font-semibold uppercase tracking-wide text-muted">{t(g.group)}</div>
            <ul className="flex flex-col gap-1.5">
              {g.items.map((it) => (
                <li key={it.label} className="u-fade flex items-center justify-between gap-3 text-[13px]" style={{ animationDelay: `${Math.min(n++, 24) * 22}ms` }}>
                  <span>{t(it.label)}</span>
                  <span dir="ltr" className="flex shrink-0 gap-1">
                    {it.keys.map((k, i) => <kbd key={i} className="min-w-6 rounded-md border border-border border-b-2 bg-surface-2 px-1.5 py-0.5 text-center text-[11.5px] font-semibold">{keyName(k)}</kbd>)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </Dialog>
  );
}

/** Shows the new text size for a moment after Ctrl + / Ctrl −. */
export function ZoomIndicator() {
  const [z, setZ] = useState<number | null>(null);
  useEffect(() => {
    let h = 0;
    const on = (e: Event) => {
      setZ((e as CustomEvent<number>).detail);
      window.clearTimeout(h);
      h = window.setTimeout(() => setZ(null), 1100);
    };
    window.addEventListener("uniomr:zoom", on);
    return () => { window.removeEventListener("uniomr:zoom", on); window.clearTimeout(h); };
  }, []);
  if (z == null) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 top-6 z-[160] flex justify-center">
      <span key={z} className="u-pop tabular rounded-full bg-fg/85 px-4 py-1.5 text-[14px] font-semibold text-canvas shadow-xl" dir="ltr">{Math.round(z * 100)}%</span>
    </div>
  );
}
