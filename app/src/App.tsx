import { useEffect, useLayoutEffect, useRef } from "react";
import { FocusExit, Sidebar } from "./components/shell/Sidebar";
import { TitleBar, useTitleBar } from "./components/shell/WindowControls";
import { ExamTabs } from "./components/shell/ExamTabs";
import { ShortcutReveal, ShortcutsPanel, SwipeNavigation, ZoomIndicator } from "./components/shell/Gestures";
import { useShortcutRuntime } from "./lib/shortcuts";
import { NavPrefsProvider, useNavPrefs } from "./lib/navprefs";
import { call } from "./lib/engine";
import { TooltipLayer } from "./components/ui/tooltip";
import { CommandPalette } from "./components/shell/Palette";
import { JobBar } from "./components/shell/JobBar";
import { Tour } from "./components/shell/Tour";
import { GlobalDrop } from "./components/shell/GlobalDrop";
import { useUndoKey } from "./lib/undo";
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
import { DualScanPage } from "./pages/DualScan";
import { ReportsPage, ResultsPage } from "./pages/Results";

export function App() {
  const route = useRoute();
  return <NavPrefsProvider route={route}><Shell route={route} /></NavPrefsProvider>;
}

function Shell({ route }: { route: string[] }) {
  const { prefs, focus } = useNavPrefs();
  useShortcutRuntime(route);
  useUndoKey();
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
  const review = page === "scan" && route[2] === "review";
  const dockSpace = prefs.position === "bottom" && !focus && prefs.size !== "auto";
  const titleBar = useTitleBar();
  // A new page always opens at its top (it used to keep the previous page's scroll position).
  const mainRef = useRef<HTMLElement>(null);
  const routeKey = route.join("/");
  useLayoutEffect(() => { mainRef.current?.scrollTo({ top: 0 }); }, [routeKey]);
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
  else if (page === "scan" && route[1] === "dual") content = <DualScanPage a={num(2)} b={num(3)} />;
  else if (page === "scan") content = <ScanPage examId={num(1)} reviewId={route[2] === "review" ? num(3) : undefined} />;
  else if (page === "results") content = <ResultsPage examId={num(1)} />;
  else if (page === "reports") content = <ReportsPage examId={num(1)} />;
  else content = <DashboardPage />;

  return (
    <div className={cn("flex h-full flex-col", titleBar && "has-titlebar")}>
    <TitleBar />
    <div className={cn("flex min-h-0 flex-1", { start: "flex-row", end: "flex-row-reverse", top: "flex-col", bottom: "flex-col" }[prefs.position])}>
      <TooltipLayer />
      <CommandPalette />
      <JobBar />
      <Tour />
      <GlobalDrop />
      <Sidebar active={page} />
      <FocusExit />
      <SwipeNavigation />
      <ShortcutsPanel />
      <ShortcutReveal />
      <ZoomIndicator />
      <main ref={mainRef} style={{ viewTransitionName: "main" } as React.CSSProperties}
        className={cn("min-h-0 min-w-0 flex-1", fullBleed ? "flex flex-col" : "overflow-y-auto overscroll-contain [scrollbar-gutter:stable]",
          dockSpace && "pb-24")}>
        {fullBleed ? <div key={route.join("/")} className="u-page flex min-h-0 flex-1 flex-col">{content}</div>
          : <div key={route.slice(0, 2).join("/")} className={cn("u-page mx-auto w-full", review ? "px-6 py-4" : "max-w-[1680px] px-6 py-6 lg:px-8 lg:py-8 2xl:px-12")}>
            {!review && <ExamTabs route={route} />}{content}</div>}
      </main>
    </div>
    </div>
  );
}
