import {
  BarChart3, Building2, ClipboardList, FileText, LayoutDashboard, LayoutTemplate,
  PenTool, RefreshCw, ScanLine, Settings, Sparkles, Users,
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
    <aside className="flex w-60 shrink-0 flex-col border-e border-border bg-sidebar">
      <div className="flex items-center gap-2.5 px-4 pb-4 pt-5">
        <img src="/icon.svg" alt="" className="size-8 rounded-lg" />
        <div className="leading-tight">
          <div className="text-[15px] font-bold tracking-tight text-fg">UniOMR</div>
          <div className="text-[11.5px] text-muted">{t("app.tagline")}</div>
        </div>
      </div>
      <nav className="flex-1 overflow-y-auto px-2.5 pb-4">
        {NAV.map((g) => (
          <div key={g.group} className="mt-3 first:mt-1">
            <div className="px-2 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted/80">{t(g.group)}</div>
            <ul className="flex flex-col gap-0.5">
              {g.items.map((it) => {
                const Icon = it.icon;
                const isActive = active === it.key;
                return (
                  <li key={it.key}>
                    <a
                      href={`#/${it.key}`}
                      aria-current={isActive ? "page" : undefined}
                      className={cn(
                        "group relative flex items-center gap-2.5 rounded-md px-2 py-1.5 text-[13.5px] transition-colors",
                        isActive ? "bg-accent-soft font-medium text-accent-strong" : "text-fg/85 hover:bg-surface-2",
                        it.phase && !isActive && "text-muted",
                      )}
                    >
                      {isActive && <span className="absolute inset-y-1.5 start-0 w-[3px] rounded-full bg-accent" />}
                      <Icon className="size-[17px] shrink-0" />
                      <span className="flex-1 truncate">{t(it.label)}</span>
                      {it.phase && (
                        <span className="rounded border border-border px-1 text-[10px] leading-4 text-muted">{t("nav.phase", { n: it.phase })}</span>
                      )}
                    </a>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
      {update && (
        <a href="#/updates" className="mx-2.5 mb-2 flex items-center gap-2 rounded-xl bg-accent-soft px-3 py-2 text-[12.5px] font-medium text-accent-strong hover:bg-accent/15">
          <Sparkles className="size-4 shrink-0" />{t("upd.banner", { v: update })}
        </a>
      )}
      <div className="border-t border-border px-4 py-3 text-[11.5px] leading-snug text-muted">
        <span className="me-1.5 inline-block size-1.5 rounded-full bg-success align-middle" />
        {t("app.offline")}
        <div className="tabular mt-1 text-muted/80" dir="ltr">v{__APP_VERSION__}</div>
      </div>
    </aside>
  );
}
