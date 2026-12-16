import { useEffect, useRef, type RefObject } from "react";

/**
 * Mouse-wheel zoom for the sheet canvas (towards the cursor), plus panning:
 *  - wheel: zoom in/out
 *  - Shift + wheel: scroll up/down
 *  - drag with the left button on the grey desk or on an empty part of the
 *    paper, with the middle button anywhere, or with Space held: pan.
 *    The sheet moves with the mouse even when it fits in the window (the
 *    part of the drag the scrollbars can't take moves the sheet itself);
 *    double-click the grey desk to put it back in the middle.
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
    let pan: { x: number; y: number; sl: number; st: number; ox: number; oy: number } | null = null;
    let space = false;
    const content = () => el.firstElementChild as HTMLElement | null;
    const offset = () => { const t = (content()?.style.translate ?? "").split(" ").map(parseFloat); return { x: t[0] || 0, y: t[1] || 0 }; };
    const setOffset = (x: number, y: number) => {
      const c = content();
      if (!c) return;
      // Keep at least part of the sheet on screen.
      const lx = el.clientWidth * 0.45, ly = el.clientHeight * 0.45;
      x = Math.max(-lx, Math.min(lx, x)); y = Math.max(-ly, Math.min(ly, y));
      c.style.translate = Math.abs(x) < 0.5 && Math.abs(y) < 0.5 ? "" : `${x}px ${y}px`;
    };
    const onDown = (e: PointerEvent) => {
      const onBackground = e.target === el || (e.target as HTMLElement).dataset?.panArea === "1";
      if (e.button === 1 || (e.button === 0 && (onBackground || space))) {
        const o = offset();
        pan = { x: e.clientX, y: e.clientY, sl: el.scrollLeft, st: el.scrollTop, ox: o.x, oy: o.y };
        el.style.cursor = "grabbing";
        if (e.button === 1 || space) { e.preventDefault(); e.stopPropagation(); }
      }
    };
    const onMove = (e: PointerEvent) => {
      if (!pan) return;
      const dx = e.clientX - pan.x, dy = e.clientY - pan.y;
      // Scroll first; whatever the scrollbars can't take moves the sheet.
      const maxL = el.scrollWidth - el.clientWidth, maxT = el.scrollHeight - el.clientHeight;
      const wantL = pan.sl - dx, wantT = pan.st - dy;
      el.scrollLeft = Math.max(0, Math.min(maxL, wantL));
      el.scrollTop = Math.max(0, Math.min(maxT, wantT));
      const restX = wantL < 0 ? -wantL : wantL > maxL ? maxL - wantL : 0;
      const restY = wantT < 0 ? -wantT : wantT > maxT ? maxT - wantT : 0;
      setOffset(pan.ox + restX, pan.oy + restY);
    };
    const onUp = () => {
      pan = null;
      el.style.cursor = space ? "grab" : "";
    };
    const onDbl = (e: MouseEvent) => { if (e.target === el) setOffset(0, 0); };
    const typing = (t: EventTarget | null) => !!(t as HTMLElement)?.closest?.("input, textarea, select, [contenteditable=true]");
    const kd = (e: KeyboardEvent) => { if (e.code === "Space" && !typing(e.target) && !e.repeat) { space = true; el.style.cursor = "grab"; e.preventDefault(); } };
    const ku = (e: KeyboardEvent) => { if (e.code === "Space") { space = false; if (!pan) el.style.cursor = ""; } };
    el.addEventListener("dblclick", onDbl);
    window.addEventListener("keydown", kd);
    window.addEventListener("keyup", ku);
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("pointerdown", onDown, true);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("pointerdown", onDown, true);
      el.removeEventListener("dblclick", onDbl);
      window.removeEventListener("keydown", kd);
      window.removeEventListener("keyup", ku);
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
