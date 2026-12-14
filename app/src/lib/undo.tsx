import { useCallback, useEffect } from "react";
import { useToast } from "@/components/ui/toast";
import { useI18n } from "./i18n";

/** One step that can be taken back: a key edit, a curve, a settings save… */
type Step = { label: string; undo: () => Promise<unknown> | unknown; at: number };
const stack: Step[] = [];
const MAX = 20;

/** Record a change that can be undone: shows a toast with "Undo" and puts it
 *  on the stack Ctrl+Z takes from. */
export function useUndo() {
  const toast = useToast();
  const { t } = useI18n();
  return useCallback((label: string, undo: Step["undo"]) => {
    const step: Step = { label, undo, at: Date.now() };
    stack.push(step);
    if (stack.length > MAX) stack.shift();
    toast("success", label, { duration: 7000, action: { label: t("undo.action"), run: () => void runStep(step, toast, t) } });
  }, [toast, t]);
}

async function runStep(step: Step, toast: ReturnType<typeof useToast>, t: ReturnType<typeof useI18n>["t"]) {
  const i = stack.indexOf(step);
  if (i < 0) return; // already undone
  stack.splice(i, 1);
  try {
    await step.undo();
    toast("info", t("undo.done", { what: step.label }));
    window.dispatchEvent(new CustomEvent("uniomr:undone"));
  } catch (e) { toast("error", (e as Error).message); }
}

/** Ctrl+Z anywhere outside a text field undoes the last recorded change. */
export function useUndoKey() {
  const toast = useToast();
  const { t } = useI18n();
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.code !== "KeyZ") return;
      const el = e.target as HTMLElement;
      if (el.closest("input, textarea, select, [contenteditable=true]") || el.closest("[data-own-undo]")) return;
      const step = stack[stack.length - 1];
      if (!step) { toast("info", t("undo.nothing")); return; }
      e.preventDefault();
      void runStep(step, toast, t);
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [toast, t]);
}

/** Refresh when something is undone (the undone change may be on screen). */
export function useOnUndone(fn: () => void) {
  useEffect(() => {
    window.addEventListener("uniomr:undone", fn);
    return () => window.removeEventListener("uniomr:undone", fn);
  });
}
