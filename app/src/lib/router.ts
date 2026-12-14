import { useEffect, useState } from "react";

// Minimal hash router: "#/designer/3" -> ["designer", "3"]. Hash routing works
// identically from the Tauri asset protocol and the Vite dev server.
export function useRoute(): string[] {
  const parse = () => window.location.hash.replace(/^#\/?/, "").split("?")[0].split("/").filter(Boolean);
  const [route, setRoute] = useState<string[]>(parse);
  useEffect(() => {
    const on = () => setRoute(parse());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return route;
}

/** A page with unsaved edits can hold navigation until the user agrees. */
type Blocker = (go: () => void) => void;
let blocker: Blocker | null = null;
export const getLeaveBlocker = () => blocker;
export const setLeaveBlocker = (b: Blocker | null) => { blocker = b; };
/** Run `go` (a navigation, a tab switch…) now, or once unsaved edits may be dropped. */
export function requestLeave(go: () => void) {
  if (blocker) blocker(go);
  else go();
}

export function navigate(path: string) {
  requestLeave(() => { window.location.hash = path.startsWith("/") ? path : `/${path}`; });
}

export function hashQuery(): URLSearchParams {
  return new URLSearchParams(window.location.hash.split("?")[1] ?? "");
}
