import { CalendarDays, ChevronLeft, ChevronRight, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { portalHost } from "./overlay";

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const parse = (v?: string | null) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v ?? "");
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
};

/** Date field with the app's own calendar (value: "YYYY-MM-DD" or ""). */
export function DateInput({ value, onChange, id, className, placeholder }: { value?: string | null; onChange: (v: string) => void; id?: string; className?: string; placeholder?: string }) {
  const { t, lang } = useI18n();
  const locale = lang === "ar" ? "ar-IQ-u-nu-latn" : "en-GB";
  const sel = parse(value);
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(() => sel ?? new Date());
  const [pos, setPos] = useState<{ top: number; left: number; right: number; rtl: boolean; up: boolean }>();
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!open || !btn.current) return;
    const r = btn.current.getBoundingClientRect();
    const up = window.innerHeight - r.bottom < 330 && r.top > 330;
    setPos({ top: up ? r.top - 6 : r.bottom + 6, left: r.left, right: window.innerWidth - r.right, rtl: getComputedStyle(btn.current).direction === "rtl", up });
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!pop.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => e.key === "Escape" && (e.stopPropagation(), setOpen(false));
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("keydown", key, true);
    return () => { window.removeEventListener("pointerdown", away, true); window.removeEventListener("keydown", key, true); };
  }, [open]);

  const y = month.getFullYear(), m = month.getMonth();
  const first = new Date(y, m, 1);
  const startDow = (first.getDay() + 1) % 7; // week starts on Saturday
  const days = new Date(y, m + 1, 0).getDate();
  const cells: (Date | null)[] = [...Array(startDow).fill(null), ...Array.from({ length: days }, (_, i) => new Date(y, m, i + 1))];
  const todayIso = iso(new Date());
  const weekdays = Array.from({ length: 7 }, (_, i) => new Date(2024, 0, 6 + i).toLocaleDateString(locale, { weekday: "narrow" }));
  const pick = (d: Date | null) => { onChange(d ? iso(d) : ""); setOpen(false); btn.current?.focus(); };

  return (
    <>
      <button ref={btn} id={id} type="button" onClick={() => { setMonth(sel ?? new Date()); setOpen((o) => !o); }} aria-haspopup="dialog" aria-expanded={open}
        className={cn("inline-flex h-9 w-full items-center justify-between gap-2 rounded-md border border-border-strong/80 bg-surface px-3 text-start text-sm transition-colors hover:border-border-strong focus-visible:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40", open && "border-accent ring-2 ring-ring/30", className)}>
        <span className={cn("tabular", !sel && "text-muted")}>{sel ? sel.toLocaleDateString(locale, { day: "numeric", month: "long", year: "numeric" }) : placeholder ?? t("dt.pick")}</span>
        <CalendarDays className="size-4 shrink-0 text-muted" />
      </button>
      {open && pos && createPortal(
        <div ref={pop} role="dialog" aria-label={t("dt.pick")} dir={lang === "ar" ? "rtl" : "ltr"}
          className="fixed z-[100] w-[280px] rounded-xl border border-border bg-surface p-3 text-fg shadow-[0_16px_40px_-10px_rgb(15_23_42/0.35)]"
          style={{ ...(pos.rtl ? { right: pos.right } : { left: pos.left }), ...(pos.up ? { bottom: window.innerHeight - pos.top } : { top: pos.top }) }}>
          <div className="mb-2 flex items-center justify-between">
            <button type="button" aria-label={t("dt.prev")} onClick={() => setMonth(new Date(y, m - 1, 1))} className="rounded-md p-1.5 text-muted hover:bg-surface-2 hover:text-fg"><ChevronRight className="size-4 ltr:rotate-180" /></button>
            <span className="text-[13.5px] font-semibold">{first.toLocaleDateString(locale, { month: "long", year: "numeric" })}</span>
            <button type="button" aria-label={t("dt.next")} onClick={() => setMonth(new Date(y, m + 1, 1))} className="rounded-md p-1.5 text-muted hover:bg-surface-2 hover:text-fg"><ChevronLeft className="size-4 ltr:rotate-180" /></button>
          </div>
          <div className="grid grid-cols-7 gap-0.5 text-center">
            {weekdays.map((w, i) => <span key={i} className="py-1 text-[11px] font-medium text-muted">{w}</span>)}
            {cells.map((d, i) => d ? (
              <button key={i} type="button" onClick={() => pick(d)}
                className={cn("tabular h-8 rounded-md text-[12.5px] transition-colors hover:bg-surface-2",
                  iso(d) === todayIso && "font-bold text-accent-strong", sel && iso(d) === iso(sel) && "bg-accent text-accent-fg hover:bg-accent-hover")}>
                {d.getDate()}
              </button>
            ) : <span key={i} />)}
          </div>
          <div className="mt-2 flex justify-between border-t border-border pt-2">
            <button type="button" onClick={() => pick(new Date())} className="rounded-md px-2 py-1 text-[12.5px] font-medium text-accent-strong hover:bg-accent-soft">{t("dt.today")}</button>
            {sel && <button type="button" onClick={() => pick(null)} className="flex items-center gap-1 rounded-md px-2 py-1 text-[12.5px] text-muted hover:bg-surface-2"><X className="size-3.5" />{t("dt.clear")}</button>}
          </div>
        </div>,
        portalHost(btn.current),
      )}
    </>
  );
}
