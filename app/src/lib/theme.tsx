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

type Ctx = { mode: ThemeMode; setMode: (m: ThemeMode) => void; accent: Accent; setAccent: (a: Accent) => void };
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
  const setMode = (m: ThemeMode) => {
    setModeState(m);
    storageSet("uniomr.theme", m);
  };
  const setAccent = (a: Accent) => {
    setAccentState(a);
    storageSet("uniomr.accent", a);
  };
  return <Ctx.Provider value={{ mode, setMode, accent, setAccent }}>{children}</Ctx.Provider>;
}

export function useTheme() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useTheme outside provider");
  return v;
}
