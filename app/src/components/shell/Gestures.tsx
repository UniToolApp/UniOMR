import { ArrowLeft, ArrowRight, Keyboard, Pencil, RotateCcw, Sparkles, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useRoute } from "@/lib/router";
import { ACTIONS, bindingOf, comboOf, conflicts, isCustom, parts, resetAllBindings, scopeOf, setBinding, targetOf, useBindings, type ShortcutAction } from "@/lib/shortcuts";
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

/** "?" opens a panel of every keyboard shortcut and gesture: this page's
 *  actions first, then the ones that work everywhere. Every action can be
 *  given the user's own keys (one combination or two keys in a row). */
export function ShortcutsPanel() {
  const { t } = useI18n();
  const route = useRoute();
  const scope = scopeOf(route);
  const custom = useBindings();
  const [open, setOpen] = useState(false);
  const [recording, setRecording] = useState<string | null>(null);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.closest("input, textarea, select, [contenteditable=true]")) return;
      if (recording) return;
      if (e.key === "?" || (e.code === "Slash" && e.shiftKey)) { e.preventDefault(); setOpen((v) => !v); }
      if (e.altKey && e.key === "ArrowLeft") history.back();
      if (e.altKey && e.key === "ArrowRight") history.forward();
    };
    const show = () => setOpen(true);
    window.addEventListener("keydown", key);
    window.addEventListener("uniomr:shortcuts", show);
    return () => { window.removeEventListener("keydown", key); window.removeEventListener("uniomr:shortcuts", show); };
  }, [recording]);
  let n = 0;
  const keyName = (k: string) => ({ Hold: t("kbk.hold"), "Right-click": t("kbk.right"), Wheel: t("kbk.wheel"), Space: t("kbk.space") } as Record<string, string>)[k] ?? k;
  const page = ACTIONS.filter((a) => scope && a.scope === scope);
  const global = ACTIONS.filter((a) => a.scope === "global");
  const anyCustom = Object.keys(custom).length > 0;
  const row = (a: ShortcutAction) => <ActionRow key={a.id} a={a} custom={custom} recording={recording === a.id} onRecord={(v) => setRecording(v ? a.id : null)} delay={Math.min(n++, 24) * 22} />;
  return (
    <Dialog open={open} onClose={() => { setOpen(false); setRecording(null); }} title={<span className="flex items-center gap-2"><Keyboard className="size-5 text-accent" />{t("kb.title")}</span>} className="w-[min(94vw,880px)]"
      footer={<>
        <span className="me-auto text-[12px] text-muted">{t("sk.altHint")}</span>
        {anyCustom && <Button variant="ghost" onClick={resetAllBindings}><RotateCcw />{t("sk.resetAll")}</Button>}
      </>}>
      <div className="grid gap-6 md:grid-cols-2">
        {page.length > 0 && (
          <div className="md:col-span-2 rounded-lg border border-accent/30 bg-accent-soft/40 p-3">
            <div className="mb-2 flex items-center gap-2 text-[12px] font-semibold uppercase tracking-wide text-accent-strong"><Sparkles className="size-3.5" />{t("sk.thisPage")}</div>
            <ul className="grid gap-x-6 gap-y-1 md:grid-cols-2">{page.map(row)}</ul>
          </div>
        )}
        <div>
          <div className="mb-2 text-[12px] font-semibold uppercase tracking-wide text-muted">{t("sk.everywhere")}</div>
          <ul className="flex flex-col gap-1">{global.map(row)}</ul>
        </div>
        {SHORTCUTS.map((g) => (
          <div key={g.group}>
            <div className="mb-2 text-[12px] font-semibold uppercase tracking-wide text-muted">{t(g.group)}</div>
            <ul className="flex flex-col gap-1.5">
              {g.items.map((it) => (
                <li key={it.label} className="u-fade flex items-center justify-between gap-3 text-[13px]" style={{ animationDelay: `${Math.min(n++, 24) * 22}ms` }}>
                  <span>{t(it.label)}</span>
                  <span dir="ltr" className="flex shrink-0 gap-1">
                    {it.keys.map((k, i) => <Kbd key={i}>{keyName(k)}</Kbd>)}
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

export function Kbd({ children, className }: { children: React.ReactNode; className?: string }) {
  return <kbd className={cn("min-w-6 rounded-md border border-border border-b-2 bg-surface-2 px-1.5 py-0.5 text-center text-[11.5px] font-semibold", className)}>{children}</kbd>;
}

export function KeysView({ keys, className }: { keys: string; className?: string }) {
  const { t } = useI18n();
  if (!keys) return <span className="text-[12px] text-muted">{t("sk.none")}</span>;
  return (
    <span dir="ltr" className="flex shrink-0 items-center gap-1">
      {parts(keys).map((p, i) => (
        <span key={i} className="flex items-center gap-1">
          {i > 0 && <span className="text-[10.5px] text-muted">{t("sk.then")}</span>}
          {p.map((k, j) => <Kbd key={j} className={className}>{k}</Kbd>)}
        </span>
      ))}
    </span>
  );
}

function ActionRow({ a, custom, recording, onRecord, delay }: { a: ShortcutAction; custom: Record<string, string>; recording: boolean; onRecord: (v: boolean) => void; delay: number }) {
  const { t } = useI18n();
  const keys = bindingOf(a.id, custom);
  const [draft, setDraft] = useState<string>("");
  useEffect(() => {
    if (!recording) { setDraft(""); return; }
    let first: string | null = null;
    let timer = 0;
    const save = (k: string) => {
      for (const c of conflicts(a.id, k)) setBinding(c.id, "");
      setBinding(a.id, k);
      onRecord(false);
    };
    const down = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape" && !first) { onRecord(false); return; }
      const c = comboOf(e);
      if (!c) return;
      window.clearTimeout(timer);
      if (first) { save(`${first} ${c}`); return; }
      if (/^(Ctrl|Alt)\+/.test(c)) { save(c); return; }
      first = c;
      setDraft(c);
      // A second key within a moment makes a two-key sequence.
      timer = window.setTimeout(() => save(c), 900);
    };
    window.addEventListener("keydown", down, true);
    return () => { window.removeEventListener("keydown", down, true); window.clearTimeout(timer); };
  }, [recording, a.id, onRecord]);
  const clash = !recording && keys ? conflicts(a.id, keys, custom) : [];
  return (
    <li className="u-fade group flex min-h-8 items-center justify-between gap-3 rounded-md px-1.5 text-[13px] hover:bg-surface-2/70" style={{ animationDelay: `${delay}ms` }}>
      <span className="min-w-0 truncate">{t(a.label)}{clash.length > 0 && <span className="ms-1.5 text-[11px] text-warning">({t("sk.clash", { name: t(clash[0].label) })})</span>}</span>
      <span className="flex shrink-0 items-center gap-1.5">
        {recording ? (
          <span className="u-pop flex items-center gap-1.5 rounded-md border border-accent bg-accent-soft px-2 py-0.5 text-[12px] text-accent-strong">
            <span className="size-1.5 animate-pulse rounded-full bg-accent" />{draft ? <KeysView keys={draft} /> : t("sk.press")}
          </span>
        ) : <KeysView keys={keys} />}
        <button type="button" title={t("sk.edit")} aria-label={t("sk.edit")} onClick={() => onRecord(!recording)}
          className={cn("rounded p-1 text-muted transition-opacity hover:bg-surface hover:text-fg", recording ? "opacity-100" : "opacity-0 group-hover:opacity-100 focus:opacity-100")}>
          {recording ? <X className="size-3.5" /> : <Pencil className="size-3.5" />}
        </button>
        {isCustom(a.id) && !recording && (
          <button type="button" title={t("sk.reset")} aria-label={t("sk.reset")} onClick={() => setBinding(a.id, null)} className="rounded p-1 text-muted hover:bg-surface hover:text-fg"><RotateCcw className="size-3.5" /></button>
        )}
      </span>
    </li>
  );
}

/** Hold Alt: every button with a shortcut shows its keys on top of it. */
export function ShortcutReveal() {
  const route = useRoute();
  const scope = scopeOf(route);
  const custom = useBindings();
  const [on, setOn] = useState(false);
  const [, force] = useState(0);
  useEffect(() => {
    let timer = 0;
    const down = (e: KeyboardEvent) => {
      if (e.key === "Alt" && !e.repeat) { window.clearTimeout(timer); timer = window.setTimeout(() => setOn(true), 350); }
      else { window.clearTimeout(timer); if (e.key !== "Alt") setOn(false); }
    };
    const up = (e: KeyboardEvent) => { if (e.key === "Alt") { window.clearTimeout(timer); setOn(false); } };
    const blur = () => { window.clearTimeout(timer); setOn(false); };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => { window.removeEventListener("keydown", down); window.removeEventListener("keyup", up); window.removeEventListener("blur", blur); };
  }, []);
  useEffect(() => {
    if (!on) return;
    const h = () => force((x) => x + 1);
    window.addEventListener("scroll", h, true);
    return () => window.removeEventListener("scroll", h, true);
  }, [on]);
  if (!on) return null;
  const badges = ACTIONS.filter((a) => a.scope === scope || a.scope === "global").flatMap((a) => {
    const el = targetOf(a.id);
    const keys = bindingOf(a.id, custom);
    if (!el || !keys) return [];
    const r = el.getBoundingClientRect();
    const rtl = document.documentElement.dir === "rtl";
    return [{ id: a.id, keys, x: rtl ? r.left + 4 : r.right - 4, y: r.top - 2 }];
  });
  return (
    <div className="pointer-events-none fixed inset-0 z-[170]" data-reveal>
      <div className="absolute inset-0 bg-black/10" />
      {badges.map((b, i) => (
        <span key={b.id} className="u-pop absolute -translate-x-1/2 -translate-y-1/2 rounded-lg bg-accent px-1 py-0.5 shadow-lg ring-2 ring-surface" style={{ left: b.x, top: b.y, animationDelay: `${i * 25}ms` }}>
          <KeysView keys={b.keys} className="min-w-5 border-accent-strong/40 bg-surface px-1 text-[11px] text-fg" />
        </span>
      ))}
      <div className="u-fade-up absolute inset-x-0 bottom-6 flex justify-center">
        <span className="rounded-full bg-fg/85 px-4 py-1.5 text-[12.5px] text-canvas shadow-xl"><RevealHint /></span>
      </div>
    </div>
  );
}
function RevealHint() { const { t } = useI18n(); return <>{t("sk.revealHint")}</>; }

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
