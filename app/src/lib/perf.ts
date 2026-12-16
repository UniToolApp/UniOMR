import { storageGet } from "./utils";

/** Performance mode. "auto" picks "lite" on weak machines (few CPU cores or
 *  little memory); "lite" always turns off the costly effects (glass blur,
 *  page morphs, the dock's magnification, count-up numbers, staggered lists);
 *  "full" always keeps them. Applied as data-perf="lite" on <html>. */
export type PerfPref = "auto" | "lite" | "full";

export function readPerfPref(): PerfPref {
  const v = storageGet("uniomr.perf");
  return v === "lite" || v === "full" ? v : "auto";
}

/** A rough guess whether this machine struggles with heavy UI effects. */
export function weakDevice(): boolean {
  if (typeof navigator === "undefined") return false;
  const cores = navigator.hardwareConcurrency || 4;
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  return cores <= 4 || (mem != null && mem <= 4);
}

export function applyPerf(pref: PerfPref = readPerfPref()) {
  const lite = pref === "lite" || (pref === "auto" && weakDevice());
  const root = document.documentElement;
  if (lite) root.setAttribute("data-perf", "lite");
  else root.removeAttribute("data-perf");
  return lite;
}

/** True in lite mode. */
export function liteMode(): boolean {
  return typeof document !== "undefined" && document.documentElement.dataset.perf === "lite";
}

/** True when decorative motion should be skipped: the app's "reduce motion"
 *  setting, the system's, or lite mode. */
export function calmMotion(): boolean {
  if (typeof window === "undefined") return true;
  return document.documentElement.dataset.motion === "reduce" || liteMode()
    || !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}
