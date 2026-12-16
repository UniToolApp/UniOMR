import { flushSync } from "react-dom";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { storageGet, storageSet } from "./utils";
import { applyPerf, calmMotion, readPerfPref, type PerfPref } from "./perf";

export type ThemeMode = "light" | "dark" | "system";
export type Accent = "green" | "blue" | "orange" | "graphite";
export const ACCENTS: { id: Accent; swatch: string }[] = [
  { id: "green", swatch: "#2e7d57" },
  { id: "blue", swatch: "#2b5fb3" },
  { id: "orange", swatch: "#c25e10" },
  { id: "graphite", swatch: "#4a5363" },
];

export type MotionPref = "system" | "reduce";
export type Density = "comfortable" | "medium" | "compact";
export type NavTone = "dark" | "light" | "accent";
export type Backdrop = "none" | "paper" | "dots" | "gradient";
export const ZOOM = { min: 0.8, max: 1.4, step: 0.1 };
type Ctx = {
  mode: ThemeMode; setMode: (m: ThemeMode) => void; accent: Accent; setAccent: (a: Accent) => void; motion: MotionPref; setMotion: (m: MotionPref) => void;
  density: Density; setDensity: (d: Density) => void; zoom: number; setZoom: (z: number) => void;
  navTone: NavTone; setNavTone: (t: NavTone) => void; backdrop: Backdrop; setBackdrop: (b: Backdrop) => void;
  perf: PerfPref; setPerf: (p: PerfPref) => void; lite: boolean;
};

/** Cross-fade colours for a moment while the theme or accent changes. */
function animateThemeChange() {
  const root = document.documentElement;
  if (calmMotion()) return;
  root.classList.add("u-theme-anim");
  window.setTimeout(() => root.classList.remove("u-theme-anim"), 380);
}
const Ctx = createContext<Ctx | null>(null);

// Where the user last clicked: a light/dark switch spreads from there.
let lastPointer: { x: number; y: number; at: number } | null = null;
if (typeof window !== "undefined") {
  window.addEventListener("pointerdown", (e) => { lastPointer = { x: e.clientX, y: e.clientY, at: Date.now() }; }, true);
}

/** Switch light/dark with the new theme growing as a circle from the click
 *  (or from the top corner for a keyboard shortcut). */
