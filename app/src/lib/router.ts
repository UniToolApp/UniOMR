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

/** Navigate with a shared-element morph: each `[data-vt]` element inside
 *  `from` flies to the element with the same `data-vt` on the next page
 *  (an exam's name in the list grows into the exam page's title). Falls
 *  back to a plain navigation without View Transitions or with reduced motion. */
export function navigateMorph(path: string, from: HTMLElement | null) {
  const doc = document as Document & { startViewTransition?: (cb: () => Promise<void>) => unknown };
  const parts = from ? [...from.querySelectorAll<HTMLElement>("[data-vt]")] : [];
  if (!doc.startViewTransition || !parts.length || document.documentElement.dataset.motion === "reduce"
    || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return navigate(path);
  requestLeave(() => {
    parts.forEach((el) => { el.style.viewTransitionName = el.dataset.vt!; });
    doc.startViewTransition!(() => new Promise<void>((done) => {
      parts.forEach((el) => { el.style.viewTransitionName = ""; });
      window.location.hash = path.startsWith("/") ? path : `/${path}`;
      // The next page fetches its data first: wait (briefly) for its targets.
      // (Timers, not animation frames: rendering is paused during this update.)
      const t0 = performance.now();
      const tick = () => {
        const there = parts.every((el) => document.querySelector(`[data-vt-target="${el.dataset.vt}"]`));
        if (there || performance.now() - t0 > 600) {
          document.querySelectorAll<HTMLElement>("[data-vt-target]").forEach((el) => { el.style.viewTransitionName = el.dataset.vtTarget!; });
          done();
          window.setTimeout(() => document.querySelectorAll<HTMLElement>("[data-vt-target]").forEach((el) => { el.style.viewTransitionName = ""; }), 900);
        } else window.setTimeout(tick, 16);
      };
      window.setTimeout(tick, 16);
    }));
  });
}

export function hashQuery(): URLSearchParams {
  return new URLSearchParams(window.location.hash.split("?")[1] ?? "");
}
