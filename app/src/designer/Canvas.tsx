import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import type { Block, Design, Issue, Layout } from "@/lib/types";
import { cn } from "@/lib/utils";
import { isResizable } from "./blockMeta";

export const PX_PER_MM = 96 / 25.4; // CSS pixels per millimetre at 100% zoom
const SNAP = 0.5;
const snap = (v: number) => Math.round(v / SNAP) * SNAP;

type Drag = { id: string; mode: "move" | "resize"; startX: number; startY: number; dx: number; dy: number; moved: boolean };

export interface CanvasProps {
  design: Design;
  layout?: Layout;
  png?: string;
  issues: Issue[];
  zoom: number;
  selected?: string;
  rendering: boolean;
  onSelect: (id?: string) => void;
  onChangeBlock: (id: string, patch: Partial<Block>) => void;
}

/**
 * The page is a physical object, so the canvas is always laid out
 * left-to-right in millimetres regardless of the UI language.
 * The background is the engine's real PDF render; the overlay only provides
 * selection and drag handles.
 */
export function Canvas({ design, layout, png, issues, zoom, selected, rendering, onSelect, onChangeBlock }: CanvasProps) {
  const [drag, setDrag] = useState<Drag>();
  const dragRef = useRef<Drag | undefined>(undefined);
  dragRef.current = drag;
  const scale = PX_PER_MM * zoom;
  const W = design.page.orientation === "landscape" ? 297 : 210;
  const H = design.page.orientation === "landscape" ? 210 : 297;
  const rects = new Map((layout?.blocks ?? []).map((r) => [r.id, r]));
  const errorBlocks = new Set(issues.filter((i) => i.level === "error").flatMap((i) => [i.block, i.other]).filter(Boolean) as string[]);

  useEffect(() => {
    if (!drag) return;
    const move = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const dx = snap((e.clientX - d.startX) / scale);
      const dy = snap((e.clientY - d.startY) / scale);
      setDrag({ ...d, dx, dy, moved: d.moved || Math.abs(e.clientX - d.startX) + Math.abs(e.clientY - d.startY) > 3 });
    };
    const up = () => {
      const d = dragRef.current;
      setDrag(undefined);
      if (!d || !d.moved || (d.dx === 0 && d.dy === 0)) return;
      const b = design.blocks.find((x) => x.id === d.id);
      if (!b) return;
      if (d.mode === "move") onChangeBlock(d.id, { x: +(b.x + d.dx).toFixed(2), y: +(b.y + d.dy).toFixed(2) });
      else if ("w" in b) onChangeBlock(d.id, { w: Math.max(10, +(b.w + d.dx).toFixed(2)), h: Math.max(5, +(b.h + d.dy).toFixed(2)) } as Partial<Block>);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
  }, [drag, design.blocks, onChangeBlock, scale]);

  const start = (e: RPointerEvent, id: string, mode: Drag["mode"]) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    onSelect(id);
    setDrag({ id, mode, startX: e.clientX, startY: e.clientY, dx: 0, dy: 0, moved: false });
  };

  return (
    <div dir="ltr" className="relative mx-auto my-8 shrink-0 bg-white shadow-[0_1px_3px_rgba(0,0,0,.12),0_8px_30px_rgba(0,0,0,.10)]" style={{ width: W * scale, height: H * scale }} onPointerDown={() => onSelect(undefined)}>
      {png && <img src={`data:image/png;base64,${png}`} alt="" draggable={false} className="pointer-events-none absolute inset-0 size-full select-none" />}
      {rendering && <div className="absolute end-2 top-2 rounded bg-black/60 px-2 py-0.5 text-[11px] text-white">…</div>}
      {/* Margin guide */}
      <div className="pointer-events-none absolute border border-dashed border-sky-400/35" style={{ left: design.page.margin * scale, top: design.page.margin * scale, right: design.page.margin * scale, bottom: design.page.margin * scale }} />
      {design.blocks.map((b) => {
        const r = rects.get(b.id);
        let w = "w" in b ? b.w : r?.w ?? 10;
        let h = "h" in b ? b.h : r?.h ?? 10;
        if (b.type === "qr") {
          w = b.size;
          h = r?.h ?? b.size;
        }
        let x = b.x;
        let y = b.y;
        if (drag?.id === b.id) {
          if (drag.mode === "move") {
            x += drag.dx;
            y += drag.dy;
          } else {
            w = Math.max(10, w + drag.dx);
            h = Math.max(5, h + drag.dy);
          }
        }
        const sel = selected === b.id;
        const err = errorBlocks.has(b.id);
        return (
          <div
            key={b.id}
            data-block={b.id}
            onPointerDown={(e) => start(e, b.id, "move")}
            className={cn(
              "absolute cursor-move rounded-[3px] transition-[box-shadow,background-color]",
              sel ? "bg-teal-500/5 ring-2 ring-teal-600" : "hover:bg-teal-500/5 hover:ring-1 hover:ring-teal-600/60",
              err && !sel && "bg-red-500/10 ring-2 ring-red-500/80",
              err && sel && "ring-red-500",
              drag?.id === b.id && "bg-teal-500/10",
            )}
            style={{ left: x * scale, top: y * scale, width: w * scale, height: h * scale }}
          >
            {sel && (
              <div className="pointer-events-none absolute -top-5 left-0 whitespace-nowrap rounded bg-teal-700 px-1.5 py-px font-mono text-[10px] text-white">
                {x.toFixed(1)}, {y.toFixed(1)} · {w.toFixed(1)}×{h.toFixed(1)} mm
              </div>
            )}
            {sel && isResizable(b) && (
              <div
                onPointerDown={(e) => start(e, b.id, "resize")}
                className="absolute -bottom-1.5 -right-1.5 size-3 cursor-nwse-resize rounded-sm border-2 border-white bg-teal-600 shadow"
                aria-label="Resize"
              />
            )}
          </div>
        );
      })}
    </div>
  );
}
