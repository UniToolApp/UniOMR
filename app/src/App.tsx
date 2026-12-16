import { lazy, Suspense, useEffect, useLayoutEffect, useRef, type ComponentType } from "react";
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
import { PageSkeleton } from "./components/ui/motion";
// The dashboard is the landing page, so it stays in the first bundle; every
// other page is its own chunk, fetched the first time it is opened. This keeps
// startup small and fast, which matters most on weak machines. Chunks are
// tiny next to the engine, and the desktop build serves them from disk, so the
// first open of a page is instant there and only briefly shows a skeleton in a
// browser.
import { DashboardPage } from "./pages/Dashboard";
const named = <T,>(load: () => Promise<Record<string, unknown>>, name: string) =>
  lazy(() => load().then((m) => ({ default: m[name] as ComponentType<T> })));
const ProfilePage = named(() => import("./pages/Profile"), "ProfilePage");
const TemplatesPage = named(() => import("./pages/Templates"), "TemplatesPage");
const DesignerPage = named<{ templateId?: number }>(() => import("./designer/DesignerPage"), "DesignerPage");
const SettingsPage = named(() => import("./pages/Settings"), "SettingsPage");
const UpdatesPage = named(() => import("./pages/Updates"), "UpdatesPage");
const StudentsPage = named(() => import("./pages/Students"), "StudentsPage");
const ExamsPage = named<{ examId?: number }>(() => import("./pages/Exams"), "ExamsPage");
const ScanPage = named<{ examId?: number; reviewId?: number }>(() => import("./pages/Scan"), "ScanPage");
const DualScanPage = named<{ a?: number; b?: number }>(() => import("./pages/DualScan"), "DualScanPage");
const ResultsPage = named<{ examId?: number }>(() => import("./pages/Results"), "ResultsPage");
const ReportsPage = named<{ examId?: number }>(() => import("./pages/Results"), "ReportsPage");

// Once the first screen is up and the machine is idle, quietly fetch the other
// pages' chunks so the first time each is opened it appears at once, with no
// skeleton. Spread out so a weak machine is never busy all at once.
const PRELOAD = [
  () => import("./pages/Exams"), () => import("./pages/Scan"), () => import("./pages/Results"),
  () => import("./pages/Students"), () => import("./designer/DesignerPage"),
  () => import("./pages/Templates"), () => import("./pages/Settings"),
  () => import("./pages/DualScan"), () => import("./pages/Profile"), () => import("./pages/Updates"),
];
function preloadPagesWhenIdle() {
  const idle = window.requestIdleCallback ?? ((cb: () => void) => window.setTimeout(cb, 1));
  let i = 0;
  const step = () => {
    if (i >= PRELOAD.length) return;
    PRELOAD[i++]().catch(() => {}).finally(() => idle(step));
  };
  idle(step);
}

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
    preloadPagesWhenIdle();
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
        data-suspense className={cn("min-h-0 min-w-0 flex-1", fullBleed ? "flex flex-col" : "overflow-y-auto overscroll-contain [scrollbar-gutter:stable]",
          dockSpace && "pb-24")}>
        <Suspense fallback={<div className="mx-auto w-full max-w-[1680px] px-6 py-6 lg:px-8 lg:py-8 2xl:px-12"><PageSkeleton /></div>}>
        {fullBleed ? <div key={route.join("/")} className="u-page flex min-h-0 flex-1 flex-col">{content}</div>
          : <div key={route.slice(0, 2).join("/")} className={cn("u-page mx-auto w-full", review ? "px-6 py-4" : "max-w-[1680px] px-6 py-6 lg:px-8 lg:py-8 2xl:px-12")}>
            {!review && <ExamTabs route={route} />}{content}</div>}
        </Suspense>
      </main>
    </div>
    </div>
  );
}
