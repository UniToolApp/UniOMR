import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { storageGet, storageSet } from "./utils";

export type ThemeMode = "light" | "dark" | "system";
export type Accent = "green" | "blue" | "orange" | "graphite";
export const ACCENTS: { id: Accent; swatch: string }[] = [
  { id: "green", swatch: "#2e7d57" },
  { id: "blue", swatch: "#2b5fb3" },
  { id: "orange", swatch: "#c25e10" },
  { id: "graphite", swatch: "#4a5363" },
];

export type MotionPref = "system" | "reduce";
type Ctx = { mode: ThemeMode; setMode: (m: ThemeMode) => void; accent: Accent; setAccent: (a: Accent) => void; motion: MotionPref; setMotion: (m: MotionPref) => void };

/** Cross-fade colours for a moment while the theme or accent changes. */
function animateThemeChange() {
  const root = document.documentElement;
  if (root.dataset.motion === "reduce") return;
  root.classList.add("u-theme-anim");
  window.setTimeout(() => root.classList.remove("u-theme-anim"), 380);
}
const Ctx = createContext<Ctx | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>(() => {
    const v = storageGet("uniomr.theme");
    return v === "light" || v === "dark" ? v : "system";
  });
  const [accent, setAccentState] = useState<Accent>(() => {
    const v = storageGet("uniomr.accent");
    return ACCENTS.some((a) => a.id === v) ? (v as Accent) : "green";
  });
  const [motion, setMotionState] = useState<MotionPref>(() => (storageGet("uniomr.motion") === "reduce" ? "reduce" : "system"));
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
    animateThemeChange();
    setModeState(m);
    storageSet("uniomr.theme", m);
  };
  const setAccent = (a: Accent) => {
    animateThemeChange();
    setAccentState(a);
    storageSet("uniomr.accent", a);
  };
  return <Ctx.Provider value={{ mode, setMode, accent, setAccent, motion, setMotion }}>{children}</Ctx.Provider>;
}

export function useTheme() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useTheme outside provider");
  return v;
}
