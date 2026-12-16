import { Lock } from "lucide-react";
import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import type { Block, Design, Issue, Layout } from "@/lib/types";
import { cn } from "@/lib/utils";
import { isResizable } from "./blockMeta";

export const PX_PER_MM = 96 / 25.4; // CSS pixels per millimetre at 100% zoom
const SNAP = 0.5;
const snap = (v: number) => Math.round(v / SNAP) * SNAP;

type Drag = { id: string; group: string[]; mode: "move" | "resize"; startX: number; startY: number; dx: number; dy: number; moved: boolean; free: boolean };
type Rect = { x: number; y: number; w: number; h: number };
type Guides = { xs: number[]; ys: number[]; sameW?: boolean; sameH?: boolean };

/** Snap distance in millimetres for alignment guides. */
const GUIDE_MM = 1.6;

function nearest(values: number[], targets: number[]): { delta: number; at: number } | null {
  let best: { delta: number; at: number } | null = null;
  for (const v of values)
    for (const t of targets) {
      const d = t - v;
      if (Math.abs(d) <= GUIDE_MM && (!best || Math.abs(d) < Math.abs(best.delta))) best = { delta: d, at: t };
    }
  return best;
}

/**
 * Smart guides: snap the dragged block's edges/centre to other blocks, the page
 * centre and the margins (like design tools), and report the lines to draw.
 */
function applyGuides(r: Rect, mode: Drag["mode"], others: Rect[], page: { W: number; H: number; m: number }): { r: Rect; g: Guides } {
  const xT = [page.m, page.W - page.m, page.W / 2, ...others.flatMap((o) => [o.x, o.x + o.w, o.x + o.w / 2])];
  const yT = [page.m, page.H - page.m, ...others.flatMap((o) => [o.y, o.y + o.h, o.y + o.h / 2])];
  const g: Guides = { xs: [], ys: [] };
  const out = { ...r };
  if (mode === "move") {
    const sx = nearest([r.x, r.x + r.w / 2, r.x + r.w], xT);
    if (sx) { out.x += sx.delta; g.xs.push(sx.at); }
    const sy = nearest([r.y, r.y + r.h / 2, r.y + r.h], yT);
    if (sy) { out.y += sy.delta; g.ys.push(sy.at); }
  } else {
    // Match another block's width/height first ("same size"), else snap edges.
    const sw = nearest([r.w], others.map((o) => o.w));
    if (sw) { out.w += sw.delta; g.sameW = true; } else {
      const sx = nearest([r.x + r.w], xT);
      if (sx) { out.w += sx.delta; g.xs.push(sx.at); }
    }
    const sh = nearest([r.h], others.map((o) => o.h));
    if (sh) { out.h += sh.delta; g.sameH = true; } else {
      const sy = nearest([r.y + r.h], yT);
      if (sy) { out.h += sy.delta; g.ys.push(sy.at); }
    }
    if (g.sameW) g.xs.push(out.x, out.x + out.w);
    if (g.sameH) g.ys.push(out.y, out.y + out.h);
  }
  return { r: out, g };
}

export interface CanvasProps {
  design: Design;
  layout?: Layout;
  png?: string;
  issues: Issue[];
  zoom: number;
  /** Selected element ids; the last one is the primary selection. */
  selection: string[];
  rendering: boolean;
  /** ``additive``: Shift/Ctrl+click toggles the element in the selection. */
  onSelect: (id?: string, additive?: boolean) => void;
  onChangeBlock: (id: string, patch: Partial<Block>) => void;
  onMoveGroup: (ids: string[], dx: number, dy: number) => void;
  sameSizeLabel?: { w: string; h: string };
}

/**
 * The page is a physical object, so the canvas is always laid out
 * left-to-right in millimetres regardless of the UI language.
 * The background is the engine's real PDF render; the overlay only provides
 * selection, drag handles and alignment guides (hold Alt to move freely).
 */
