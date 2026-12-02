import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

/** Long-press: a ring fills around the element (data-pressing) and after
 *  `ms` the callback runs. A short press stays an ordinary click. Returns
 *  handlers for the element and `consumed()` to swallow the click that
 *  follows a long press. */
export function useLongPress(onLong: (el: HTMLElement, e: PointerEvent) => void, ms = 480) {
  const timer = useRef<number>(0);
  const fired = useRef(false);
  const cancel = useCallback((el?: HTMLElement | null) => {
    window.clearTimeout(timer.current);
    el?.removeAttribute("data-pressing");
  }, []);
  const onPointerDown = useCallback((e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    const el = e.currentTarget;
    const native = e.nativeEvent;
    fired.current = false;
    el.setAttribute("data-pressing", "");
    const x0 = e.clientX, y0 = e.clientY;
    const move = (ev: PointerEvent) => { if (Math.hypot(ev.clientX - x0, ev.clientY - y0) > 8) stop(); };
    const stop = () => {
      cancel(el);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
    timer.current = window.setTimeout(() => {
      fired.current = true;
      stop();
      navigator.vibrate?.(12);
      onLong(el, native);
    }, ms);
  }, [cancel, ms, onLong]);
  const consumed = useCallback(() => {
    if (!fired.current) return false;
    fired.current = false;
    return true;
  }, []);
  return { onPointerDown, consumed };
}

/** FLIP: elements with [data-flip] inside the container glide from their
 *  previous place to the new one, but ONLY when `order` (a signature of the
 *  items' order) changed. Anything else that moves them (fonts loading, a
 *  resize, zoom, the bar moving or shrinking) just updates the record, so
 *  icons never fly around on their own. */
export function useFlip(ref: RefObject<HTMLElement | null>, skip: string | null | undefined, order: string) {
  const pos = useRef(new Map<string, { x: number; y: number }>());
  const last = useRef(order);
  useLayoutEffect(() => {
    const changed = last.current !== order;
    last.current = order;
    const zoom = parseFloat(getComputedStyle(document.documentElement).zoom || "1") || 1;
    const els = ref.current?.querySelectorAll<HTMLElement>("[data-flip]") ?? [];
    const next = new Map<string, { x: number; y: number }>();
    els.forEach((el) => {
      const k = el.dataset.flip!;
      const r = el.getBoundingClientRect();
      const p = { x: r.left / zoom, y: r.top / zoom };
      next.set(k, p);
      const before = pos.current.get(k);
      if (changed && before && k !== skip && (Math.abs(before.x - p.x) > 1 || Math.abs(before.y - p.y) > 1)) {
        el.animate([{ translate: `${before.x - p.x}px ${before.y - p.y}px` }, { translate: "0 0" }],
          { duration: 260, easing: "cubic-bezier(0.22,1,0.36,1)" });
      }
    });
    pos.current = next;
  });
}

/** Offset of `el` inside `box` in CSS pixels (unaffected by zoom or display
 *  scaling, unlike getBoundingClientRect). */
export function offsetWithin(el: HTMLElement, box: HTMLElement) {
  let x = 0, y = 0;
  for (let n: HTMLElement | null = el; n && n !== box; n = n.offsetParent as HTMLElement | null) {
    x += n.offsetLeft;
    y += n.offsetTop;
    if (!box.contains(n.offsetParent)) break;
  }
  return { x, y, w: el.offsetWidth, h: el.offsetHeight };
}

/** While arranging: dragging an item over a sibling of the same group moves
 *  it there. Items carry data-arrange="<group>:<key>". */
export function useArrangeDrag(onMove: (group: string, from: string, to: string) => void) {
  const [dragKey, setDragKey] = useState<string | null>(null);
  const start = useCallback((group: string, key: string) => {
    setDragKey(key);
    const move = (ev: PointerEvent) => {
      const el = (document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null)?.closest<HTMLElement>("[data-arrange]");
      if (!el) return;
      const [g, k] = el.dataset.arrange!.split(":");
      if (g === group && k !== key) onMove(group, key, k);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setDragKey(null);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }, [onMove]);
  return { dragKey, start };
}

/** Leave arrange mode with Escape or a click outside `ref`. */
export function useExitArrange(active: boolean, ref: RefObject<HTMLElement | null>, exit: () => void) {
  useEffect(() => {
    if (!active) return;
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") exit(); };
    const down = (e: PointerEvent) => {
      const t = e.target as HTMLElement;
      if (!ref.current?.contains(t) && !t.closest("[data-arrange-keep]")) exit();
    };
    window.addEventListener("keydown", key);
    window.addEventListener("pointerdown", down, true);
    return () => { window.removeEventListener("keydown", key); window.removeEventListener("pointerdown", down, true); };
  }, [active, ref, exit]);
}
