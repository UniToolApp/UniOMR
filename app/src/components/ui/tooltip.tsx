import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { portalHost } from "./overlay";

/**
 * One tooltip for the whole app, drawn in its own style. Any element with a
 * ``title`` gets it: the title is moved to ``data-tip`` (so the browser's
 * own grey tooltip never shows) and displayed here after a short delay.
 */
export function TooltipLayer() {
  const [tip, setTip] = useState<{ text: string; x: number; y: number; below: boolean; host: HTMLElement } | null>(null);
  useEffect(() => {
    let timer: number | undefined;
    let current: HTMLElement | null = null;
    const adopt = (el: HTMLElement) => {
      const t = el.getAttribute("title");
      if (t) {
        el.setAttribute("data-tip", t);
        el.removeAttribute("title");
        if (!el.getAttribute("aria-label") && !el.textContent?.trim()) el.setAttribute("aria-label", t);
      }
      return el.getAttribute("data-tip");
    };
    const over = (e: PointerEvent) => {
      const el = (e.target as Element | null)?.closest?.("[title],[data-tip]") as HTMLElement | null;
      if (el === current) return;
      current = el;
      window.clearTimeout(timer);
      setTip(null);
      if (!el) return;
      const text = adopt(el);
      if (!text) return;
      timer = window.setTimeout(() => {
        const r = el.getBoundingClientRect();
        const below = r.top < 48;
        setTip({ text, x: r.left + r.width / 2, y: below ? r.bottom + 8 : r.top - 8, below, host: portalHost(el) });
      }, 380);
    };
    const hide = () => {
      window.clearTimeout(timer);
      current = null;
      setTip(null);
    };
    document.addEventListener("pointerover", over);
    document.addEventListener("pointerdown", hide, true);
    window.addEventListener("scroll", hide, true);
    window.addEventListener("blur", hide);
    return () => {
      document.removeEventListener("pointerover", over);
      document.removeEventListener("pointerdown", hide, true);
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("blur", hide);
    };
  }, []);
  if (!tip) return null;
  return createPortal(
    <div role="tooltip" className="pointer-events-none fixed z-[200] max-w-72 rounded-md bg-[#161b24] px-2.5 py-1.5 text-[12px] leading-snug text-white shadow-[0_8px_24px_-6px_rgb(0_0_0/0.45)]"
      style={{ left: Math.min(Math.max(tip.x, 150), window.innerWidth - 150), top: tip.y, transform: `translate(-50%, ${tip.below ? "0" : "-100%"})` }} dir="auto">
      {tip.text}
    </div>,
    tip.host,
  );
}
