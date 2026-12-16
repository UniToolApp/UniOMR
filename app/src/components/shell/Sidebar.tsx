import {
  BarChart3, Building2, ClipboardList, FileText, LayoutDashboard, LayoutTemplate, ArrowDownCircle, Moon, PenTool,
  RefreshCw, ScanLine, Search, Settings, Sun, Pin, ChevronsLeft, Minimize2, Check, Hand, Minus, Plus,
} from "lucide-react";
import { calmMotion, liteMode } from "@/lib/perf";
import { offsetWithin, useArrangeDrag, useExitArrange, useFlip, useLongPress } from "@/lib/arrange";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentType, type PointerEvent as RPointerEvent } from "react";
import { api } from "@/lib/engine";
import { useI18n, type TKey } from "@/lib/i18n";
import { NAV_WIDTH, useNavPrefs, type NavPrefs } from "@/lib/navprefs";
import { useAvailableUpdate } from "@/lib/updates";
import { cn } from "@/lib/utils";
import { customTitleBar, useTitleBar, WindowControls } from "./WindowControls";
import { useTheme } from "@/lib/theme";

export interface NavItem { key: string; label: TKey; icon: ComponentType<{ className?: string }>; phase?: number }

export const NAV: { group: TKey; items: NavItem[] }[] = [
  {
    group: "nav.group.setup",
    items: [
      { key: "dashboard", label: "nav.dashboard", icon: LayoutDashboard },
      { key: "profile", label: "nav.profile", icon: Building2 },
      { key: "designer", label: "nav.designer", icon: PenTool },
      { key: "templates", label: "nav.templates", icon: LayoutTemplate },
    ],
  },
  {
    group: "nav.group.exams",
    items: [
      { key: "exams", label: "nav.exams", icon: ClipboardList },
      { key: "scan", label: "nav.scan", icon: ScanLine },
      { key: "results", label: "nav.results", icon: BarChart3 },
      { key: "reports", label: "nav.reports", icon: FileText },
    ],
  },
  { group: "nav.group.system", items: [{ key: "settings", label: "nav.settings", icon: Settings }, { key: "updates", label: "nav.updates", icon: RefreshCw }] },
];

/** Pages that cannot be hidden from the navigation. */
export const NAV_LOCKED = ["dashboard", "settings"];

/** The groups in the user's order, without the hidden pages. */
export function orderedNav(prefs: NavPrefs, includeHidden = false) {
  return NAV.map((g) => {
    const order = prefs.order[g.group] ?? [];
    const items = [...g.items].sort((a, b) => {
      const ia = order.indexOf(a.key), ib = order.indexOf(b.key);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    });
    return { ...g, items: includeHidden ? items : items.filter((i) => !prefs.hidden.includes(i.key)) };
  }).filter((g) => g.items.length);
}

// --------------------------------------------------------------- live badges

/** Papers waiting for review, refreshed every few seconds. */
function useBadges() {
  const [b, setB] = useState<{ review: number; failed: number } | null>(null);
  useEffect(() => {
    let alive = true;
    const tick = () => api.navBadges().then((x) => alive && setB(x)).catch(() => {});
    tick();
    const h = window.setInterval(tick, 8000);
    window.addEventListener("uniomr:badges", tick);
    return () => { alive = false; window.clearInterval(h); window.removeEventListener("uniomr:badges", tick); };
  }, []);
  return b;
}

function Badge({ n, mini }: { n: number; mini?: boolean }) {
  if (!n) return null;
  return (
    <span key={n} className={cn("u-badge-pulse tabular inline-flex min-w-[18px] items-center justify-center rounded-full bg-warning px-1.5 text-[10.5px] font-bold leading-[18px] text-black",
      mini && "absolute -top-1 end-0.5 min-w-[16px] px-1 text-[9.5px] leading-4")}>{n > 99 ? "99+" : n}</span>
  );
}

/** The last exam opened, pinned in the navigation. */
function usePinned() {
  const { prefs, lastExam } = useNavPrefs();
  const [name, setName] = useState<string | null>(null);
  useEffect(() => {
    if (!prefs.pinLast || !lastExam) return setName(null);
    let alive = true;
    api.exams.list().then((xs) => alive && setName(xs.find((e) => e.id === lastExam)?.name ?? null)).catch(() => {});
    return () => { alive = false; };
  }, [prefs.pinLast, lastExam]);
  return lastExam && name ? { id: lastExam, name } : null;
}

// --------------------------------------------------------------- arranging

/** Long-press any page to arrange the navigation: icons jiggle, drag one
 *  over its neighbours to move it, the small button hides / shows it, and
 *  "Done", Escape or a click outside ends it. */