export function Canvas({ design, layout, png, issues, zoom, selection, rendering, onSelect, onChangeBlock, onMoveGroup, sameSizeLabel }: CanvasProps) {
  const selected = selection[selection.length - 1];
  const [drag, setDrag] = useState<Drag>();
  const dragRef = useRef<Drag | undefined>(undefined);
  dragRef.current = drag;
  const scale = PX_PER_MM * zoom;
  const W = design.page.orientation === "landscape" ? 297 : 210;
  const H = design.page.orientation === "landscape" ? 210 : 297;
  const rects = new Map((layout?.blocks ?? []).map((r) => [r.id, r]));
  const errorBlocks = new Set(issues.filter((i) => i.level === "error").flatMap((i) => [i.block, i.other]).filter(Boolean) as string[]);

  const rectOf = (b: Block): Rect => {
    const r = rects.get(b.id);
    let w = "w" in b ? b.w : r?.w ?? 10;
    let h = "h" in b ? b.h : r?.h ?? 10;
    if (b.type === "qr") {
      w = b.size;
      h = r?.h ?? b.size;
    }
    return { x: b.x, y: b.y, w, h };
  };

  /** Rect of the dragged block after drag + guides, and the guides to draw. */
  const live = (d: Drag): { r: Rect; g: Guides } | null => {
    const b = design.blocks.find((x) => x.id === d.id);
    if (!b) return null;
    const base = rectOf(b);
    const raw = d.mode === "move"
      ? { ...base, x: base.x + d.dx, y: base.y + d.dy }
      : { ...base, w: Math.max(10, base.w + d.dx), h: Math.max(5, base.h + d.dy) };
    if (d.free) return { r: raw, g: { xs: [], ys: [] } };
    const others = design.blocks.filter((x) => !d.group.includes(x.id)).map(rectOf);
    return applyGuides(raw, d.mode, others, { W, H, m: design.page.margin });
  };

  useEffect(() => {
    if (!drag) return;
    const move = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const dx = snap((e.clientX - d.startX) / scale);
      const dy = snap((e.clientY - d.startY) / scale);
      setDrag({ ...d, dx, dy, free: e.altKey, moved: d.moved || Math.abs(e.clientX - d.startX) + Math.abs(e.clientY - d.startY) > 3 });
    };
    const up = () => {
      const d = dragRef.current;
      setDrag(undefined);
      if (!d || !d.moved || (d.dx === 0 && d.dy === 0)) return;
      const res = live(d);
      if (!res) return;
      const r = res.r;
      const b = design.blocks.find((x) => x.id === d.id);
      if (d.mode === "move" && d.group.length > 1 && b) onMoveGroup(d.group, +(r.x - b.x).toFixed(2), +(r.y - b.y).toFixed(2));
      else if (d.mode === "move") onChangeBlock(d.id, { x: +r.x.toFixed(2), y: +r.y.toFixed(2) });
      else onChangeBlock(d.id, { w: +r.w.toFixed(2), h: +r.h.toFixed(2) } as Partial<Block>);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drag, design.blocks, onChangeBlock, scale]);

  const liveDrag = drag && drag.moved ? live(drag) : null;

  const start = (e: RPointerEvent, id: string, mode: Drag["mode"]) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    if (mode === "move" && (e.shiftKey || e.ctrlKey || e.metaKey)) {
      onSelect(id, true);
      return;
    }
    const inSel = selection.includes(id);
    if (!inSel) onSelect(id);
    const group = (inSel && mode === "move" ? selection : [id]).filter((x) => !design.blocks.find((b) => b.id === x)?.locked);
    if (!group.includes(id)) return; // locked: select only
    setDrag({ id, group, mode, startX: e.clientX, startY: e.clientY, dx: 0, dy: 0, moved: false, free: e.altKey });
  };

  return (
    <div dir="ltr" data-pan-area="1" className="relative mx-auto my-8 shrink-0 cursor-grab bg-white shadow-[0_1px_3px_rgba(0,0,0,.12),0_8px_30px_rgba(0,0,0,.10)]" style={{ width: W * scale, height: H * scale }} onPointerDown={() => onSelect(undefined)}>
      {png && <img src={`data:image/png;base64,${png}`} alt="" draggable={false} className="pointer-events-none absolute inset-0 size-full select-none" />}
      {rendering && <div className="absolute end-2 top-2 rounded bg-black/60 px-2 py-0.5 text-[11px] text-white">…</div>}
      {/* Margin guide */}
      <div className="pointer-events-none absolute border border-dashed border-sky-400/35" style={{ left: design.page.margin * scale, top: design.page.margin * scale, right: design.page.margin * scale, bottom: design.page.margin * scale }} />
      {design.blocks.map((b) => {
        let { x, y, w, h } = rectOf(b);
        if (drag?.id === b.id && liveDrag) ({ x, y, w, h } = liveDrag.r);
        else if (liveDrag && drag && drag.mode === "move" && drag.group.includes(b.id)) {
          // Other selected elements follow the dragged one.
          const lead = design.blocks.find((z) => z.id === drag.id);
          if (lead) { x += liveDrag.r.x - lead.x; y += liveDrag.r.y - lead.y; }
        }
        const sel = selection.includes(b.id);
        const primary = selected === b.id;
        const err = errorBlocks.has(b.id);
        return (
          <div
            key={b.id}
            data-block={b.id}
            onPointerDown={(e) => start(e, b.id, "move")}
            className={cn(
              "absolute rounded-[3px] transition-[box-shadow,background-color]", b.locked ? "cursor-default" : "cursor-move",
              sel ? "bg-accent/5 ring-2 ring-accent" : "hover:bg-accent/5 hover:ring-1 hover:ring-accent/60",
              err && !sel && "bg-red-500/10 ring-2 ring-red-500/80",
              err && sel && "ring-red-500",
              drag?.id === b.id && "bg-accent/10",
            )}
            style={{ left: x * scale, top: y * scale, width: w * scale, height: h * scale }}
          >
            {primary && selection.length === 1 && (
              <div className="pointer-events-none absolute -top-5 left-0 whitespace-nowrap rounded bg-accent-strong px-1.5 py-px font-mono text-[10px] text-white">
                {x.toFixed(1)}, {y.toFixed(1)} · {w.toFixed(1)}×{h.toFixed(1)} mm
              </div>
            )}
            {b.locked && (
              <div className="pointer-events-none absolute right-0.5 top-0.5 rounded bg-fg/70 p-0.5 text-white" aria-hidden>
                <Lock className="size-2.5" />
              </div>
            )}
            {primary && selection.length === 1 && !b.locked && isResizable(b) && (
              <div
                onPointerDown={(e) => start(e, b.id, "resize")}
                className="absolute -bottom-1.5 -right-1.5 size-3 cursor-nwse-resize rounded-sm border-2 border-white bg-accent shadow"
                aria-label="Resize"
              />
            )}
          </div>
        );
      })}
      {liveDrag && (
        <div className="pointer-events-none absolute inset-0">
          {liveDrag.g.xs.map((gx, i) => <div key={`x${i}`} className="absolute inset-y-0 w-px bg-rose-500" style={{ left: gx * scale }} />)}
          {liveDrag.g.ys.map((gy, i) => <div key={`y${i}`} className="absolute inset-x-0 h-px bg-rose-500" style={{ top: gy * scale }} />)}
          {(liveDrag.g.sameW || liveDrag.g.sameH) && (
            <div className="absolute rounded-full bg-rose-500 px-2 py-0.5 text-[11px] font-medium text-white shadow"
              style={{ left: (liveDrag.r.x + liveDrag.r.w) * scale + 6, top: (liveDrag.r.y + liveDrag.r.h) * scale + 6 }}>
              {[liveDrag.g.sameW && (sameSizeLabel?.w ?? "= W"), liveDrag.g.sameH && (sameSizeLabel?.h ?? "= H")].filter(Boolean).join(" · ")}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
