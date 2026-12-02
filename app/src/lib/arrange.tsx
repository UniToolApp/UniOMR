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
 *  previous place to the new one whenever the order changes. */
export function useFlip(ref: RefObject<HTMLElement | null>, skip?: string | null) {
  const pos = useRef(new Map<string, DOMRect>());
  useLayoutEffect(() => {
    const els = ref.current?.querySelectorAll<HTMLElement>("[data-flip]") ?? [];
    const next = new Map<string, DOMRect>();
    els.forEach((el) => {
      const k = el.dataset.flip!;
      const r = el.getBoundingClientRect();
      next.set(k, r);
      const before = pos.current.get(k);
      if (before && k !== skip && (Math.abs(before.left - r.left) > 1 || Math.abs(before.top - r.top) > 1)) {
        el.animate([{ translate: `${before.left - r.left}px ${before.top - r.top}px` }, { translate: "0 0" }],
          { duration: 280, easing: "cubic-bezier(0.22,1,0.36,1)" });
      }
    });
    pos.current = next;
  });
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
