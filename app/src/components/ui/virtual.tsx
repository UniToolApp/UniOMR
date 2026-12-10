import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";

/** Table body that draws only the rows in view (plus a margin), so lists of
 *  hundreds or thousands of students stay instant. Row heights are learned
 *  from the screen (average of the drawn rows), so wrapping or Windows display
 *  scaling cannot make rows disappear. Use inside a scrolling container. */
export function VirtualRows<T>({ items, scrollRef, colSpan, estimate = 44, children }: {
  items: T[]; scrollRef: RefObject<HTMLElement | null>; colSpan: number; estimate?: number; children: (item: T, index: number) => ReactNode;
}) {
  const [view, setView] = useState({ top: 0, h: 800 });
  const [rowH, setRowH] = useState(estimate);
  // Re-measuring is capped between scroll events: with rows of different
  // heights the average moves as the window moves, which used to loop forever
  // ("Maximum update depth exceeded" and a blank screen).
  const fixes = useRef(0);
  const topRef = useRef<HTMLTableRowElement>(null);
  const endRef = useRef<HTMLTableRowElement>(null);
  useEffect(() => {
    const g = scrollRef.current;
    if (!g) return;
    let raf = 0;
    const on = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => { fixes.current = 0; setView({ top: g.scrollTop, h: g.clientHeight || 800 }); }); };
    on();
    g.addEventListener("scroll", on, { passive: true });
    const ro = new ResizeObserver(on);
    ro.observe(g);
    return () => { g.removeEventListener("scroll", on); ro.disconnect(); cancelAnimationFrame(raf); };
  }, [scrollRef]);
  const first = Math.max(0, Math.floor(view.top / rowH) - 10);
  const last = Math.min(items.length, Math.ceil((view.top + view.h) / rowH) + 10);
  useLayoutEffect(() => {
    const a = topRef.current, b = endRef.current;
    if (!a || !b || last <= first) return;
    const drawn = b.offsetTop - (a.offsetTop + a.offsetHeight);
    const avg = drawn / (last - first);
    if (avg > 8 && fixes.current < 3 && Math.abs(avg - rowH) > Math.max(4, rowH * 0.08)) { fixes.current++; setRowH(avg); }
  });
  return (
    <>
      <tr ref={topRef} aria-hidden style={{ height: first * rowH }}><td colSpan={colSpan} className="p-0" /></tr>
      {items.slice(first, last).map((it, k) => children(it, first + k))}
      <tr ref={endRef} aria-hidden style={{ height: (items.length - last) * rowH }}><td colSpan={colSpan} className="p-0" /></tr>
    </>
  );
}