function useNavArrange(ref: React.RefObject<HTMLElement | null>) {
  const { t } = useI18n();
  const { prefs, set, editing, setEditing } = useNavPrefs();
  const latest = useRef(prefs);
  latest.current = prefs;
  const onMove = useCallback((group: string, from: string, to: string) => {
    const p = latest.current;
    const keys = orderedNav(p, true).find((g) => g.group === group)?.items.map((i) => i.key) ?? [];
    const a = keys.indexOf(from), b = keys.indexOf(to);
    if (a < 0 || b < 0) return;
    keys.splice(b, 0, keys.splice(a, 1)[0]);
    set({ order: { ...p.order, [group]: keys } }, false);
  }, [set]);
  const drag = useArrangeDrag(onMove);
  const lp = useLongPress(useCallback((el: HTMLElement) => {
    setEditing(true);
    const [g, k] = (el.dataset.arrange ?? "").split(":");
    if (g && k) drag.start(g, k);
  }, [setEditing, drag]));
  const groups = useMemo(() => orderedNav(prefs, editing), [prefs, editing]);
  useFlip(ref, drag.dragKey, groups.map((g) => g.items.map((i) => i.key).join(",")).join("|"));
  useExitArrange(editing, ref, useCallback(() => setEditing(false), [setEditing]));
  const bind = (group: string, key: string) => ({
    "data-arrange": `${group}:${key}`,
    draggable: false,
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      if (editing) { e.preventDefault(); drag.start(group, key); } else lp.onPointerDown(e);
    },
    onClickCapture: (e: React.MouseEvent) => { if (editing || lp.consumed()) { e.preventDefault(); e.stopPropagation(); } },
  });
  const look = (key: string, i: number) => cn("u-press-ring", editing && (drag.dragKey === key ? "z-10 scale-[1.06] shadow-xl ring-2 ring-accent-on-dark/60" : i % 2 ? "u-jiggle-b" : "u-jiggle"),
    editing && prefs.hidden.includes(key) && "opacity-40");
  const ctrl = (key: string, className?: string) => {
    if (!editing || NAV_LOCKED.includes(key)) return null;
    const hidden = prefs.hidden.includes(key);
    return (
      <button type="button" title={t(hidden ? "nav.show" : "nav.hide")} data-arrange-keep
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => { e.preventDefault(); e.stopPropagation(); set({ hidden: hidden ? prefs.hidden.filter((k) => k !== key) : [...prefs.hidden, key] }, false); }}
        className={cn("u-pop absolute -top-1.5 z-20 flex size-[18px] items-center justify-center rounded-full text-sidebar-strong shadow ring-2 ring-sidebar",
          hidden ? "bg-success" : "bg-danger", className ?? "-start-1.5")}>
        {hidden ? <Plus className="size-3" strokeWidth={3} /> : <Minus className="size-3" strokeWidth={3} />}
      </button>
    );
  };
  const done = editing ? (
    <button type="button" data-arrange-keep onClick={() => setEditing(false)}
      className="u-pop u-press flex items-center gap-1.5 rounded-full bg-accent px-3 py-1 text-[12px] font-semibold text-accent-fg shadow-lg">
      <Check className="size-3.5" />{t("nav.done")}
    </button>
  ) : null;
  return { editing, groups, bind, look, ctrl, done };
}

/** One-time hint: long-press to arrange. */
/** The active-page highlight stretches toward where it is heading while it
 *  glides there, then settles back like a drop of ink. */
function jelly(el: HTMLElement | null, dir: "up" | "down" | "left" | "right") {
  if (!el || calmMotion() || !el.animate) return;
  const v = dir === "up" || dir === "down";
  const origin = { up: "50% 100%", down: "50% 0%", left: "100% 50%", right: "0% 50%" }[dir];
  const s = (k: number) => (v ? `scaleY(${k})` : `scaleX(${k})`);
  el.animate([{ transform: s(1), transformOrigin: origin }, { transform: s(1.28), transformOrigin: origin, offset: 0.35 },
    { transform: s(0.94), transformOrigin: origin, offset: 0.75 }, { transform: s(1), transformOrigin: origin }],
  { duration: 420, easing: "ease-out" });
}

function ArrangeHint() {
  const { t } = useI18n();
  const [show, setShow] = useState(false);
  useEffect(() => {
    let seen = "1";
    try { seen = localStorage.getItem("uniomr.navHint") ?? ""; } catch { /* ignore */ }
    if (seen) return;
    const h = window.setTimeout(() => setShow(true), 2500);
    return () => window.clearTimeout(h);
  }, []);
  if (!show) return null;
  const close = () => { setShow(false); try { localStorage.setItem("uniomr.navHint", "1"); } catch { /* ignore */ } };
  return (
    <div className="u-rise fixed bottom-6 start-1/2 z-50 flex -translate-x-1/2 items-center gap-3 rounded-2xl border border-border bg-surface/95 px-4 py-3 text-[13px] shadow-2xl backdrop-blur rtl:translate-x-1/2">
      <span className="flex size-8 items-center justify-center rounded-full bg-accent-soft text-accent-strong"><Hand className="size-4" /></span>
      <span>{t("nav.hint")}</span>
      <button type="button" onClick={close} className="u-press rounded-lg bg-accent px-3 py-1 text-[12px] font-semibold text-accent-fg">{t("nav.hintOk")}</button>
    </div>
  );
}

