import { useEffect } from "react";
import { Sidebar } from "./components/shell/Sidebar";
import { call } from "./lib/engine";
import { TooltipLayer } from "./components/ui/tooltip";
import { CommandPalette } from "./components/shell/Palette";
import { JobBar } from "./components/shell/JobBar";
import { useRoute } from "./lib/router";
import { cn } from "./lib/utils";
import { DashboardPage } from "./pages/Dashboard";
import { ProfilePage } from "./pages/Profile";
import { TemplatesPage } from "./pages/Templates";
import { DesignerPage } from "./designer/DesignerPage";
import { SettingsPage } from "./pages/Settings";
import { UpdatesPage } from "./pages/Updates";
import { StudentsPage } from "./pages/Students";
import { ExamsPage } from "./pages/Exams";
import { ScanPage } from "./pages/Scan";
import { ReportsPage, ResultsPage } from "./pages/Results";

export function App() {
  const route = useRoute();
  // Daily automatic backup of the database (kept: last 7 days).
  useEffect(() => {
    const h = setTimeout(() => call("backup.auto").catch(() => {}), 3000);
    return () => clearTimeout(h);
  }, []);
  // A desktop app: no browser context menu except where text is edited/selected.
  useEffect(() => {
    const menu = (e: MouseEvent) => {
      const el = e.target as HTMLElement;
      if (el.closest("input, textarea, [contenteditable=true]") || String(window.getSelection() ?? "").trim()) return;
      e.preventDefault();
    };
    window.addEventListener("contextmenu", menu);
    return () => window.removeEventListener("contextmenu", menu);
  }, []);
  const page = route[0] || "dashboard";
  const fullBleed = page === "designer" && route[1];
  const num = (i: number) => (route[i] ? Number(route[i]) : undefined);

  let content;
  if (page === "dashboard") content = <DashboardPage />;
  else if (page === "profile") content = <ProfilePage />;
  else if (page === "templates") content = <TemplatesPage />;
  else if (page === "designer") content = <DesignerPage templateId={route[1] ? Number(route[1]) : undefined} />;
  else if (page === "settings") content = <SettingsPage />;
  else if (page === "updates") content = <UpdatesPage />;
  else if (page === "students") content = <StudentsPage />;
  else if (page === "exams") content = <ExamsPage examId={num(1)} />;
  else if (page === "scan") content = <ScanPage examId={num(1)} reviewId={route[2] === "review" ? num(3) : undefined} />;
  else if (page === "results") content = <ResultsPage examId={num(1)} />;
  else if (page === "reports") content = <ReportsPage examId={num(1)} />;
  else content = <DashboardPage />;

  return (
    <div className="flex h-full">
      <TooltipLayer />
      <CommandPalette />
      <JobBar />
      <Sidebar active={page} />
      <main className={fullBleed ? "flex min-w-0 flex-1 flex-col" : "min-w-0 flex-1 overflow-y-auto"}>
        {fullBleed ? <div key={route.join("/")} className="u-page flex min-h-0 flex-1 flex-col">{content}</div>
          : <div key={route.slice(0, 2).join("/")} className={cn("u-page", page === "scan" && route[2] === "review" ? "w-full px-6 py-4" : "mx-auto w-full max-w-[1680px] px-8 py-8 2xl:px-12")}>{content}</div>}
      </main>
    </div>
  );
}