function revealTheme(apply: () => void) {
  const doc = document as Document & { startViewTransition?: (cb: () => void) => { ready: Promise<void>; finished: Promise<void> } };
  const root = document.documentElement;
  if (!doc.startViewTransition || calmMotion()) { animateThemeChange(); apply(); return; }
  const rtl = root.dir === "rtl";
  const p = lastPointer && Date.now() - lastPointer.at < 1500 ? lastPointer : { x: rtl ? 40 : window.innerWidth - 40, y: 30 };
  const r = Math.hypot(Math.max(p.x, window.innerWidth - p.x), Math.max(p.y, window.innerHeight - p.y));
  root.classList.add("vt-theme");
  const vt = doc.startViewTransition(apply);
  vt.ready.then(() => {
    root.animate({ clipPath: [`circle(0px at ${p.x}px ${p.y}px)`, `circle(${r}px at ${p.x}px ${p.y}px)`] },
      { duration: 650, easing: "cubic-bezier(.55,.05,.25,1)", pseudoElement: "::view-transition-new(root)" });
  }).catch(() => {});
  vt.finished.finally(() => root.classList.remove("vt-theme"));
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>(() => {
    const v = storageGet("uniomr.theme");
    return v === "light" || v === "dark" ? v : "system";
  });
  const [accent, setAccentState] = useState<Accent>(() => {
    const v = storageGet("uniomr.accent");
    return ACCENTS.some((a) => a.id === v) ? (v as Accent) : "green";
  });
  const [perf, setPerfState] = useState<PerfPref>(readPerfPref);
  const [lite, setLite] = useState(() => applyPerf(readPerfPref()));
  const setPerf = (p: PerfPref) => { setPerfState(p); storageSet("uniomr.perf", p); setLite(applyPerf(p)); };
  const [motion, setMotionState] = useState<MotionPref>(() => (storageGet("uniomr.motion") === "reduce" ? "reduce" : "system"));
  const pick = <T extends string>(k: string, ok: readonly T[], d: T): T => { const v = storageGet(k); return ok.includes(v as T) ? (v as T) : d; };
  const [density, setDensityState] = useState<Density>(() => pick("uniomr.density", ["comfortable", "medium", "compact"] as const, "comfortable"));
  const [navTone, setNavToneState] = useState<NavTone>(() => pick("uniomr.navTone", ["dark", "light", "accent"] as const, "dark"));
  const [backdrop, setBackdropState] = useState<Backdrop>(() => pick("uniomr.backdrop", ["none", "paper", "dots", "gradient"] as const, "none"));
  const [zoom, setZoomState] = useState<number>(() => { const z = Number(storageGet("uniomr.zoom")); return z >= ZOOM.min && z <= ZOOM.max ? z : 1; });
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.density = density;
    root.dataset.navtone = navTone;
    root.dataset.backdrop = backdrop;
    root.style.setProperty("zoom", zoom === 1 ? "" : String(zoom));
  }, [density, navTone, backdrop, zoom]);
  // Ctrl + / Ctrl − / Ctrl 0: text size for the whole app.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const step = e.key === "+" || e.key === "=" ? 1 : e.key === "-" || e.key === "_" ? -1 : e.key === "0" ? 0 : null;
      if (step == null) return;
      e.preventDefault();
      setZoomState((z) => {
        const n = step === 0 ? 1 : Math.round(Math.min(ZOOM.max, Math.max(ZOOM.min, z + step * ZOOM.step)) * 10) / 10;
        storageSet("uniomr.zoom", String(n));
        window.dispatchEvent(new CustomEvent("uniomr:zoom", { detail: n }));
        return n;
      });
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  useEffect(() => {
    const root = document.documentElement;
    if (motion === "reduce") root.setAttribute("data-motion", "reduce");
    else root.removeAttribute("data-motion");
  }, [motion]);
  useEffect(() => {
    const root = document.documentElement;
    if (mode === "system") root.removeAttribute("data-theme");
    else root.setAttribute("data-theme", mode);
  }, [mode]);
  useEffect(() => {
    const root = document.documentElement;
    if (accent === "green") root.removeAttribute("data-accent");
    else root.setAttribute("data-accent", accent);
  }, [accent]);
  const setMotion = (m: MotionPref) => {
    setMotionState(m);
    storageSet("uniomr.motion", m);
  };
  const setMode = (m: ThemeMode) => {
    const apply = () => {
      const root = document.documentElement;
      if (m === "system") root.removeAttribute("data-theme"); else root.setAttribute("data-theme", m);
      flushSync(() => setModeState(m));
    };
    storageSet("uniomr.theme", m);
    // Only a real light <-> dark change gets the circle.
    const wasDark = document.documentElement.dataset.theme ? document.documentElement.dataset.theme === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches;
    const willDark = m === "system" ? window.matchMedia("(prefers-color-scheme: dark)").matches : m === "dark";
    if (wasDark !== willDark) revealTheme(apply);
    else { animateThemeChange(); apply(); }
  };
  // Shift+D (or the user's own key): light <-> dark.
  useEffect(() => {
    const on = () => {
      const set = document.documentElement.dataset.theme;
      const dark = set ? set === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches;
      const m: ThemeMode = dark ? "light" : "dark";
      storageSet("uniomr.theme", m);
      revealTheme(() => { document.documentElement.setAttribute("data-theme", m); flushSync(() => setModeState(m)); });
    };
    window.addEventListener("uniomr:toggle-theme", on);
    return () => window.removeEventListener("uniomr:toggle-theme", on);
  }, []);
  const setAccent = (a: Accent) => {
    animateThemeChange();
    setAccentState(a);
    storageSet("uniomr.accent", a);
  };
  const setDensity = (d: Density) => { setDensityState(d); storageSet("uniomr.density", d); };
  const setNavTone = (t: NavTone) => { animateThemeChange(); setNavToneState(t); storageSet("uniomr.navTone", t); };
  const setBackdrop = (b: Backdrop) => { animateThemeChange(); setBackdropState(b); storageSet("uniomr.backdrop", b); };
  const setZoom = (z: number) => { setZoomState(z); storageSet("uniomr.zoom", String(z)); };
  return <Ctx.Provider value={{ mode, setMode, accent, setAccent, motion, setMotion, density, setDensity, zoom, setZoom, navTone, setNavTone, backdrop, setBackdrop, perf, setPerf, lite }}>{children}</Ctx.Provider>;
}

export function useTheme() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useTheme outside provider");
  return v;
}
