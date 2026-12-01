import {
  BarChart3, Building2, ClipboardList, FileText, LayoutDashboard, LayoutTemplate,
  ArrowDownCircle, Moon, PenTool, RefreshCw, ScanLine, Search, Settings, Sun, Users,
} from "lucide-react";
import { useLayoutEffect, useRef, useState, type ComponentType } from "react";
import { useI18n, type TKey } from "@/lib/i18n";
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
      { key: "students", label: "nav.students", icon: Users },
      { key: "exams", label: "nav.exams", icon: ClipboardList },
      { key: "scan", label: "nav.scan", icon: ScanLine },
      { key: "results", label: "nav.results", icon: BarChart3 },
      { key: "reports", label: "nav.reports", icon: FileText },
    ],
  },
  { group: "nav.group.system", items: [{ key: "settings", label: "nav.settings", icon: Settings }, { key: "updates", label: "nav.updates", icon: RefreshCw }] },
];

export function Sidebar({ active }: { active: string }) {
  const { t } = useI18n();
  const update = useAvailableUpdate();
  // One highlight that glides to the open page (instead of jumping).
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
    const t = setTimeout(() => { first.current = false; }, 50);
    // Re-measure when fonts finish loading or anything above changes size.
    const ro = new ResizeObserver(place);
    if (navRef.current) {
      ro.observe(navRef.current);
      navRef.current.querySelectorAll("li").forEach((li) => ro.observe(li));
    }
    void document.fonts?.ready.then(place);
    window.addEventListener("resize", place);
    return () => { clearTimeout(t); ro.disconnect(); window.removeEventListener("resize", place); };
  }, [active, update]);
  return (
    <aside className="flex w-60 shrink-0 flex-col bg-sidebar text-sidebar-fg">
      <div className="flex items-center gap-3 px-5 pb-5 pt-6">
        <BrandMark />
        <div className="leading-tight">
          <div className="font-display text-[16px] font-bold text-white">UniOMR</div>
          <div className="text-[11.5px] text-sidebar-muted">{t("app.tagline")}</div>
        </div>
      </div>
      <button type="button" onClick={() => window.dispatchEvent(new Event("uniomr:palette"))}
        className="u-press mx-3 mb-1 flex items-center gap-2.5 rounded-md border border-white/[0.07] bg-sidebar-2/60 px-3 py-2 text-[12.5px] text-sidebar-muted hover:border-white/15 hover:text-sidebar-fg">
        <Search className="size-3.5" />
        <span className="flex-1 text-start">{t("pal.button")}</span>
        <kbd dir="ltr" className="rounded border border-white/10 px-1.5 text-[10px] font-sans">Ctrl K</kbd>
      </button>
      <nav ref={navRef} className="relative flex-1 overflow-y-auto px-3 pb-4">
        {pill && (
          <span aria-hidden className="pointer-events-none absolute inset-x-3 rounded-md bg-sidebar-2"
            style={{ top: pill.top, height: pill.height, transition: first.current ? "none" : "top 320ms var(--ease-out), height 320ms var(--ease-out)" }}>
            <span className="absolute inset-y-2 start-0 w-[3px] rounded-full bg-accent-on-dark" />
          </span>
        )}
        {NAV.map((g) => (
          <div key={g.group} className="mt-5 first:mt-1">
            <div className="px-3 pb-2 text-[11px] font-semibold tracking-wide text-sidebar-muted">{t(g.group)}</div>
            <ul className="flex flex-col gap-px">
              {g.items.map((it) => {
                const Icon = it.icon;
                const isActive = active === it.key;
                return (
                  <li key={it.key}>
                    <a
                      href={`#/${it.key}`}
                      aria-current={isActive ? "page" : undefined}
                      className={cn(
                        "group relative flex items-center gap-3 rounded-md px-3 py-2 text-[13.5px] transition-colors focus-visible:outline-2 focus-visible:outline-accent-on-dark",
                        isActive ? "font-semibold text-white" : "text-sidebar-fg hover:bg-sidebar-2/50 hover:text-white",
                      )}
                    >
                      {/* An answer bubble: empty, shaded when this page is open. */}
                      <span aria-hidden className={cn("size-[11px] shrink-0 rounded-full border-[1.5px] transition-[background-color,border-color,transform] duration-300", isActive && "scale-110",
                        isActive ? "border-accent-on-dark bg-accent-on-dark" : "border-sidebar-muted/70 group-hover:border-sidebar-fg")} />
                      <span className="flex-1 truncate">{t(it.label)}</span>
                      <Icon className={cn("size-4 shrink-0", isActive ? "text-accent-on-dark" : "text-sidebar-muted group-hover:text-sidebar-fg")} />
                    </a>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
      {update && (
        <a href="#/updates" className="mx-3 mb-3 flex items-center gap-2.5 rounded-md border border-accent-on-dark/40 px-3 py-2 text-[12.5px] font-medium text-accent-on-dark hover:bg-sidebar-2">
          <ArrowDownCircle className="size-4 shrink-0" />{t("upd.banner", { v: update })}
        </a>
      )}
      <div className="relative border-t border-white/5 px-5 py-3.5 text-[11.5px] leading-snug text-sidebar-muted">
        <div dir="ltr" className="text-start leading-relaxed">
          <div className="text-[10.5px] uppercase tracking-[0.08em] text-sidebar-muted/80">Designed by</div>
          <div className="text-[12.5px] font-semibold text-sidebar-fg">Eng. Ali Ahmed Ali</div>
          <div className="tabular mt-0.5 text-[11px] opacity-70">UniOMR v{__APP_VERSION__}</div>
        </div>
        <ThemeToggle />
      </div>
    </aside>
  );
}

/** Light / dark in one click (the colours cross-fade). */
function ThemeToggle() {
  const { t } = useI18n();
  const { mode, setMode } = useTheme();
  const dark = mode === "dark" || (mode === "system" && window.matchMedia?.("(prefers-color-scheme: dark)").matches);
  return (
    <button type="button" onClick={() => setMode(dark ? "light" : "dark")} title={t(dark ? "set.theme.light" : "set.theme.dark")} aria-label={t("set.theme")}
      className="u-press absolute right-4 top-1/2 flex size-8 -translate-y-1/2 items-center justify-center overflow-hidden rounded-md text-sidebar-muted hover:bg-sidebar-2 hover:text-white">
      <span key={dark ? "d" : "l"} className="u-pop flex">{dark ? <Sun className="size-4" /> : <Moon className="size-4" />}</span>
    </button>
  );
}

/** Four bubbles of an answer row, one shaded. */
function BrandMark() {
  return (
    <span aria-hidden className="grid size-9 grid-cols-2 place-items-center gap-[3px] rounded-lg bg-sidebar-2 p-[7px]">
      {[0, 1, 2, 3].map((i) => (
        <span key={i} className={cn("size-[9px] rounded-full border-[1.5px]", i === 1 ? "border-accent-on-dark bg-accent-on-dark" : "border-sidebar-muted")} />
      ))}
    </span>
  );
}
