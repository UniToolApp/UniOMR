import {
  BarChart3, Building2, ClipboardList, FileText, LayoutDashboard, LayoutTemplate, ArrowDownCircle, Moon, PenTool,
  RefreshCw, ScanLine, Search, Settings, Sun, Pin, ChevronsLeft, Minimize2,
} from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentType, type PointerEvent as RPointerEvent } from "react";
import { api } from "@/lib/engine";
import { useI18n, type TKey } from "@/lib/i18n";
import { NAV_WIDTH, useNavPrefs, type NavPrefs } from "@/lib/navprefs";
import { useAvailableUpdate } from "@/lib/updates";
import { cn } from "@/lib/utils";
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

// --------------------------------------------------------------- the switch

export function Sidebar({ active }: { active: string }) {
  const { prefs, focus } = useNavPrefs();
  if (focus) return null;
  if (prefs.position === "top") return <AutoHide edge="top" enabled={prefs.size === "auto"}><TopBar active={active} /></AutoHide>;
  if (prefs.position === "bottom") return <AutoHide edge="bottom" enabled={prefs.size === "auto"}><Dock active={active} /></AutoHide>;
  return <AutoHide edge={prefs.position} enabled={prefs.size === "auto"}><VerticalBar active={active} /></AutoHide>;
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
  const groups = useMemo(() => orderedNav(prefs), [prefs]);
  const [drag, setDrag] = useState<number | null>(null);
  const width = drag ?? (mini ? NAV_WIDTH.mini : prefs.width);

  // The highlight glides to the open page.
  const navRef = useRef<HTMLElement>(null);
  const [pill, setPill] = useState<{ top: number; height: number } | null>(null);
  const first = useRef(true);
  useLayoutEffect(() => {
    const place = () => {
      const nav = navRef.current;
      const el = nav?.querySelector<HTMLElement>('a[aria-current="page"]');
      if (!nav || !el) return setPill(null);
      const a = el.getBoundingClientRect(), b = nav.getBoundingClientRect();
      setPill({ top: a.top - b.top + nav.scrollTop, height: a.height });
    };
    place();
    const tm = setTimeout(() => { first.current = false; }, 50);
    const ro = new ResizeObserver(place);
    if (navRef.current) {
      ro.observe(navRef.current);
      navRef.current.querySelectorAll("li").forEach((li) => ro.observe(li));
    }
    void document.fonts?.ready.then(place);
    window.addEventListener("resize", place);
    return () => { clearTimeout(tm); ro.disconnect(); window.removeEventListener("resize", place); };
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

  const item = (key: string, href: string, label: string, Icon: ComponentType<{ className?: string }>, isActive: boolean, badge = 0, pin = false) => (
    <li key={key}>
      <a href={href} aria-current={isActive ? "page" : undefined} title={mini ? label : undefined}
        className={cn("group relative flex items-center gap-3 rounded-md py-2 text-[13.5px] transition-colors focus-visible:outline-2 focus-visible:outline-accent-on-dark",
          mini ? "justify-center px-0" : "px-3",
          isActive ? "font-semibold text-white" : "text-sidebar-fg hover:bg-sidebar-2/50 hover:text-white")}>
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
    <aside ref={asideRef} style={{ width, viewTransitionName: "nav" } as React.CSSProperties}
      className={cn("relative flex h-full shrink-0 flex-col bg-sidebar text-sidebar-fg", drag == null && "transition-[width] duration-300 ease-[var(--ease-out)]")}>
      <div className={cn("flex items-center gap-3 pb-5 pt-6", mini ? "justify-center px-2" : "px-5")}>
        {mini ? <div className="font-display text-[19px] font-bold text-white" title="UniOMR">U</div> : (
          <div className="u-nav-label leading-tight">
            <div className="font-display text-[19px] font-bold tracking-tight text-white">UniOMR</div>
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
          <span aria-hidden className={cn("pointer-events-none absolute rounded-md bg-sidebar-2", mini ? "inset-x-2" : "inset-x-3")}
            style={{ top: pill.top, height: pill.height, transition: first.current ? "none" : "top 320ms var(--ease-out), height 320ms var(--ease-out)" }}>
            <span className="absolute inset-y-2 start-0 w-[3px] rounded-full bg-accent-on-dark" />
          </span>
        )}
        {groups.map((g, gi) => (
          <div key={g.group} className="mt-5 first:mt-1">
            {mini ? (gi > 0 && <div className="mx-3 mb-3 border-t border-white/[0.07]" />)
              : <div className="u-nav-label px-3 pb-2 text-[11px] font-semibold tracking-wide text-sidebar-muted">{t(g.group)}</div>}
            <ul className="flex flex-col gap-px">
              {g.items.map((it) => item(it.key, `#/${it.key}`, t(it.label), it.icon, active === it.key, it.key === "scan" ? badges?.review ?? 0 : 0))}
              {g.group === "nav.group.exams" && pinned && item("pinned", `#/scan/${pinned.id}`, pinned.name, Pin, false, 0, true)}
            </ul>
          </div>
        ))}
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
              className="u-press flex size-8 items-center justify-center rounded-md hover:bg-sidebar-2 hover:text-white">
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
                className="u-press flex size-8 items-center justify-center rounded-md hover:bg-sidebar-2 hover:text-white">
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
  const { t } = useI18n();
  const { prefs } = useNavPrefs();
  const update = useAvailableUpdate();
  const badges = useBadges();
  const pinned = usePinned();
  const mini = prefs.size === "mini";
  const groups = useMemo(() => orderedNav(prefs), [prefs]);
  const navRef = useRef<HTMLElement>(null);
  const [pill, setPill] = useState<{ left: number; width: number } | null>(null);
  const first = useRef(true);
  useLayoutEffect(() => {
    const place = () => {
      const nav = navRef.current;
      const el = nav?.querySelector<HTMLElement>('a[aria-current="page"]');
      if (!nav || !el) return setPill(null);
      const a = el.getBoundingClientRect(), b = nav.getBoundingClientRect();
      setPill({ left: a.left - b.left + nav.scrollLeft, width: a.width });
    };
    place();
    const tm = setTimeout(() => { first.current = false; }, 50);
    const ro = new ResizeObserver(place);
    if (navRef.current) ro.observe(navRef.current);
    void document.fonts?.ready.then(place);
    window.addEventListener("resize", place);
    return () => { clearTimeout(tm); ro.disconnect(); window.removeEventListener("resize", place); };
  }, [active, mini, groups, pinned?.id]);
  const link = (key: string, href: string, label: string, Icon: ComponentType<{ className?: string }>, isActive: boolean, badge = 0, pin = false) => (
    <a key={key} href={href} aria-current={isActive ? "page" : undefined} title={mini ? label : undefined}
      className={cn("group relative flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[12.5px] transition-colors",
        isActive ? "font-semibold text-white" : "text-sidebar-fg hover:text-white")}>
      <span className="relative"><Icon className={cn("size-4", isActive ? "text-accent-on-dark" : pin ? "text-warning" : "text-sidebar-muted group-hover:text-sidebar-fg")} />
        {mini && <Badge n={badge} mini />}</span>
      {!mini && <span className="max-w-[150px] truncate" dir="auto">{label}</span>}
      {!mini && <Badge n={badge} />}
    </a>
  );
  return (
    <header style={{ viewTransitionName: "nav" } as React.CSSProperties} className="relative flex h-14 w-full shrink-0 items-center gap-3 bg-sidebar px-4 text-sidebar-fg">
      <div className="shrink-0 font-display text-[18px] font-bold tracking-tight text-white">UniOMR</div>
      <nav ref={navRef} className="relative flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
        {pill && (
          <span aria-hidden className="pointer-events-none absolute inset-y-1 rounded-md bg-sidebar-2"
            style={{ left: pill.left, width: pill.width, transition: first.current ? "none" : "left 320ms var(--ease-out), width 320ms var(--ease-out)" }}>
            <span className="absolute inset-x-2 bottom-0 h-[3px] rounded-full bg-accent-on-dark" />
          </span>
        )}
        {groups.map((g, gi) => (
          <div key={g.group} className="flex shrink-0 items-center gap-0.5">
            {gi > 0 && <span className="mx-1.5 h-5 w-px bg-white/10" />}
            {g.items.map((it) => link(it.key, `#/${it.key}`, t(it.label), it.icon, active === it.key, it.key === "scan" ? badges?.review ?? 0 : 0))}
            {g.group === "nav.group.exams" && pinned && link("pinned", `#/scan/${pinned.id}`, pinned.name, Pin, false, 0, true)}
          </div>
        ))}
      </nav>
      {update && <a href="#/updates" title={t("upd.banner", { v: update })} className="flex size-8 items-center justify-center rounded-md text-accent-on-dark hover:bg-sidebar-2"><ArrowDownCircle className="size-4" /></a>}
      <button type="button" title={t("pal.button")} onClick={() => window.dispatchEvent(new Event("uniomr:palette"))}
        className="u-press flex size-8 items-center justify-center rounded-md text-sidebar-muted hover:bg-sidebar-2 hover:text-white"><Search className="size-4" /></button>
      <ThemeToggle inline />
      <div dir="ltr" className="hidden shrink-0 text-start text-[10.5px] leading-tight text-sidebar-muted 2xl:block">
        <div className="font-semibold text-sidebar-fg">Eng. Ali Ahmed Ali</div><div className="tabular opacity-70">UniOMR v{__APP_VERSION__}</div>
      </div>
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
  const groups = useMemo(() => orderedNav(prefs), [prefs]);
  const [px, setPx] = useState<number | null>(null);
  const refs = useRef<Map<string, HTMLElement>>(new Map());
  const scale = (key: string) => {
    const el = refs.current.get(key);
    if (px == null || !el) return 1;
    const r = el.getBoundingClientRect();
    const d = Math.abs(px - (r.left + r.width / 2));
    return 1 + 0.55 * Math.max(0, 1 - d / 110);
  };
  const icon = (key: string, href: string, label: string, Icon: ComponentType<{ className?: string }>, isActive: boolean, badge = 0, pin = false) => {
    const s = scale(key);
    return (
      <a key={key} href={href} title={label} aria-current={isActive ? "page" : undefined}
        ref={(el) => { if (el) refs.current.set(key, el); else refs.current.delete(key); }}
        className="relative flex flex-col items-center gap-1 px-1 pb-1.5 pt-1">
        <span className={cn("relative flex size-11 items-center justify-center rounded-2xl shadow-sm transition-[background-color] duration-200",
          isActive ? "bg-accent text-accent-fg" : pin ? "bg-warning/25 text-warning" : "bg-white/[0.07] text-sidebar-fg hover:bg-white/15")}
          style={{ transform: `translateY(${-(s - 1) * 22}px) scale(${s})`, transition: "transform 140ms var(--ease-out)" }}>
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
      <nav style={{ viewTransitionName: "nav" } as React.CSSProperties} onPointerMove={(e) => setPx(e.clientX)} onPointerLeave={() => setPx(null)}
        className="pointer-events-auto flex items-end gap-1 rounded-[22px] border border-white/10 bg-sidebar/85 px-3 pt-2 shadow-2xl backdrop-blur-xl">
        <div className="mb-1.5 me-1 flex size-11 items-center justify-center font-display text-[17px] font-bold text-white" title={`UniOMR v${__APP_VERSION__} — Designed by Eng. Ali Ahmed Ali`}>U</div>
        {groups.map((g, gi) => (
          <div key={g.group} className="flex items-end">
            {gi > 0 && <span className="mx-1.5 mb-3.5 h-8 w-px bg-white/10" />}
            {g.items.map((it) => icon(it.key, `#/${it.key}`, t(it.label), it.icon, active === it.key, it.key === "scan" ? badges?.review ?? 0 : 0))}
            {g.group === "nav.group.exams" && pinned && icon("pinned", `#/scan/${pinned.id}`, pinned.name, Pin, false, 0, true)}
          </div>
        ))}
        <span className="mx-1.5 mb-3.5 h-8 w-px bg-white/10" />
        {update && icon("update", "#/updates", t("upd.banner", { v: update }), ArrowDownCircle, false)}
        <div className="mb-2.5 flex items-center"><ThemeToggle inline /></div>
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
      className="u-pop u-press fixed end-4 top-3 z-50 flex items-center gap-2 rounded-full border border-border bg-surface/90 px-3 py-1.5 text-[12px] text-muted shadow-lg backdrop-blur hover:text-fg">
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
      className={cn("u-press flex size-8 items-center justify-center overflow-hidden rounded-md text-sidebar-muted hover:bg-sidebar-2 hover:text-white",
        !inline && "absolute right-4 top-1/2 -translate-y-1/2")}>
      <span key={dark ? "d" : "l"} className="u-pop flex">{dark ? <Sun className="size-4" /> : <Moon className="size-4" />}</span>
    </button>
  );
}
