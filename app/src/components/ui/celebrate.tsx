import { ArrowLeft } from "lucide-react";
import { play } from "@/lib/sound";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { useI18n } from "@/lib/i18n";
import { navigate } from "@/lib/router";
import { cn } from "@/lib/utils";
import { CountUp } from "./motion";

export type Celebration = {
  title: string;
  subtitle?: string;
  stats?: { label: string; value: number | string; tone?: "success" | "warning" | "danger" }[];
  actions?: { label: string; to: string; primary?: boolean }[];
};
const C = createContext<(c: Celebration) => void>(() => {});

/** A short, happy "done" moment for big operations (e.g. a grading run):
 *  a check draws itself while answer bubbles burst out, then quick links. */
export function CelebrateProvider({ children }: { children: ReactNode }) {
  const [c, setC] = useState<(Celebration & { key: number }) | null>(null);
  const [leaving, setLeaving] = useState(false);
  const show = useCallback((x: Celebration) => { setLeaving(false); setC({ ...x, key: Date.now() }); play("celebrate"); }, []);
  const close = useCallback(() => { setLeaving(true); setTimeout(() => setC(null), 180); }, []);
  useEffect(() => {
    if (!c) return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [c, close]);
  return (
    <C.Provider value={show}>
      {children}
      {c && <Overlay key={c.key} c={c} leaving={leaving} onClose={close} />}
    </C.Provider>
  );
}

export const useCelebrate = () => useContext(C);

const BUBBLES = Array.from({ length: 14 }, (_, i) => {
  const a = (i / 14) * Math.PI * 2 + (i % 2) * 0.2;
  const d = 92 + (i % 3) * 26;
  return { dx: Math.cos(a) * d, dy: Math.sin(a) * d, s: 10 + (i % 4) * 4, filled: i % 3 !== 0, delay: 380 + (i % 5) * 40 };
});

function Overlay({ c, leaving, onClose }: { c: Celebration; leaving: boolean; onClose: () => void }) {
  const { t } = useI18n();
  const tone = { success: "text-success", warning: "text-warning", danger: "text-danger" };
  return (
    <div className={cn("fixed inset-0 z-[80] flex items-center justify-center p-4", leaving ? "u-toast-out" : "")} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="u-fade absolute inset-0 bg-[rgb(10_14_20/0.45)] backdrop-blur-[5px]" aria-hidden onMouseDown={onClose} />
      <div role="dialog" aria-modal className="u-pop relative w-[min(440px,100%)] rounded-2xl border border-border bg-surface px-7 pb-6 pt-8 text-center shadow-2xl">
        {/* The check, with a ring wave and bursting bubbles. */}
        <div className="relative mx-auto mb-4 size-[104px]">
          <span className="u-ring absolute inset-0 rounded-full border-4 border-success/50" style={{ animationDelay: "350ms" }} />
          {BUBBLES.map((b, i) => (
            <span key={i} className={cn("u-burst absolute start-1/2 top-1/2 rounded-full border-2", b.filled ? "border-accent bg-accent" : "border-success")}
              style={{ width: b.s, height: b.s, ["--dx" as string]: `${b.dx}px`, ["--dy" as string]: `${b.dy}px`, animationDelay: `${b.delay}ms` }} />
          ))}
          <svg viewBox="0 0 104 104" className="relative size-full">
            <circle cx="52" cy="52" r="46" fill="var(--success-soft)" className="u-fade" />
            <circle cx="52" cy="52" r="46" fill="none" stroke="var(--success)" strokeWidth="5" strokeLinecap="round" className="u-draw"
              style={{ ["--len" as string]: 290, transform: "rotate(-90deg)", transformOrigin: "52px 52px" }} />
            <path d="M32 54 L46 67 L73 39" fill="none" stroke="var(--success)" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" className="u-draw"
              style={{ ["--len" as string]: 64, animationDelay: "420ms" }} />
          </svg>
        </div>
        <h2 className="u-fade font-display text-[22px] font-bold" style={{ animationDelay: "250ms" }}>{c.title}</h2>
        {c.subtitle && <p className="u-fade mt-1.5 text-[13.5px] text-muted" style={{ animationDelay: "320ms" }}>{c.subtitle}</p>}
        {c.stats && (
          <div className="u-stagger mt-5 grid grid-cols-3 gap-2">
            {c.stats.map((s) => (
              <div key={s.label} className="rounded-xl border border-border bg-surface-2/60 px-2 py-2.5">
                <CountUp value={s.value} duration={900} className={cn("block text-[22px] font-bold leading-none", s.tone && tone[s.tone])} />
                <span className="mt-1 block text-[11.5px] text-muted">{s.label}</span>
              </div>
            ))}
          </div>
        )}
        <div className="u-fade mt-6 flex flex-wrap justify-center gap-2" style={{ animationDelay: "500ms" }}>
          {c.actions?.map((a) => (
            <button key={a.to} type="button" onClick={() => { onClose(); navigate(a.to); }}
              className={cn("u-press flex h-10 items-center gap-2 rounded-lg px-4 text-[13.5px] font-semibold",
                a.primary ? "bg-accent text-accent-fg hover:bg-accent-hover" : "border border-border-strong/80 bg-surface hover:bg-surface-2")}>
              {a.label}{a.primary && <ArrowLeft className="size-4 ltr:rotate-180" />}
            </button>
          ))}
          <button type="button" onClick={onClose} className="u-press h-10 rounded-lg px-3 text-[13px] text-muted hover:bg-surface-2 hover:text-fg">{t("common.close")}</button>
        </div>
      </div>
    </div>
  );
}
