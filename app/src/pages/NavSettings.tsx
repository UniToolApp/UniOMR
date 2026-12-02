import { Eye, EyeOff, GripVertical, Lock, Maximize2, RotateCcw } from "lucide-react";
import { useLayoutEffect, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, Field, Segmented, Switch } from "@/components/ui/misc";
import { NAV_LOCKED, orderedNav } from "@/components/shell/Sidebar";
import { useI18n } from "@/lib/i18n";
import { NAV_WIDTH, useNavPrefs, type NavPosition, type NavSize } from "@/lib/navprefs";
import { cn } from "@/lib/utils";

/** "Customise the interface": where the navigation sits, its size, the
 *  order of the pages, hidden pages, the pinned exam and focus mode. */
export function NavSettings() {
  const { t, lang } = useI18n();
  const { prefs, set, reset, setFocus } = useNavPrefs();
  const rtl = lang === "ar";
  // Right / left as the user sees them (start is the right in Arabic).
  const posOptions: { value: NavPosition; label: string }[] = [
    { value: rtl ? "start" : "end", label: t("nav.pos.right") },
    { value: rtl ? "end" : "start", label: t("nav.pos.left") },
    { value: "top", label: t("nav.pos.top") },
    { value: "bottom", label: t("nav.pos.bottom") },
  ];
  return (
    <Card className="lg:col-span-2">
      <CardHeader title={t("nav.custom")} description={t("nav.customHint")}
        actions={<Button size="sm" variant="ghost" onClick={reset}><RotateCcw />{t("nav.reset")}</Button>} />
      <div className="grid gap-6 p-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="flex flex-col gap-5">
          <Preview rtl={rtl} />
          <Field label={t("nav.position")}>
            <Segmented<NavPosition> value={prefs.position} onChange={(v) => set({ position: v })} options={posOptions} />
          </Field>
          <Field label={t("nav.size")}>
            <Segmented<NavSize> value={prefs.size} onChange={(v) => set({ size: v })} options={[
              { value: "full", label: t("nav.size.full") }, { value: "mini", label: t("nav.size.mini") }, { value: "auto", label: t("nav.size.auto") },
            ]} />
          </Field>
          {(prefs.position === "start" || prefs.position === "end") && prefs.size !== "mini" && (
            <Field label={`${t("nav.width")} — ${prefs.width}px`}>
              <input type="range" min={NAV_WIDTH.min} max={NAV_WIDTH.max} step={4} value={prefs.width}
                onChange={(e) => set({ width: Number(e.target.value) }, false)} className="w-full accent-[var(--accent)]" />
              <p className="mt-1 text-[12px] text-muted">{t("nav.widthHint")}</p>
            </Field>
          )}
          <Switch checked={prefs.pinLast} onChange={(v) => set({ pinLast: v })} label={t("nav.pinLast")} />
          <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-surface-2/60 p-3">
            <div>
              <div className="text-[13px] font-semibold">{t("nav.focus")}</div>
              <div className="text-[12px] text-muted">{t("nav.focusHint")}</div>
            </div>
            <Button size="sm" onClick={() => setFocus(true)}><Maximize2 />{t("nav.focusTry")}</Button>
          </div>
        </div>
        <OrderEditor />
      </div>
    </Card>
  );
}

/** A small screen with the bar on it. Drag the bar to any edge (the edge
 *  lights up) or click an edge. */
