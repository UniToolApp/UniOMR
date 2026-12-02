import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";

/** Where the navigation sits and how it looks. Saved on this computer. */
export type NavPosition = "start" | "end" | "top" | "bottom";
export type NavSize = "full" | "mini" | "auto";

export interface NavPrefs {
  position: NavPosition;
  size: NavSize;
  width: number;
  order: Record<string, string[]>; // group -> item keys in the user's order
  hidden: string[];
  pinLast: boolean;
  layout?: number; // saved-layout version (see load)
}

export const NAV_DEFAULTS: NavPrefs = { position: "top", size: "full", width: 240, order: {}, hidden: [], pinLast: true, layout: 2 };
export const NAV_WIDTH = { min: 200, max: 340, mini: 68, snap: 150 };
const KEY = "uniomr.nav";

function load(): NavPrefs {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || "{}");
    // v0.21.4 made the top bar the default; move older saved layouts there once.
    if (raw.layout !== 2) {
      raw.position = "top";
      raw.layout = 2;
    }
    return { ...NAV_DEFAULTS, ...raw };
  } catch {
    return NAV_DEFAULTS;
  }
}

/** Run a layout change as a View Transition when the browser can (the bar
 *  glides to its new place and the page reflows smoothly); otherwise just
 *  apply it. Respects "reduce motion". */
export function withTransition(change: () => void) {
  const doc = document as Document & { startViewTransition?: (cb: () => void) => unknown };
  if (!doc.startViewTransition || document.documentElement.dataset.motion === "reduce") {
    change();
    return;
  }
  doc.startViewTransition(() => flushSync(change));
}

interface Ctx {
  prefs: NavPrefs;
  set: (patch: Partial<NavPrefs>, animate?: boolean) => void;
  reset: () => void;
  focus: boolean;
  setFocus: (v: boolean) => void;
  lastExam: number | null;
  editing: boolean;
  setEditing: (v: boolean) => void;
}

const C = createContext<Ctx>({ prefs: NAV_DEFAULTS, set: () => {}, reset: () => {}, focus: false, setFocus: () => {}, lastExam: null, editing: false, setEditing: () => {} });

export function NavPrefsProvider({ children, route }: { children: ReactNode; route: string[] }) {
  const [prefs, setPrefs] = useState<NavPrefs>(load);
  const [focus, setFocusState] = useState(false);
  const [editing, setEditing] = useState(false);
  const [lastExam, setLastExam] = useState<number | null>(() => Number(localStorage.getItem("uniomr.lastExam")) || null);

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(prefs));
    } catch { /* private mode */ }
  }, [prefs]);

  // Remember the exam last opened in exams / scan / results / reports.
  useEffect(() => {
    const id = Number(route[1]);
    if (["exams", "scan", "results", "reports"].includes(route[0]) && id > 0) {
      setLastExam(id);
      try { localStorage.setItem("uniomr.lastExam", String(id)); } catch { /* ignore */ }
    }
  }, [route]);

  const current = useRef(prefs);
  current.current = prefs;
  const set = useCallback((patch: Partial<NavPrefs>, animate = true) => {
    const apply = () => setPrefs((p) => ({ ...p, ...patch }));
    // A side bar changing only its width / size animates its width in CSS
    // (a View Transition would squash its text); moving it uses the slide.
    const cur = current.current;
    const side = (p: NavPosition) => p === "start" || p === "end";
    const sizeOnly = Object.keys(patch).every((k) => k === "size" || k === "width");
    if (animate && !(sizeOnly && side(cur.position))) withTransition(apply);
    else apply();
  }, []);
  const reset = useCallback(() => withTransition(() => setPrefs(NAV_DEFAULTS)), []);
  const setFocus = useCallback((v: boolean) => withTransition(() => setFocusState(v)), []);

  // Focus mode: F11 toggles it, Escape leaves it.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "F11") {
        e.preventDefault();
        setFocus(!focus);
      } else if (e.key === "Escape" && focus && !document.querySelector("[role=dialog]")) {
        setFocus(false);
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [focus, setFocus]);

  return <C.Provider value={{ prefs, set, reset, focus, setFocus, lastExam, editing, setEditing }}>{children}</C.Provider>;
}

export const useNavPrefs = () => useContext(C);
