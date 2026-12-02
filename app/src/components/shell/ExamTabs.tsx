import { X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useFlip } from "@/lib/arrange";
import { api } from "@/lib/engine";
import { useI18n } from "@/lib/i18n";
import { navigate } from "@/lib/router";
import { cn } from "@/lib/utils";

/** Exams you have open, as tabs like a browser's. Clicking a tab shows the
 *  same page (scan, results, ...) for that exam; drag to reorder, × to close.
 *  The active tab has an underline that glides between tabs. */
const EXAM_PAGES = ["exams", "scan", "results", "reports"];
type Tab = { id: number; name: string };

function load(): Tab[] {
  try { return JSON.parse(localStorage.getItem("uniomr.tabs") || "[]"); } catch { return []; }
}

export function ExamTabs({ route }: { route: string[] }) {
  const { t } = useI18n();
  const [tabs, setTabs] = useState<Tab[]>(load);
  const [closing, setClosing] = useState<number | null>(null);
  const page = route[0];
  const id = Number(route[1]) || null;
  const onExamPage = EXAM_PAGES.includes(page);

  useEffect(() => { try { localStorage.setItem("uniomr.tabs", JSON.stringify(tabs)); } catch { /* ignore */ } }, [tabs]);
  // Opening an exam adds its tab (names come from the exam list).
  useEffect(() => {
    if (!onExamPage || !id || tabs.some((x) => x.id === id)) return;
    let alive = true;
    api.exams.list().then((xs) => {
      const e = xs.find((x) => x.id === id);
      if (alive && e) setTabs((cur) => (cur.some((x) => x.id === id) ? cur : [...cur, { id, name: e.name }].slice(-10)));
    }).catch(() => {});
    return () => { alive = false; };
  }, [id, onExamPage, tabs]);

  const ref = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<number | null>(null);
  useFlip(ref, drag == null ? null : String(drag));
  const [bar, setBar] = useState<{ left: number; width: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current?.querySelector<HTMLElement>("[data-active]");
    const box = ref.current?.getBoundingClientRect();
    if (!el || !box) return setBar(null);
    const r = el.getBoundingClientRect();
    setBar({ left: r.left - box.left + (ref.current?.scrollLeft ?? 0), width: r.width });
  }, [id, tabs, closing]);

  if (!onExamPage || tabs.length < 2) return null;
  const close = (x: Tab) => {
    setClosing(x.id);
    window.setTimeout(() => {
      setClosing(null);
      setTabs((cur) => {
        const i = cur.findIndex((y) => y.id === x.id);
        const next = cur.filter((y) => y.id !== x.id);
        if (x.id === id) {
          const n = next[Math.min(i, next.length - 1)];
          navigate(n ? `/${page}/${n.id}` : `/${page}`);
        }
        return next;
      });
    }, 220);
  };
  return (
    <div ref={ref} role="tablist" className="relative -mt-2 mb-4 flex items-end gap-1 overflow-x-auto border-b border-border">
      {bar && <span aria-hidden className="absolute bottom-0 h-[2px] rounded-full bg-accent transition-[left,width] duration-300 ease-[var(--ease-out)]" style={{ left: bar.left, width: bar.width }} />}
      {tabs.map((x) => (
        <div key={x.id} data-flip={String(x.id)} role="tab" aria-selected={x.id === id} {...(x.id === id ? { "data-active": "" } : {})}
          draggable onDragStart={(e) => { setDrag(x.id); e.dataTransfer.effectAllowed = "move"; }} onDragEnd={() => setDrag(null)}
          onDragOver={(e) => {
            if (drag == null || drag === x.id) return;
            e.preventDefault();
            setTabs((cur) => { const a = cur.findIndex((y) => y.id === drag), b = cur.findIndex((y) => y.id === x.id); const n = [...cur]; n.splice(b, 0, n.splice(a, 1)[0]); return n; });
          }}
          onClick={() => navigate(`/${page}/${x.id}`)} onAuxClick={(e) => { if (e.button === 1) close(x); }}
          className={cn("group flex max-w-[230px] shrink-0 cursor-pointer items-center gap-2 overflow-hidden rounded-t-lg px-3 py-2 text-[12.5px] transition-[max-width,opacity,background-color] duration-200",
            x.id === id ? "bg-surface font-semibold text-fg" : "text-muted hover:bg-surface-2 hover:text-fg",
            closing === x.id && "max-w-0 px-0 opacity-0", drag === x.id && "opacity-60")}>
          <span className="truncate" dir="auto">{x.name}</span>
          <button type="button" title={t("tabs.close")} onClick={(e) => { e.stopPropagation(); close(x); }}
            className="flex size-5 shrink-0 items-center justify-center rounded opacity-0 transition-opacity hover:bg-surface-2 group-hover:opacity-100 group-aria-selected:opacity-70">
            <X className="size-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}
