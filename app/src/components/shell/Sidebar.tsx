import {
  BarChart3, Building2, ClipboardList, FileText, LayoutDashboard, LayoutTemplate,
  ArrowDownCircle, PenTool, RefreshCw, ScanLine, Settings, Users,
} from "lucide-react";
import type { ComponentType } from "react";
import { useI18n, type TKey } from "@/lib/i18n";
import { useAvailableUpdate } from "@/lib/updates";
import { cn } from "@/lib/utils";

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
  return (
    <aside className="flex w-60 shrink-0 flex-col bg-sidebar text-sidebar-fg">
      <div className="flex items-center gap-3 px-5 pb-5 pt-6">
        <BrandMark />
        <div className="leading-tight">
          <div className="font-display text-[16px] font-bold text-white">UniOMR</div>
          <div className="text-[11.5px] text-sidebar-muted">{t("app.tagline")}</div>
        </div>
      </div>
      <nav className="flex-1 overflow-y-auto px-3 pb-4">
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
                        "group flex items-center gap-3 rounded-md px-3 py-2 text-[13.5px] transition-colors focus-visible:outline-2 focus-visible:outline-accent-on-dark",
                        isActive ? "bg-sidebar-2 font-semibold text-white" : "text-sidebar-fg hover:bg-sidebar-2/70 hover:text-white",
                      )}
                    >
                      {/* An answer bubble: empty, shaded when this page is open. */}
                      <span aria-hidden className={cn("size-[11px] shrink-0 rounded-full border-[1.5px] transition-colors",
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
      <div className="border-t border-white/5 px-5 py-3.5 text-[11.5px] leading-snug text-sidebar-muted">
        <div dir="ltr" className="text-start leading-relaxed">
          <div className="text-[10.5px] uppercase tracking-[0.08em] text-sidebar-muted/80">Designed by</div>
          <div className="text-[12.5px] font-semibold text-sidebar-fg">Eng. Ali Ahmed Ali</div>
          <div className="tabular mt-0.5 text-[11px] opacity-70">UniOMR v{__APP_VERSION__}</div>
        </div>
      </div>
    </aside>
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
