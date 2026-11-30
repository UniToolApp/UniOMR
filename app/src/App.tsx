import { Sidebar, NAV } from "./components/shell/Sidebar";
import { useRoute } from "./lib/router";
import { DashboardPage } from "./pages/Dashboard";
import { ProfilePage } from "./pages/Profile";
import { TemplatesPage } from "./pages/Templates";
import { DesignerPage } from "./designer/DesignerPage";
import { SettingsPage } from "./pages/Settings";
import { PlannedPage } from "./pages/Planned";

export function App() {
  const route = useRoute();
  const page = route[0] || "dashboard";
  const planned = NAV.flatMap((g) => g.items).find((i) => i.key === page && i.phase);
  const fullBleed = page === "designer" && route[1];

  let content;
  if (page === "dashboard") content = <DashboardPage />;
  else if (page === "profile") content = <ProfilePage />;
  else if (page === "templates") content = <TemplatesPage />;
  else if (page === "designer") content = <DesignerPage templateId={route[1] ? Number(route[1]) : undefined} />;
  else if (page === "settings") content = <SettingsPage />;
  else if (planned) content = <PlannedPage item={planned} />;
  else content = <DashboardPage />;

  return (
    <div className="flex h-full">
      <Sidebar active={page} />
      <main className={fullBleed ? "flex min-w-0 flex-1 flex-col" : "min-w-0 flex-1 overflow-y-auto"}>
        {fullBleed ? content : <div className="mx-auto w-full max-w-6xl px-8 py-8">{content}</div>}
      </main>
    </div>
  );
}
