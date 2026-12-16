/** Keyboard shortcuts per page, and the user's own key bindings.
 *
 *  An action is bound to an element by `data-shortcut="<id>"`: pressing its
 *  keys clicks the element (or focuses it, for a text box) when it is on the
 *  screen. Navigation actions run directly. A binding is one combination
 *  ("Ctrl+Shift+R", "C", "/") or two keys in a row ("G R"). Keys are read by
 *  their physical position (KeyboardEvent.code), so they work the same on an
 *  Arabic keyboard layout. */
import { useEffect, useState } from "react";
import type { TKey } from "./i18n";
import { navigate } from "./router";
import { storageGet, storageSet } from "./utils";

export type Scope = "global" | "results" | "scan" | "review" | "exams" | "exam" | "students" | "reports";
export interface ShortcutAction { id: string; scope: Scope; label: TKey; keys: string; run?: () => void }

const go = (p: string) => () => navigate(p);
export const ACTIONS: ShortcutAction[] = [
  { id: "go.dashboard", scope: "global", label: "sk.go.dashboard", keys: "G D", run: go("/dashboard") },
  { id: "go.exams", scope: "global", label: "sk.go.exams", keys: "G E", run: go("/exams") },
  { id: "go.scan", scope: "global", label: "sk.go.scan", keys: "G S", run: go("/scan") },
  { id: "go.results", scope: "global", label: "sk.go.results", keys: "G R", run: go("/results") },
  { id: "go.reports", scope: "global", label: "sk.go.reports", keys: "G P", run: go("/reports") },
  { id: "go.students", scope: "global", label: "sk.go.students", keys: "G T", run: go("/students") },
  { id: "go.designer", scope: "global", label: "sk.go.designer", keys: "G N", run: go("/templates") },
  { id: "go.settings", scope: "global", label: "sk.go.settings", keys: "G ,", run: go("/settings") },
  { id: "theme.toggle", scope: "global", label: "sk.theme", keys: "Shift+D" },
  { id: "results.curve", scope: "results", label: "sk.results.curve", keys: "C" },
  { id: "results.present", scope: "results", label: "sk.results.present", keys: "P" },
  { id: "results.search", scope: "results", label: "sk.search", keys: "/" },
  { id: "scan.import", scope: "scan", label: "sk.scan.import", keys: "I" },
  { id: "scan.processAll", scope: "scan", label: "sk.scan.processAll", keys: "R" },
  { id: "scan.retry", scope: "scan", label: "sk.scan.retry", keys: "Shift+R" },
  { id: "scan.phone", scope: "scan", label: "sk.scan.phone", keys: "M" },
  { id: "review.approve", scope: "review", label: "sk.review.approve", keys: "Ctrl+Enter" },
  { id: "review.back", scope: "review", label: "sk.review.back", keys: "Esc" },
  { id: "exams.new", scope: "exams", label: "sk.exams.new", keys: "N" },
  { id: "exam.scan", scope: "exam", label: "sk.exam.scan", keys: "S" },
  { id: "exam.results", scope: "exam", label: "sk.exam.results", keys: "R" },
  { id: "students.add", scope: "students", label: "sk.students.add", keys: "N" },
  { id: "students.import", scope: "students", label: "sk.students.import", keys: "I" },
  { id: "students.search", scope: "students", label: "sk.search", keys: "/" },
];

/** The page's scope from the route. */
export function scopeOf(route: string[]): Scope | null {
  const [p, a, b] = route;
  if (p === "scan") return b === "review" ? "review" : "scan";
  if (p === "exams") return a ? "exam" : "exams";
  if (p === "results" || p === "students" || p === "reports") return p;
  return null;
}

// ----------------------------------------------------------- bindings

const KEY = "uniomr.shortcuts";
const EVT = "uniomr:shortcuts-changed";
type Custom = Record<string, string>;
function readCustom(): Custom {
  try { return JSON.parse(storageGet(KEY) || "{}") as Custom; } catch { return {}; }
}
export function bindingOf(id: string, custom = readCustom()): string {
  const a = ACTIONS.find((x) => x.id === id);
  return id in custom ? custom[id] : a?.keys ?? "";
}
export function setBinding(id: string, keys: string | null) {
  const c = readCustom();
  if (keys === null) delete c[id];
  else c[id] = keys;
  storageSet(KEY, JSON.stringify(c));
  window.dispatchEvent(new Event(EVT));
}
export function resetAllBindings() { storageSet(KEY, "{}"); window.dispatchEvent(new Event(EVT)); }
export function isCustom(id: string) { return id in readCustom(); }

export function useBindings(): Custom {
  const [c, setC] = useState(readCustom);
  useEffect(() => {
    const on = () => setC(readCustom());
    window.addEventListener(EVT, on);
    window.addEventListener("storage", on);
    return () => { window.removeEventListener(EVT, on); window.removeEventListener("storage", on); };
  }, []);
  return c;
}