// --------------------------------------------------------------- the switch

export function Sidebar({ active }: { active: string }) {
  const { prefs, focus, editing } = useNavPrefs();
  if (focus) return null;
  const auto = prefs.size === "auto" && !editing;
  const bar = prefs.position === "top" ? <AutoHide edge="top" enabled={auto}><TopBar active={active} /></AutoHide>
    : prefs.position === "bottom" ? <AutoHide edge="bottom" enabled={auto}><Dock active={active} /></AutoHide>
      : <AutoHide edge={prefs.position} enabled={auto}><VerticalBar active={active} /></AutoHide>;
  return <>{bar}<ArrangeHint /></>;
}

/** "Hide automatically": the bar waits off-screen and slides in when the
 *  pointer reaches its edge (a thin accent line shows where). */
function AutoHide({ edge, enabled, children }: { edge: "start" | "end" | "top" | "bottom"; enabled: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  if (!enabled) return <>{children}</>;
  const show = () => { window.clearTimeout(timer.current); setOpen(true); };
  const hide = () => { window.clearTimeout(timer.current); timer.current = window.setTimeout(() => setOpen(false), 380); };
  const vertical = edge === "start" || edge === "end";
  const hidden = vertical ? (edge === "start" ? "u-hide-start" : "u-hide-end") : edge === "top" ? "-translate-y-[110%]" : "translate-y-[130%]";
  return (
    <>
      <div aria-hidden onPointerEnter={show}
        className={cn("fixed z-40", vertical ? "inset-y-0 w-2" : "inset-x-0 h-2", edge === "start" && "start-0", edge === "end" && "end-0", edge === "top" && "top-0", edge === "bottom" && "bottom-0")}>
        <span className={cn("absolute rounded-full bg-accent/60 transition-opacity duration-300", open ? "opacity-0" : "opacity-100",
          vertical ? "inset-y-1/3 w-[3px]" : "inset-x-1/3 h-[3px]", edge === "start" && "start-0", edge === "end" && "end-0", edge === "top" && "top-0", edge === "bottom" && "bottom-0")} />
      </div>
      <div onPointerEnter={show} onPointerLeave={hide}
        className={cn("fixed z-50 transition-transform duration-[420ms] ease-[var(--ease-out)]", vertical ? "inset-y-0 flex" : "inset-x-0",
          edge === "start" && "start-0", edge === "end" && "end-0", edge === "top" && "top-0", edge === "bottom" && "bottom-0",
          open ? "translate-x-0 translate-y-0 shadow-2xl" : hidden)}>
        {children}
      </div>
    </>
  );
}

// --------------------------------------------------------------- vertical bar

function VerticalBar({ active }: { active: string }) {
  const { t } = useI18n();
  const { prefs, set, setFocus } = useNavPrefs();
  const update = useAvailableUpdate();
  const badges = useBadges();
  const pinned = usePinned();
  const mini = prefs.size === "mini";
  const [drag, setDrag] = useState<number | null>(null);
  const width = drag ?? (mini ? NAV_WIDTH.mini : prefs.width);

  // The highlight glides to the open page.
  const navRef = useRef<HTMLElement>(null);
  const arr = useNavArrange(navRef);
  const groups = arr.groups;
  const [pill, setPill] = useState<{ top: number; height: number } | null>(null);
  const pillRef = useRef<HTMLSpanElement>(null);
  const first = useRef(true);
  useLayoutEffect(() => {
    const place = () => {
      const nav = navRef.current;
      const el = nav?.querySelector<HTMLElement>('a[aria-current="page"]');
      if (!nav || !el) return setPill(null);
      const o = offsetWithin(el, nav);
      setPill((prev) => {
        if (prev && !first.current && Math.abs(prev.top - o.y) > 4) jelly(pillRef.current, o.y > prev.top ? "down" : "up");
        return { top: o.y, height: o.h };
      });
    };
    place();
    // The highlight jumps into place until the fonts are in, then glides.
    let tm = 0;
    void (document.fonts?.ready ?? Promise.resolve()).then(() => { tm = window.setTimeout(() => { first.current = false; }, 120); });
    const ro = new ResizeObserver(place);
    if (navRef.current) {
      ro.observe(navRef.current);
      navRef.current.querySelectorAll("li").forEach((li) => ro.observe(li));
    }
    void document.fonts?.ready.then(place);
    window.addEventListener("resize", place);
    return () => { window.clearTimeout(tm); ro.disconnect(); window.removeEventListener("resize", place); };
  }, [active, update, mini, groups, pinned?.id]);

  // Drag the inner edge to resize; below the snap width it becomes icons-only.
  const asideRef = useRef<HTMLElement>(null);
  const onResize = (e: RPointerEvent) => {
    e.preventDefault();
    const aside = asideRef.current!;
    const r = aside.getBoundingClientRect();
    const edgeOnRight = Math.abs(e.clientX - r.right) < Math.abs(e.clientX - r.left);
    const x0 = e.clientX, w0 = r.width;
    let last = w0;
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - x0;
      last = Math.max(NAV_WIDTH.mini, Math.min(NAV_WIDTH.max, w0 + (edgeOnRight ? dx : -dx)));
      setDrag(last);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setDrag(null);
      if (last < NAV_WIDTH.snap) set({ size: "mini" }, false);
      else set({ size: prefs.size === "auto" ? "auto" : "full", width: Math.max(NAV_WIDTH.min, Math.round(last)) }, false);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const item = (key: string, href: string, label: string, Icon: ComponentType<{ className?: string }>, isActive: boolean, badge = 0, pin = false, group = "", i = 0) => (
    <li key={key} className="relative" {...(group ? { "data-flip": key } : {})}>
      {group && arr.ctrl(key)}
      <a href={href} data-tour={key} aria-current={isActive ? "page" : undefined} title={mini ? label : undefined}
        {...(group ? arr.bind(group, key) : {})}
        className={cn("group relative flex items-center gap-3 rounded-md py-2 text-[13.5px] transition-colors focus-visible:outline-2 focus-visible:outline-accent-on-dark",
          group && arr.look(key, i),
          mini ? "justify-center px-0" : "px-3",
          isActive ? "font-semibold text-sidebar-strong" : "text-sidebar-fg hover:bg-sidebar-2/50 hover:text-sidebar-strong")}>
        {!mini && (
          <span aria-hidden className={cn("size-[11px] shrink-0 rounded-full border-[1.5px] transition-[background-color,border-color,transform] duration-300", isActive && "scale-110",
            pin ? "border-warning/80" : isActive ? "border-accent-on-dark bg-accent-on-dark" : "border-sidebar-muted/70 group-hover:border-sidebar-fg")} />
        )}
        {!mini && <span className="u-nav-label flex-1 truncate" dir="auto">{label}</span>}
        {!mini && <Badge n={badge} />}
        <span className="relative">
          <Icon className={cn("shrink-0", mini ? "size-[18px]" : "size-4", isActive ? "text-accent-on-dark" : pin ? "text-warning" : "text-sidebar-muted group-hover:text-sidebar-fg")} />
          {mini && <Badge n={badge} mini />}
        </span>
      </a>
    </li>
  );

  return (
    <aside ref={asideRef} style={{ width, viewTransitionName: `nav-${prefs.position}` } as React.CSSProperties}
      className={cn("relative flex h-full shrink-0 flex-col bg-sidebar text-sidebar-fg", drag == null && "transition-[width] duration-300 ease-[var(--ease-out)]")}>
      <div className={cn("flex items-center gap-3 pb-5 pt-6", mini ? "justify-center px-2" : "px-5")}>
        {mini ? <div className="font-display text-[19px] font-bold text-sidebar-strong" title="UniOMR">U</div> : (
          <div className="u-nav-label leading-tight">
            <div className="font-display text-[19px] font-bold tracking-tight text-sidebar-strong">UniOMR</div>
            <div className="text-[11.5px] text-sidebar-muted">{t("app.tagline")}</div>
          </div>
        )}
      </div>
      <button type="button" onClick={() => window.dispatchEvent(new Event("uniomr:palette"))} title={mini ? t("pal.button") : undefined}
        className={cn("u-press mb-1 flex items-center gap-2.5 rounded-md border border-white/[0.07] bg-sidebar-2/60 py-2 text-[12.5px] text-sidebar-muted hover:border-white/15 hover:text-sidebar-fg",
          mini ? "mx-2 justify-center px-0" : "mx-3 px-3")}>
        <Search className="size-3.5" />
        {!mini && <><span className="u-nav-label flex-1 text-start">{t("pal.button")}</span>
          <kbd dir="ltr" className="rounded border border-white/10 px-1.5 text-[10px] font-sans">Ctrl K</kbd></>}
      </button>
      <nav ref={navRef} className={cn("relative flex-1 overflow-y-auto overflow-x-hidden pb-4", mini ? "px-2" : "px-3")}>
        {pill && (
          <span ref={pillRef} aria-hidden className={cn("pointer-events-none absolute rounded-md bg-sidebar-2", mini ? "inset-x-2" : "inset-x-3")}
            style={{ top: pill.top, height: pill.height, transition: first.current ? "none" : "top 320ms var(--ease-out), height 320ms var(--ease-out)" }}>
            <span className="absolute inset-y-2 start-0 w-[3px] rounded-full bg-accent-on-dark" />
          </span>
        )}
        {groups.map((g, gi) => (
          <div key={g.group} className="mt-5 first:mt-1">
            {mini ? (gi > 0 && <div className="mx-3 mb-3 border-t border-white/[0.07]" />)
              : <div className="u-nav-label px-3 pb-2 text-[11px] font-semibold tracking-wide text-sidebar-muted">{t(g.group)}</div>}
            <ul className="flex flex-col gap-px">
              {g.items.map((it, i) => item(it.key, `#/${it.key}`, t(it.label), it.icon, active === it.key, it.key === "scan" ? badges?.review ?? 0 : 0, false, g.group, i))}
              {g.group === "nav.group.exams" && pinned && !arr.editing && item("pinned", `#/scan/${pinned.id}`, pinned.name, Pin, false, 0, true)}
            </ul>
          </div>
        ))}
        {arr.done && <div className="sticky bottom-0 mt-3 flex justify-center pb-1">{arr.done}</div>}
      </nav>
      {update && (
        <a href="#/updates" title={mini ? t("upd.banner", { v: update }) : undefined}
          className={cn("mb-3 flex items-center gap-2.5 rounded-md border border-accent-on-dark/40 py-2 text-[12.5px] font-medium text-accent-on-dark hover:bg-sidebar-2",
            mini ? "mx-2 justify-center" : "mx-3 px-3")}>
          <ArrowDownCircle className="size-4 shrink-0" />{!mini && t("upd.banner", { v: update })}
        </a>
      )}
      <div className={cn("relative border-t border-white/5 py-3.5 text-[11.5px] leading-snug text-sidebar-muted", mini ? "flex flex-col items-center gap-2 px-1" : "px-5")}>
        {mini ? (
          <>
            <ThemeToggle inline />
            <button type="button" title={t("nav.expand")} onClick={() => set({ size: "full" })}
              className="u-press flex size-8 items-center justify-center rounded-md hover:bg-sidebar-2 hover:text-sidebar-strong">
              <ChevronsLeft className="size-4 transition-transform duration-500 ltr:rotate-180" />
            </button>
            <div className="tabular text-[9.5px] opacity-70" dir="ltr" title="Designed by Eng. Ali Ahmed Ali">v{__APP_VERSION__}</div>
          </>
        ) : (
          <>
            <div dir="ltr" className="u-nav-label text-start leading-relaxed">
              <div className="text-[10.5px] uppercase tracking-[0.08em] text-sidebar-muted/80">Designed by</div>
              <div className="text-[12.5px] font-semibold text-sidebar-fg">Eng. Ali Ahmed Ali</div>
              <div className="tabular mt-0.5 text-[11px] opacity-70">UniOMR v{__APP_VERSION__}</div>
            </div>
            <div className="absolute right-3 top-1/2 flex -translate-y-1/2 flex-col gap-0.5">
              <ThemeToggle inline />
              <button type="button" title={t("nav.collapse")} onClick={() => set({ size: "mini" })}
                className="u-press flex size-8 items-center justify-center rounded-md hover:bg-sidebar-2 hover:text-sidebar-strong">
                <ChevronsLeft className="size-4 transition-transform duration-500 rtl:rotate-180" />
              </button>
            </div>
          </>
        )}
      </div>
      <button type="button" aria-hidden tabIndex={-1} onDoubleClick={() => setFocus(true)} onPointerDown={onResize}
        title={t("nav.resize")}
        className={cn("group absolute inset-y-0 z-10 w-2 cursor-col-resize", prefs.position === "start" ? "end-[-4px]" : "start-[-4px]")}>
        <span className="absolute inset-y-0 start-1/2 w-[2px] -translate-x-1/2 bg-accent opacity-0 transition-opacity duration-200 group-hover:opacity-60" />
      </button>
    </aside>
  );
}

// --------------------------------------------------------------- top bar

function TopBar({ active }: { active: string }) {
  // The window buttons live here unless the slim title bar shows them.
  const ownControls = customTitleBar() && !useTitleBar();
  const { t, lang } = useI18n();
  const rtl = lang === "ar";
  const { prefs } = useNavPrefs();
  const update = useAvailableUpdate();
  const badges = useBadges();
  const pinned = usePinned();
  const mini = prefs.size === "mini";
  const navRef = useRef<HTMLElement>(null);
  const arr = useNavArrange(navRef);
  const groups = arr.groups;
  // When the window is too narrow for every label, the bar compacts step by
  // step instead of scrolling: 1 = tighter items, 2 = icons only for the
  // system pages (settings, updates) and the pinned exam, 3 = icons only
  // except the open page, 4 = icons only. Labels then show as tooltips.
  const [level, setLevel] = useState(0);
  const headerRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const nav = navRef.current;
    if (nav && level < 4 && nav.scrollWidth > nav.clientWidth + 1) setLevel(level + 1);
  });
  useLayoutEffect(() => { setLevel(0); }, [lang, groups, pinned?.id, mini, arr.editing]);
  useEffect(() => {
    const el = headerRef.current;
    if (!el) return;
    let last = el.clientWidth;
    const ro = new ResizeObserver(() => {
      if (Math.abs(el.clientWidth - last) < 2) return;
      last = el.clientWidth;
      setLevel(0); // try the roomiest layout again; the effect above steps down as needed
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const iconsOnly = (isActive: boolean, group: string) =>
    mini || level >= 4 || (level === 3 && !isActive) || (level === 2 && !isActive && (group === "nav.group.system" || group === ""));
  const [pill, setPill] = useState<{ left: number; width: number } | null>(null);
  const pillRef = useRef<HTMLSpanElement>(null);
  const first = useRef(true);
  useLayoutEffect(() => {
    const place = () => {
      const nav = navRef.current;
      const el = nav?.querySelector<HTMLElement>('a[aria-current="page"]');
      if (!nav || !el) return setPill(null);
      const o = offsetWithin(el, nav);
      setPill((prev) => {
        if (prev && !first.current && Math.abs(prev.left - o.x) > 4) jelly(pillRef.current, o.x > prev.left ? "right" : "left");
        return { left: o.x, width: o.w };
      });
    };
    place();
    // The highlight jumps into place until the fonts are in, then glides.
    let tm = 0;
    void (document.fonts?.ready ?? Promise.resolve()).then(() => { tm = window.setTimeout(() => { first.current = false; }, 120); });
    const ro = new ResizeObserver(place);
    if (navRef.current) ro.observe(navRef.current);
    void document.fonts?.ready.then(place);
    window.addEventListener("resize", place);
    return () => { window.clearTimeout(tm); ro.disconnect(); window.removeEventListener("resize", place); };
  }, [active, mini, groups, pinned?.id, level]);
  const link = (key: string, href: string, label: string, Icon: ComponentType<{ className?: string }>, isActive: boolean, badge = 0, pin = false, group = "", i = 0) => {
    const small = iconsOnly(isActive, group);
    return (
    <span key={key} className="relative" {...(group ? { "data-flip": key } : {})}>
    {group && arr.ctrl(key)}
    <a href={href} data-tour={key} aria-current={isActive ? "page" : undefined} title={small ? label : undefined}
      {...(group ? arr.bind(group, key) : {})}
      className={cn("group relative flex shrink-0 items-center rounded-md py-1.5 transition-colors", group && arr.look(key, i),
        level >= 1 ? "gap-1 px-2 text-[12px]" : "gap-1.5 px-2.5 text-[12.5px]",
        isActive ? "font-semibold text-sidebar-strong" : "text-sidebar-fg hover:text-sidebar-strong")}>
      <span className="relative"><Icon className={cn("size-4", isActive ? "text-accent-on-dark" : pin ? "text-warning" : "text-sidebar-muted group-hover:text-sidebar-fg")} />
        {small && <Badge n={badge} mini />}</span>
      {!small && <span className="max-w-[150px] truncate" dir="auto">{label}</span>}
      {!small && <Badge n={badge} />}
    </a>
    </span>
    );
  };
  return (
    <header ref={headerRef} data-tauri-drag-region style={{ viewTransitionName: "nav-top" } as React.CSSProperties}
      className={cn("relative flex h-14 w-full shrink-0 select-none items-center bg-sidebar text-sidebar-fg", level >= 1 ? "gap-2" : "gap-3",
        !ownControls ? "px-4" : rtl ? "ps-0 pe-4" : "ps-4 pe-0")}>
      {/* Window buttons always sit on the right edge, as in Windows. */}
      {ownControls && rtl && <><WindowControls /><span className="h-6 w-px shrink-0 bg-white/10" /></>}
      <div data-tauri-drag-region className="shrink-0 font-display text-[18px] font-bold tracking-tight text-sidebar-strong">UniOMR</div>
      <nav data-tauri-drag-region ref={navRef} className="relative flex min-w-0 flex-1 items-center gap-1 overflow-hidden py-2">
        {pill && (
          <span ref={pillRef} aria-hidden className="pointer-events-none absolute inset-y-1 rounded-md bg-sidebar-2"
            style={{ left: pill.left, width: pill.width, transition: first.current ? "none" : "left 320ms var(--ease-out), width 320ms var(--ease-out)" }}>
            <span className="absolute inset-x-2 bottom-0 h-[3px] rounded-full bg-accent-on-dark" />
          </span>
        )}
        {groups.map((g, gi) => (
          <div key={g.group} className="flex shrink-0 items-center gap-0.5">
            {gi > 0 && <span className={cn("h-5 w-px bg-white/10", level >= 1 ? "mx-1" : "mx-1.5")} />}
            {g.items.map((it, i) => link(it.key, `#/${it.key}`, t(it.label), it.icon, active === it.key, it.key === "scan" ? badges?.review ?? 0 : 0, false, g.group, i))}
            {g.group === "nav.group.exams" && pinned && !arr.editing && link("pinned", `#/scan/${pinned.id}`, pinned.name, Pin, false, 0, true)}
          </div>
        ))}
      </nav>
      {arr.done}
      {update && <a href="#/updates" title={t("upd.banner", { v: update })} className="flex size-8 items-center justify-center rounded-md text-accent-on-dark hover:bg-sidebar-2"><ArrowDownCircle className="size-4" /></a>}
      <button type="button" title={t("pal.button")} onClick={() => window.dispatchEvent(new Event("uniomr:palette"))}
        className="u-press flex size-8 items-center justify-center rounded-md text-sidebar-muted hover:bg-sidebar-2 hover:text-sidebar-strong"><Search className="size-4" /></button>
      <ThemeToggle inline />
      <div data-tauri-drag-region dir="ltr" className="hidden shrink-0 text-start text-[10.5px] leading-tight text-sidebar-muted 2xl:block">
        <div data-tauri-drag-region className="font-semibold text-sidebar-fg">Eng. Ali Ahmed Ali</div><div data-tauri-drag-region className="tabular opacity-70">UniOMR v{__APP_VERSION__}</div>
      </div>
      {ownControls && !rtl && <><span className="h-6 w-px shrink-0 bg-white/10" /><WindowControls /></>}
    </header>
  );
}

// --------------------------------------------------------------- dock

/** A floating dock at the bottom; icons grow as the pointer passes over
 *  them (closest grows most) and the open page has a dot under it. */
function Dock({ active }: { active: string }) {
  const { t } = useI18n();
  const { prefs } = useNavPrefs();
  const badges = useBadges();
  const pinned = usePinned();
  const update = useAvailableUpdate();
  const labels = prefs.size === "full";
  const dockRef = useRef<HTMLElement>(null);
  const arr = useNavArrange(dockRef);
  const groups = arr.groups;
  // Magnification runs outside React and never changes the layout: the dock
  // keeps one fixed size. Each icon grows with a transform (rising above the
  // dock, like macOS) and the items beside it slide apart into room the row
  // reserves on both sides, so nothing ever overlaps and nothing reflows.
  const rowRef = useRef<HTMLDivElement>(null);
  const items = useRef<{ el: HTMLElement; icon: HTMLElement | null; x: number; w: number }[]>([]);
  const frame = useRef(0);
  const pointer = useRef<number | null>(null);
  const scale = useRef(new Map<HTMLElement, number>());
  const [slack, setSlack] = useState(0);
  const RADIUS = 140, PEAK = 0.36, ROOM = 1.3; // ROOM: extra space beside a grown icon
  const bump = (d: number) => (d < RADIUS ? 1 + PEAK * (Math.cos((d / RADIUS) * Math.PI) + 1) / 2 : 1);
  const measure = () => {
    const row = rowRef.current;
    // Only at rest: mid-animation the items are shifted and scaled.
    if (!row || [...scale.current.values()].some((v) => v !== 1)) return;
    items.current = [...row.querySelectorAll<HTMLElement>("[data-row]")].map((el) => {
      const icon = el.querySelector<HTMLElement>("[data-mag]");
      const r = (icon ?? el).getBoundingClientRect();
      // Centres in viewport pixels (pointer space); widths in CSS pixels.
      return { el, icon, x: r.left + r.width / 2, w: icon ? icon.offsetWidth : 0 };
    });
  };
  // Room to reserve: the largest total growth any pointer position can cause.
  useLayoutEffect(() => {
    if (frame.current) return;
    measure();
    const icons = items.current.filter((c) => c.icon);
    let most = 0;
    for (let i = 0; i < icons.length; i++) {
      for (const off of [0, 0.5]) {
        const x = icons[i].x + off * ((icons[i + 1]?.x ?? icons[i].x) - icons[i].x);
        let e = 0;
        for (const c of icons) e += c.w * ROOM * (bump(Math.abs(x - c.x)) - 1);
        most = Math.max(most, e);
      }
    }
    setSlack(Math.ceil(most / 2) + 2);
  });
  const paint = () => {
    frame.current = 0;
    const x = pointer.current;
    let moving = false;
    const grow: number[] = [];
    for (const c of items.current) {
      if (!c.icon) { grow.push(0); continue; }
      const target = x == null || arr.editing ? 1 : bump(Math.abs(x - c.x));
      const now = scale.current.get(c.icon) ?? 1;
      let next = now + (target - now) * 0.24;
      if (Math.abs(target - next) < 0.002) next = target; else moving = true;
      scale.current.set(c.icon, next);
      c.icon.style.transform = next === 1 ? "" : `scale(${next.toFixed(4)})`;
      grow.push(c.w * ROOM * (next - 1));
    }
    // Spread the items apart around the middle of the extra width.
    const total = grow.reduce((a, b) => a + b, 0);
    const dir = document.documentElement.dir === "rtl" ? -1 : 1;
    let before = 0;
    items.current.forEach((c, i) => {
      const shift = (before + grow[i] / 2 - total / 2) * dir;
      c.el.style.translate = Math.abs(shift) < 0.05 ? "" : `${shift.toFixed(2)}px 0`;
      before += grow[i];
    });
    if (moving) frame.current = requestAnimationFrame(paint);
  };
  const schedule = () => { if (!frame.current) frame.current = requestAnimationFrame(paint); };
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  const icon = (key: string, href: string, label: string, Icon: ComponentType<{ className?: string }>, isActive: boolean, badge = 0, pin = false, group = "", i = 0) => {
    return (
      <a key={key} href={href} data-tour={key} title={label} aria-current={isActive ? "page" : undefined} data-row
        data-flip={group ? key : undefined}
        {...(group ? arr.bind(group, key) : {})}
        className={cn("relative flex flex-col items-center rounded-2xl px-1 pb-3 pt-1", labels ? "gap-2.5" : "gap-1", group && arr.look(key, i))}>
        {group && arr.ctrl(key, "-start-0.5")}
        <span data-mag className={cn("u-dock-icon relative flex size-11 items-center justify-center rounded-2xl shadow-sm",
          isActive ? "bg-accent text-accent-fg" : pin ? "bg-warning/25 text-warning" : "u-dock-tile text-sidebar-fg")}>
          <Icon className="size-5" />
          <Badge n={badge} mini />
        </span>
        {labels && <span className="max-w-[72px] truncate text-[10.5px] text-sidebar-muted" dir="auto">{label}</span>}
        <span className={cn("absolute bottom-0 size-1 rounded-full bg-accent-on-dark transition-opacity duration-300", isActive ? "opacity-100" : "opacity-0")} />
      </a>
    );
  };
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-3 z-40 flex justify-center">
      <nav ref={dockRef} style={{ viewTransitionName: "nav-bottom" } as React.CSSProperties}
        onPointerEnter={(e) => { if (liteMode() || e.pointerType === "touch") return; if (!frame.current) measure(); pointer.current = e.clientX; schedule(); }}
        onPointerMove={(e) => { if (liteMode() || e.pointerType === "touch") return; pointer.current = e.clientX; schedule(); }}
        onPointerLeave={() => { pointer.current = null; schedule(); }}
        className="pointer-events-auto flex items-end gap-0.5 rounded-[22px] border border-white/10 bg-sidebar px-3 pt-2 shadow-2xl">
        <div className="mb-2 me-2 flex flex-col justify-end self-stretch leading-none" title={`UniOMR v${__APP_VERSION__} — Designed by Eng. Ali Ahmed Ali`}>
          <span className="font-display text-[15px] font-bold tracking-tight text-sidebar-strong">UniOMR</span>
          <span className="tabular mt-1 text-[9.5px] text-sidebar-muted" dir="ltr">v{__APP_VERSION__}</span>
        </div>
        <div ref={rowRef} className="flex items-end" style={{ paddingInline: slack }}>
        {groups.map((g, gi) => (
          <div key={g.group} className="flex items-end">
            {gi > 0 && <span data-row className="mx-1.5 mb-3.5 h-8 w-px bg-white/10" />}
            {g.items.map((it, i) => icon(it.key, `#/${it.key}`, t(it.label), it.icon, active === it.key, it.key === "scan" ? badges?.review ?? 0 : 0, false, g.group, i))}
            {g.group === "nav.group.exams" && pinned && !arr.editing && icon("pinned", `#/scan/${pinned.id}`, pinned.name, Pin, false, 0, true)}
          </div>
        ))}
        <span data-row className="mx-1.5 mb-3.5 h-8 w-px bg-white/10" />
        {update && icon("update", "#/updates", t("upd.banner", { v: update }), ArrowDownCircle, false)}
        </div>
        <div className="mb-2.5 flex items-center gap-1">{arr.done}<ThemeToggle inline /></div>
      </nav>
    </div>
  );
}

// --------------------------------------------------------------- focus exit

/** In focus mode a small floating button brings the navigation back. */
export function FocusExit() {
  const { t } = useI18n();
  const { focus, setFocus } = useNavPrefs();
  if (!focus) return null;
  return (
    <button type="button" onClick={() => setFocus(false)}
      className="u-pop u-press fixed end-4 top-3 z-50 [.has-titlebar_&]:top-11 flex items-center gap-2 rounded-full border border-border bg-surface/90 px-3 py-1.5 text-[12px] text-muted shadow-lg backdrop-blur hover:text-fg">
      <Minimize2 className="size-3.5" />{t("nav.focusExit")}<kbd dir="ltr" className="rounded border border-border px-1 text-[10px]">Esc</kbd>
    </button>
  );
}

/** Light / dark in one click (the colours cross-fade). */
function ThemeToggle({ inline = false }: { inline?: boolean }) {
  const { t } = useI18n();
  const { mode, setMode } = useTheme();
  const dark = mode === "dark" || (mode === "system" && window.matchMedia?.("(prefers-color-scheme: dark)").matches);
  return (
    <button type="button" onClick={() => setMode(dark ? "light" : "dark")} title={t(dark ? "set.theme.light" : "set.theme.dark")} aria-label={t("set.theme")}
      className={cn("u-press flex size-8 items-center justify-center overflow-hidden rounded-md text-sidebar-muted hover:bg-sidebar-2 hover:text-sidebar-strong",
        !inline && "absolute right-4 top-1/2 -translate-y-1/2")}>
      <span key={dark ? "d" : "l"} className="u-pop flex">{dark ? <Sun className="size-4" /> : <Moon className="size-4" />}</span>
    </button>
  );
}
