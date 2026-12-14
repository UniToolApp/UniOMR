import { useEffect, useRef } from "react";
import { useConfirm } from "@/components/ui/confirm";
import { useI18n } from "./i18n";
import { getLeaveBlocker, requestLeave, setLeaveBlocker } from "./router";

// Links in the sidebar and elsewhere are plain hash anchors: catch them first.
if (typeof window !== "undefined") {
  window.addEventListener("click", (e) => {
    if (!getLeaveBlocker() || e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey) return;
    const a = (e.target as HTMLElement).closest?.("a[href^='#']") as HTMLAnchorElement | null;
    if (!a) return;
    const href = a.getAttribute("href")!;
    if (href === window.location.hash) return;
    e.preventDefault();
    e.stopPropagation();
    requestLeave(() => { window.location.hash = href; });
  }, true);
}

/** While `dirty`, leaving the page (links, navigate(), tabs, closing the
 *  window) asks first. */
export function useUnsavedGuard(dirty: boolean, message?: string) {
  const confirm = useConfirm();
  const { t } = useI18n();
  const asking = useRef(false);
  useEffect(() => {
    if (!dirty) return;
    const mine = (go: () => void) => {
      if (asking.current) return;
      asking.current = true;
      void confirm({ title: t("guard.title"), message: message ?? t("guard.body"), ok: t("guard.leave"), cancel: t("guard.stay"), danger: true })
        .then((ok) => { asking.current = false; if (ok) { if (getLeaveBlocker() === mine) setLeaveBlocker(null); go(); } });
    };
    setLeaveBlocker(mine);
    const unload = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", unload);
    return () => { if (getLeaveBlocker() === mine) setLeaveBlocker(null); window.removeEventListener("beforeunload", unload); };
  }, [dirty, message, confirm, t]);
}
