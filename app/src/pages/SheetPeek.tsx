import { Expand, ImageOff } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/motion";
import { api } from "@/lib/engine";
import { useI18n } from "@/lib/i18n";
import type { PaperDetail } from "@/lib/types";
import { cn } from "@/lib/utils";

const LETTERS = "ABCDE";
// Recently viewed papers (image + bubble positions), so moving between cells is instant.
const cache = new Map<number, Promise<PaperDetail>>();
export function loadPaper(id: number): Promise<PaperDetail> {
  if (!cache.has(id)) {
    const p = api.scan.paper(id);
    p.catch(() => cache.delete(id));
    cache.set(id, p);
    if (cache.size > 40) cache.delete(cache.keys().next().value!);
  }
  return cache.get(id)!;
}
/** Forget a paper after its answers changed on the server. */
export function forgetPaper(id: number) { cache.delete(id); }

export type PeekFocus = { kind: "q"; q: number } | { kind: "id" };

/** The student's own sheet, zoomed to the selected question (or the ID
 *  grid), with the current answer circled. Click "full page" to see it all. */
export function SheetPeek({ paperId, focus, value, keyLetters, height = 210 }:
  { paperId: number; focus: PeekFocus; value?: string | null; keyLetters?: string; height?: number }) {
  const { t } = useI18n();
  const [data, setData] = useState<PaperDetail | null>(null);
  const [failed, setFailed] = useState(false);
  const [full, setFull] = useState(false);
  const [boxW, setBoxW] = useState(520);
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    let live = true;
    setFailed(false);
    loadPaper(paperId).then((d) => live && setData(d), () => live && setFailed(true));
    return () => { live = false; };
  }, [paperId]);
  useEffect(() => {
    if (!el) return;
    const ro = new ResizeObserver(() => setBoxW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);

  const current = data && data.paper.id === paperId ? data : null;
  if (failed || (current && !current.image)) {
    return <div className="flex items-center justify-center gap-2 rounded-lg border border-dashed border-border text-[12.5px] text-muted" style={{ height }}><ImageOff className="size-4" />{t("peek.noImage")}</div>;
  }
  if (!current) return <div style={{ height }}><Skeleton className="size-full rounded-lg" /></div>;

  const [W, H] = current.page_mm ?? [210, 297];
  const aligned = !!current.aligned;
  // Area to show, in page millimetres.
  let area = { x0: 0, y0: 0, x1: W, y1: H };
  let row: [number, number, number][] | undefined;
  if (aligned && focus.kind === "q") {
    row = current.bubbles?.[String(focus.q)];
    if (row?.length) {
      const xs = row.map((b) => b[0]), y = row[0][1], r = row[0][2];
      area = { x0: Math.min(...xs) - r - 14, x1: Math.max(...xs) + r + 6, y0: y - r - 7, y1: y + r + 7 };
    }
  } else if (aligned && focus.kind === "id" && current.id_bubbles?.length) {
    const pts = current.id_bubbles.flatMap((f) => f.columns.flat());
    const r = pts[0]?.[2] ?? 2;
    // Include the boxes above the grid where the number is written by hand.
    const top = Math.min(...pts.map((p) => p[1]));
    area = { x0: Math.min(...pts.map((p) => p[0])) - r - 5, x1: Math.max(...pts.map((p) => p[0])) + r + 5,
      y0: Math.max(0, top - r - 17), y1: Math.max(...pts.map((p) => p[1])) + r + 3 };
  }
  // Fit the area into the box, centred.
  const s = Math.min(boxW / (area.x1 - area.x0), height / (area.y1 - area.y0));
  const tx = boxW / 2 - ((area.x0 + area.x1) / 2) * s;
  const ty = height / 2 - ((area.y0 + area.y1) / 2) * s;

  const overlay = (
    <svg className="pointer-events-none absolute inset-0 size-full" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
      {row && (
        <>
          <rect x={row[0][0] - row[0][2] - 1.6} y={row[0][1] - row[0][2] - 1.6} rx={1.4}
            width={row[row.length - 1][0] - row[0][0] + 2 * row[0][2] + 3.2} height={2 * row[0][2] + 3.2}
            fill="none" stroke="#7c3aed" strokeWidth={0.45} strokeDasharray="1.4 0.8" />
          {row.map(([cx, cy, r], i) => {
            const L = LETTERS[i];
            const on = !!value && value.includes(L);
            return (
              <g key={i}>
                {on && <circle key={`${value}-${i}`} className="u-pop" cx={cx} cy={cy} r={r + 0.9} fill="none" stroke="#2563eb" strokeWidth={0.55} />}
                {keyLetters?.includes(L) && <text x={cx} y={cy - r - 1.1} textAnchor="middle" fontSize={2.3} fontWeight={700} fill="#1f7a4d">✓</text>}
              </g>
            );
          })}
        </>
      )}
    </svg>
  );

  return (
    <div className="relative">
      <div ref={setEl} dir="ltr" className="relative overflow-hidden rounded-lg border border-border bg-white shadow-inner" style={{ height }}>
        {aligned ? (
          <div className="absolute start-0 top-0 origin-top-left" style={{ width: W * s, height: H * s, transform: `translate(${tx}px, ${ty}px)`, transition: "transform 320ms var(--ease-out), width 320ms var(--ease-out), height 320ms var(--ease-out)" }}>
            <img src={`data:image/jpeg;base64,${current.image}`} alt="" draggable={false} className="block size-full select-none" />
            {overlay}
          </div>
        ) : (
          <img src={`data:image/jpeg;base64,${current.image}`} alt="" className="mx-auto h-full object-contain" />
        )}
      </div>
      <Button size="sm" variant="secondary" className="absolute bottom-2 end-2 h-7 bg-surface/90 px-2 text-[12px] shadow-sm backdrop-blur" onClick={() => setFull(true)}>
        <Expand />{t("peek.full")}
      </Button>
      <Dialog open={full} onClose={() => setFull(false)} title={`${current.paper.full_name ?? current.paper.student_number_read ?? "#" + paperId}`} className="w-[min(96vw,980px)]">
        <div dir="ltr" className="relative mx-auto max-w-[900px] bg-white shadow">
          <img src={`data:image/jpeg;base64,${current.image}`} alt="" className={cn("block w-full")} />
          {aligned && overlay}
        </div>
      </Dialog>
    </div>
  );
}
