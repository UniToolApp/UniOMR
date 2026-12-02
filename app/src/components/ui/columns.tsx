import { Check, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type ReactNode, type PointerEvent as RPointerEvent } from "react";
import { useContextMenu, type MenuItem } from "./contextmenu";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/** Table columns the user arranges: drag a header to move it, drag its edge
 *  to resize, double-click the edge to fit the content, right-click any
 *  header to show / hide columns. Saved per table on this computer. */
export interface ColumnDef<T> {
  key: string;
  label: ReactNode;
  width: number;
  render: (row: T) => ReactNode;
  className?: string;
  required?: boolean; // cannot be hidden
}

interface Saved { order: string[]; hidden: string[]; widths: Record<string, number> }

export function useColumns<T>(tableId: string, defs: ColumnDef<T>[]) {
  const { t } = useI18n();
  const menu = useContextMenu();
  const storeKey = `uniomr.cols.${tableId}`;
  const [saved, setSaved] = useState<Saved>(() => {
    try {
      return { order: [], hidden: [], widths: {}, ...JSON.parse(localStorage.getItem(storeKey) || "{}") };
    } catch {
      return { order: [], hidden: [], widths: {} };
    }
  });
  useEffect(() => {
    try { localStorage.setItem(storeKey, JSON.stringify(saved)); } catch { /* ignore */ }
  }, [saved, storeKey]);
  const [dragging, setDragging] = useState<string | null>(null);
  const [live, setLive] = useState<{ key: string; w: number } | null>(null);

  const cols = useMemo(() => {
    const idx = (k: string) => { const i = saved.order.indexOf(k); return i < 0 ? 1000 + defs.findIndex((d) => d.key === k) : i; };
    return [...defs].sort((a, b) => idx(a.key) - idx(b.key)).filter((d) => !saved.hidden.includes(d.key))
      .map((d) => ({ ...d, w: live?.key === d.key ? live.w : saved.widths[d.key] ?? d.width }));
  }, [defs, saved, live]);

  const moveTo = useCallback((from: string, to: string) => {
    if (from === to) return;
    setSaved((s) => {
      const keys = (s.order.length ? s.order.filter((k) => defs.some((d) => d.key === k)) : []).concat(defs.map((d) => d.key).filter((k) => !s.order.includes(k)));
      const a = keys.indexOf(from), b = keys.indexOf(to);
      keys.splice(b, 0, keys.splice(a, 1)[0]);
      return { ...s, order: keys };
    });
  }, [defs]);

  const resizeStart = (key: string, e: RPointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const th = (e.currentTarget as HTMLElement).closest("th")!;
    const rtl = getComputedStyle(th).direction === "rtl";
    const x0 = e.clientX, w0 = th.getBoundingClientRect().width;
    let w = w0;
    const move = (ev: PointerEvent) => {
      w = Math.max(48, Math.min(640, w0 + (rtl ? x0 - ev.clientX : ev.clientX - x0)));
      setLive({ key, w });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setLive(null);
      setSaved((s) => ({ ...s, widths: { ...s.widths, [key]: Math.round(w) } }));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  /** Double-click the edge: as wide as the widest cell (header included). */
  const autofit = (key: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const table = (e.currentTarget as HTMLElement).closest("table")!;
    let max = 0;
    table.querySelectorAll<HTMLElement>(`[data-col="${key}"] > .u-cell`).forEach((el) => { max = Math.max(max, el.scrollWidth); });
    setSaved((s) => ({ ...s, widths: { ...s.widths, [key]: Math.max(56, Math.min(640, Math.ceil(max + 30))) } }));
  };

  const headerMenu = (e: React.MouseEvent) => {
    const items: MenuItem[] = [{ heading: t("col.menu") }];
    for (const d of defs) {
      const shown = !saved.hidden.includes(d.key);
      items.push({
        label: d.label, icon: shown ? Check : undefined, disabled: d.required,
        onClick: () => setSaved((s) => ({ ...s, hidden: shown ? [...s.hidden, d.key] : s.hidden.filter((k) => k !== d.key) })),
      });
    }
    items.push({ separator: true }, { label: t("col.reset"), icon: RotateCcw, onClick: () => setSaved({ order: [], hidden: [], widths: {} }) });
    menu(e, items);
  };

  const colgroup = (lead?: number) => (
    <colgroup>
      {lead != null && <col style={{ width: lead }} />}
      {cols.map((c) => <col key={c.key} style={{ width: c.w }} />)}
    </colgroup>
  );

  const headers = cols.map((c) => (
    <th key={c.key} data-col={c.key} draggable onContextMenu={headerMenu}
      onDragStart={(e) => { setDragging(c.key); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", c.key); }}
      onDragEnd={() => setDragging(null)}
      onDragOver={(e) => { if (dragging) { e.preventDefault(); moveTo(dragging, c.key); } }}
      className={cn("group/th relative cursor-grab select-none px-3 py-2 text-start font-medium transition-[background-color,opacity] duration-200 active:cursor-grabbing",
        dragging === c.key && "bg-accent-soft opacity-70")}>
      <div className="u-cell truncate">{c.label}</div>
      <span role="separator" aria-orientation="vertical" onPointerDown={(e) => resizeStart(c.key, e)} onDoubleClick={(e) => autofit(c.key, e)}
        onClick={(e) => e.stopPropagation()} draggable={false} onDragStart={(e) => e.preventDefault()}
        className="absolute inset-y-1 end-0 z-10 w-2 cursor-col-resize">
        <span className={cn("absolute inset-y-0 end-0 w-[2px] rounded bg-accent transition-opacity", live?.key === c.key ? "opacity-100" : "opacity-0 group-hover/th:opacity-50")} />
      </span>
    </th>
  ));

  const cells = (row: T) => cols.map((c) => (
    <td key={c.key} data-col={c.key} className={cn("overflow-hidden px-3 py-2", c.className)}>
      <div className="u-cell truncate">{c.render(row)}</div>
    </td>
  ));

  const width = cols.reduce((a, c) => a + c.w, 0);
  return { cols, colgroup, headers, cells, headerMenu, width };
}