function Preview({ rtl }: { rtl: boolean }) {
  const { t } = useI18n();
  const { prefs, set } = useNavPrefs();
  const box = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ x: number; y: number; edge: NavPosition } | null>(null);
  // Physical edges for the four positions.
  const phys = (p: NavPosition): "left" | "right" | "top" | "bottom" =>
    p === "top" || p === "bottom" ? p : (p === "start") === rtl ? "right" : "left";
  const toPos = (e: "left" | "right" | "top" | "bottom"): NavPosition =>
    e === "top" || e === "bottom" ? e : (e === "right") === rtl ? "start" : "end";
  const nearest = (x: number, y: number): NavPosition => {
    const r = box.current!.getBoundingClientRect();
    const d = { left: x - r.left, right: r.right - x, top: y - r.top, bottom: r.bottom - y };
    return toPos((Object.keys(d) as (keyof typeof d)[]).reduce((a, b) => (d[a] <= d[b] ? a : b)));
  };
  const start = (e: RPointerEvent) => {
    e.preventDefault();
    const move = (ev: PointerEvent) => {
      const r = box.current!.getBoundingClientRect();
      setDrag({ x: ev.clientX - r.left, y: ev.clientY - r.top, edge: nearest(ev.clientX, ev.clientY) });
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setDrag(null);
      set({ position: nearest(ev.clientX, ev.clientY) });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    move(e.nativeEvent);
  };
  const edge = phys(prefs.position);
  const mini = prefs.size === "mini", auto = prefs.size === "auto";
  const vertical = edge === "left" || edge === "right";
  const thick = vertical ? (mini ? 12 : Math.round(prefs.width / 6)) : 0;
  const bar = cn("absolute cursor-grab rounded-md bg-sidebar shadow-md transition-all duration-500 ease-[var(--ease-spring)] active:cursor-grabbing",
    auto && "opacity-40",
    edge === "left" && "inset-y-2 left-2", edge === "right" && "inset-y-2 right-2", edge === "top" && "inset-x-2 top-2 h-5",
    edge === "bottom" && "bottom-2 left-1/2 h-7 w-[58%] -translate-x-1/2 rounded-xl");
  return (
    <div className="flex flex-col gap-2">
      <div ref={box} className="relative h-[210px] w-full max-w-[440px] select-none overflow-hidden rounded-xl border border-border bg-canvas">
        {/* page content */}
        <div className="absolute flex flex-col gap-2 transition-all duration-500 ease-[var(--ease-out)]"
          style={{ left: edge === "left" ? thick + 16 : 12, right: edge === "right" ? thick + 16 : 12, top: edge === "top" ? 36 : 14, bottom: edge === "bottom" ? 44 : 14 }}>
          <div className="h-3 w-1/3 rounded bg-fg/15" />
          <div className="grid flex-1 grid-cols-3 gap-2">{[0, 1, 2].map((i) => <div key={i} className="rounded-md bg-surface shadow-sm" />)}</div>
          <div className="h-10 rounded-md bg-surface shadow-sm" />
        </div>
        {/* drop targets */}
        {(["left", "right", "top", "bottom"] as const).map((e) => {
          const on = drag ? phys(drag.edge) === e : false;
          return (
            <button key={e} type="button" aria-label={t(`nav.pos.${e}` as "nav.pos.left")} onClick={() => set({ position: toPos(e) })}
              className={cn("absolute z-10 transition-colors duration-200", on ? "bg-accent/35" : "hover:bg-accent/15",
                e === "left" && "inset-y-0 left-0 w-6", e === "right" && "inset-y-0 right-0 w-6", e === "top" && "inset-x-6 top-0 h-6", e === "bottom" && "inset-x-6 bottom-0 h-6")} />
          );
        })}
        {/* the bar */}
        {!drag && (
          <div role="button" tabIndex={-1} title={t("nav.dragHint")} onPointerDown={start} className={cn(bar, "z-20")} style={vertical ? { width: thick } : undefined}>
            {vertical && !mini && <div className="mx-auto mt-2 flex w-[70%] flex-col gap-1.5">{[0, 1, 2, 3, 4].map((i) => <div key={i} className={cn("h-1.5 rounded-full", i === 1 ? "bg-accent" : "bg-white/25")} />)}</div>}
            {vertical && mini && <div className="mt-2 flex flex-col items-center gap-1.5">{[0, 1, 2, 3].map((i) => <div key={i} className={cn("size-1.5 rounded-full", i === 1 ? "bg-accent" : "bg-white/30")} />)}</div>}
            {!vertical && <div className="flex h-full items-center justify-center gap-1.5">{[0, 1, 2, 3, 4, 5].map((i) => <div key={i} className={cn(edge === "bottom" ? "size-3 rounded-[5px]" : "h-1.5 w-5 rounded-full", i === 1 ? "bg-accent" : "bg-white/25")} />)}</div>}
          </div>
        )}
        {drag && (
          <div className="pointer-events-none absolute z-30 h-14 w-10 -translate-x-1/2 -translate-y-1/2 rotate-6 rounded-md bg-sidebar shadow-xl ring-2 ring-accent"
            style={{ left: drag.x, top: drag.y }} />
        )}
      </div>
      <p className="text-[12px] text-muted">{t("nav.dragHint")}</p>
    </div>
  );
}