/** Actions of the same scope (or global) already using these keys. */
export function conflicts(id: string, keys: string, custom = readCustom()): ShortcutAction[] {
  const me = ACTIONS.find((a) => a.id === id);
  if (!keys || !me) return [];
  return ACTIONS.filter((a) => a.id !== id && bindingOf(a.id, custom) === keys &&
    (a.scope === me.scope || a.scope === "global" || me.scope === "global"));
}

// ----------------------------------------------------------- key names

const CODE_NAMES: Record<string, string> = {
  Slash: "/", Comma: ",", Period: ".", Semicolon: ";", Quote: "'", BracketLeft: "[", BracketRight: "]", Backslash: "\\",
  Minus: "-", Equal: "=", Backquote: "`", Space: "Space", Enter: "Enter", Backspace: "Backspace", Delete: "Delete",
  Tab: "Tab", Escape: "Esc", ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→", Home: "Home", End: "End",
  PageUp: "PageUp", PageDown: "PageDown",
};
/** The key itself (no modifiers), or null for a modifier alone. */
export function keyName(e: KeyboardEvent): string | null {
  const c = e.code;
  if (/^(Control|Shift|Alt|Meta)/.test(c) || !c) return null;
  if (c.startsWith("Key")) return c.slice(3);
  if (c.startsWith("Digit")) return c.slice(5);
  if (c.startsWith("Numpad") && /\d$/.test(c)) return c.slice(-1);
  if (/^F\d+$/.test(c)) return c;
  return CODE_NAMES[c] ?? null;
}
export function comboOf(e: KeyboardEvent): string | null {
  const k = keyName(e);
  if (!k) return null;
  return [e.ctrlKey || e.metaKey ? "Ctrl" : "", e.altKey ? "Alt" : "", e.shiftKey ? "Shift" : "", k].filter(Boolean).join("+");
}
/** "G R" -> [["G"], ["R"]]; "Ctrl+Shift+R" -> [["Ctrl","Shift","R"]]. */
export function parts(keys: string): string[][] {
  return keys ? keys.split(" ").map((s) => s.split("+")) : [];
}

// ----------------------------------------------------------- runtime

function visible(el: HTMLElement) {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && !el.closest("[inert]");
}
export function targetOf(id: string): HTMLElement | null {
  for (const el of document.querySelectorAll<HTMLElement>(`[data-shortcut="${id}"]`)) if (visible(el)) return el;
  return null;
}
function fire(a: ShortcutAction): boolean {
  if (a.run) { a.run(); return true; }
  if (a.id === "theme.toggle") { window.dispatchEvent(new Event("uniomr:toggle-theme")); return true; }
  const el = targetOf(a.id);
  if (!el || (el as HTMLButtonElement).disabled) return false;
  if (el.matches("input, textarea")) { el.focus(); (el as HTMLInputElement).select?.(); }
  else el.click();
  el.animate?.([{ transform: "scale(.94)" }, { transform: "scale(1)" }], { duration: 180, easing: "ease-out" });
  return true;
}

/** Listens for every binding; mount once. */
export function useShortcutRuntime(route: string[]) {
  const custom = useBindings();
  const scope = scopeOf(route);
  useEffect(() => {
    let pending: string | null = null;
    let timer = 0;
    const live = ACTIONS.filter((a) => a.scope === "global" || a.scope === scope)
      .map((a) => ({ a, keys: bindingOf(a.id, custom) })).filter((x) => x.keys);
    const down = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat) return;
      const t = e.target as HTMLElement;
      // Escape in a search box: first clears it, then leaves it.
      if (e.key === "Escape" && t instanceof HTMLInputElement && !t.closest("dialog, [role=dialog], [role=listbox]")
        && (t.type === "search" || t.dataset.hint === "search" || /\.search$/.test(t.dataset.shortcut ?? ""))) {
        e.preventDefault();
        if (t.value) {
          // Through the native setter so React's onChange sees it.
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(t, "");
          t.dispatchEvent(new Event("input", { bubbles: true }));
        } else t.blur();
        return;
      }
      const typing = !!t.closest?.("input, textarea, select, [contenteditable=true]");
      if (document.querySelector("dialog[open], [data-block-shortcuts]")) return;
      const combo = comboOf(e);
      if (!combo) return;
      // Plain keys don't fire while typing; Ctrl/Alt combinations do.
      if (typing && !/^(Ctrl|Alt)\+/.test(combo)) return;
      const seq = pending ? `${pending} ${combo}` : null;
      const hit = (seq && live.find((x) => x.keys === seq)) || live.find((x) => x.keys === combo);
      const starts = live.some((x) => x.keys.startsWith(`${combo} `));
      window.clearTimeout(timer);
      if (hit && (hit.keys === seq || !starts)) {
        pending = null;
        if (fire(hit.a)) e.preventDefault();
        return;
      }
      if (starts) {
        pending = combo;
        e.preventDefault();
        timer = window.setTimeout(() => { pending = null; }, 1100);
        return;
      }
      pending = null;
    };
    window.addEventListener("keydown", down);
    return () => { window.removeEventListener("keydown", down); window.clearTimeout(timer); };
  }, [custom, scope]);
}
