/** A card that opens when the pointer rests on its anchor and stays open while
 *  the pointer moves onto it, so its buttons can be used. */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { portalHost } from "./overlay";
import { cn } from "@/lib/utils";

export function HoverCard({ children, content, width = 320, delay = 380, className }: {
  children: ReactNode; content: () => ReactNode; width?: number; delay?: number; className?: string;
}) {
  const anchor = useRef<HTMLSpanElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ x: number; y: number; above: boolean } | null>(null);
  const tOpen = useRef(0), tClose = useRef(0);
  const show = useCallback(() => {
    window.clearTimeout(tClose.current);
    window.clearTimeout(tOpen.current);
    tOpen.current = window.setTimeout(() => setOpen(true), delay);
  }, [delay]);
  const hide = useCallback(() => {
    window.clearTimeout(tOpen.current);
    tClose.current = window.setTimeout(() => setOpen(false), 140);
  }, []);
  useEffect(() => () => { window.clearTimeout(tOpen.current); window.clearTimeout(tClose.current); }, []);
  useLayoutEffect(() => {
    if (!open || !anchor.current) return;
    const place = () => {
      const r = anchor.current!.getBoundingClientRect();
      const h = card.current?.offsetHeight ?? 260;
      const vw = window.innerWidth, vh = window.innerHeight;
      const above = r.bottom + h + 12 > vh && r.top > vh - r.bottom;
      const rtl = document.documentElement.dir === "rtl";
      let x = rtl ? r.right - width : r.left;
      x = Math.max(8, Math.min(vw - width - 8, x));
      const y = above ? Math.max(8, r.top - h - 8) : Math.min(r.bottom + 8, vh - h - 8);
      setPos({ x, y, above });
    };
    place();
    const id = requestAnimationFrame(place); // after the card measured itself
    // The content can load after opening: keep the card on screen as it grows.
    const ro = new ResizeObserver(place);
    if (card.current) ro.observe(card.current);
    const close = () => setOpen(false);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => { cancelAnimationFrame(id); ro.disconnect(); window.removeEventListener("scroll", close, true); window.removeEventListener("resize", close); };
  }, [open, width]);
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [open]);
  return (
    <>
      <span ref={anchor} onPointerEnter={show} onPointerLeave={hide} onFocus={show} onBlur={hide} className={cn("cursor-default", className)}>{children}</span>
      {open && createPortal(
        <div ref={card} role="tooltip" onPointerEnter={() => window.clearTimeout(tClose.current)} onPointerLeave={hide}
          onClick={(e) => e.stopPropagation()}
          className={cn("u-scale-in fixed z-[180] overflow-hidden rounded-xl border border-border bg-surface text-fg shadow-2xl", !pos && "invisible")}
          style={{ width, left: pos?.x ?? 0, top: pos?.y ?? 0, transformOrigin: pos?.above ? "bottom" : "top" }}>
          {content()}
        </div>,
        portalHost(anchor.current),
      )}
    </>
  );
}