/** Pages of each group: drag to reorder (the others make room), the eye to
 *  hide or show. Dashboard and Settings stay. */
function OrderEditor() {
  const { t } = useI18n();
  const { prefs, set } = useNavPrefs();
  const groups = orderedNav(prefs, true);
  const [dragKey, setDragKey] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const pos = useRef(new Map<string, number>());
  // FLIP: items glide to their new places when the order changes.
  useLayoutEffect(() => {
    const els = listRef.current?.querySelectorAll<HTMLElement>("[data-key]") ?? [];
    els.forEach((el) => {
      const k = el.dataset.key!;
      const top = el.getBoundingClientRect().top;
      const before = pos.current.get(k);
      if (before != null && before !== top && k !== dragKey) {
        el.animate([{ transform: `translateY(${before - top}px)` }, { transform: "none" }], { duration: 260, easing: "cubic-bezier(0.22,1,0.36,1)" });
      }
      pos.current.set(k, top);
    });
  });
  const move = (group: string, from: string, to: string) => {
    if (from === to) return;
    const keys = groups.find((g) => g.group === group)!.items.map((i) => i.key);
    const a = keys.indexOf(from), b = keys.indexOf(to);
    if (a < 0 || b < 0) return;
    keys.splice(b, 0, keys.splice(a, 1)[0]);
    set({ order: { ...prefs.order, [group]: keys } }, false);
  };
  const toggle = (key: string) => set({ hidden: prefs.hidden.includes(key) ? prefs.hidden.filter((k) => k !== key) : [...prefs.hidden, key] });
  return (
    <div ref={listRef} className="flex flex-col gap-4">
      <div className="text-[13px] font-semibold">{t("nav.order")}</div>
      <p className="-mt-3 text-[12px] text-muted">{t("nav.orderHint")}</p>
      {groups.map((g) => (
        <div key={g.group}>
          <div className="mb-1.5 text-[11.5px] font-semibold uppercase tracking-wide text-muted">{t(g.group)}</div>
          <ul className="flex flex-col gap-1">
            {g.items.map((it) => {
              const hidden = prefs.hidden.includes(it.key);
              const locked = NAV_LOCKED.includes(it.key);
              const Icon = it.icon;
              return (
                <li key={it.key} data-key={it.key} draggable
                  onDragStart={(e) => { setDragKey(it.key); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", it.key); }}
                  onDragEnd={() => setDragKey(null)}
                  onDragOver={(e) => { if (dragKey) { e.preventDefault(); move(g.group, dragKey, it.key); } }}
                  className={cn("flex cursor-grab items-center gap-3 rounded-lg border border-border bg-surface px-3 py-2 text-[13px] transition-[opacity,box-shadow,border-color] duration-200 active:cursor-grabbing",
                    dragKey === it.key && "border-accent opacity-60 shadow-lg ring-2 ring-accent/30", hidden && "opacity-50")}>
                  <GripVertical className="size-4 text-muted" />
                  <Icon className="size-4 text-accent" />
                  <span className={cn("flex-1", hidden && "line-through")}>{t(it.label)}</span>
                  {locked ? <Lock className="size-3.5 text-muted" aria-label={t("nav.locked")} /> : (
                    <button type="button" onClick={() => toggle(it.key)} title={t(hidden ? "nav.show" : "nav.hide")}
                      className="u-press flex size-7 items-center justify-center rounded-md text-muted hover:bg-surface-2 hover:text-fg">
                      <span key={hidden ? "h" : "v"} className="u-pop flex">{hidden ? <EyeOff className="size-4" /> : <Eye className="size-4" />}</span>
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}
