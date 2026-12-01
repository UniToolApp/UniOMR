import { useEffect, useRef, type RefObject } from "react";

/**
 * Mouse-wheel zoom for the sheet canvas (towards the cursor), plus panning:
 *  - wheel: zoom in/out
 *  - Shift + wheel: scroll up/down
 *  - drag on the empty grey area (or middle mouse button anywhere): pan
 */
export function useZoomPan(scrollRef: RefObject<HTMLDivElement | null>, zoom: number, setZoom: (z: number) => void, min = 0.3, max = 3) {
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const pending = useRef<{ mx: number; my: number; cx: number; cy: number; z0: number } | null>(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (e.shiftKey) {
        e.preventDefault();
        el.scrollTop += e.deltaY;
        el.scrollLeft += e.deltaX;
        return;
      }
      e.preventDefault();
      const z0 = zoomRef.current;
      const step = Math.min(1.25, Math.max(0.8, Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0015))));
      const z1 = Math.max(min, Math.min(max, +(z0 * step).toFixed(3)));
      if (z1 === z0) return;
      const r = el.getBoundingClientRect();
      const mx = e.clientX - r.left;
      const my = e.clientY - r.top;
      // Remember the content point under the cursor; restore it after re-render.
      pending.current = { mx, my, cx: el.scrollLeft + mx, cy: el.scrollTop + my, z0 };
      setZoom(z1);
    };
    let pan: { x: number; y: number; sl: number; st: number } | null = null;
    const onDown = (e: PointerEvent) => {
      const onBackground = e.target === el || (e.target as HTMLElement).dataset?.panArea === "1";
      if (e.button === 1 || (e.button === 0 && onBackground)) {
        pan = { x: e.clientX, y: e.clientY, sl: el.scrollLeft, st: el.scrollTop };
        el.style.cursor = "grabbing";
        if (e.button === 1) e.preventDefault();
      }
    };
    const onMove = (e: PointerEvent) => {
      if (!pan) return;
      el.scrollLeft = pan.sl - (e.clientX - pan.x);
      el.scrollTop = pan.st - (e.clientY - pan.y);
    };
    const onUp = () => {
      pan = null;
      el.style.cursor = "";
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("pointerdown", onDown);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [scrollRef, setZoom, min, max]);

  // After the zoom has been applied, keep the point under the cursor fixed.
  useEffect(() => {
    const el = scrollRef.current;
    const p = pending.current;
    if (!el || !p) return;
    pending.current = null;
    const k = zoom / p.z0;
    el.scrollLeft = p.cx * k - p.mx;
    el.scrollTop = p.cy * k - p.my;
  }, [zoom, scrollRef]);
}
