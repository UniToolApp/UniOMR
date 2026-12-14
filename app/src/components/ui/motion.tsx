import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/** True when the user asked the system (or the app) for less motion. */
export function reducedMotion(): boolean {
  if (typeof window === "undefined") return true;
  return document.documentElement.dataset.motion === "reduce" || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

/** A number that counts up to its value (ease-out, ~0.9 s). Non-numeric
 *  values are shown as they are. Keeps the original decimals and suffix. */
export function CountUp({ value, duration = 900, className }: { value: ReactNode; duration?: number; className?: string }) {
  const text = typeof value === "number" ? String(value) : typeof value === "string" ? value : null;
  const m = text?.match(/^(-?\d+(?:\.(\d+))?)(.*)$/);
  const target = m ? Number(m[1]) : NaN;
  const decimals = m?.[2]?.length ?? 0;
  const suffix = m?.[3] ?? "";
  const [shown, setShown] = useState(() => (Number.isFinite(target) && !reducedMotion() ? 0 : target));
  const from = useRef(0);
  useEffect(() => {
    if (!Number.isFinite(target)) return;
    if (reducedMotion()) { setShown(target); return; }
    const start = performance.now();
    const a = from.current;
    let raf = 0;
    const tick = (now: number) => {
      // Frame times can be slightly earlier than `start`: keep 0 <= p <= 1.
      const p = Math.max(0, Math.min(1, (now - start) / duration));
      const e = 1 - Math.pow(1 - p, 3);
      setShown(a + (target - a) * e);
      if (p < 1) raf = requestAnimationFrame(tick);
      else from.current = target;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, duration]);
  if (!m) return <span className={className}>{value}</span>;
  return <span className={cn("tabular", className)}>{shown.toFixed(decimals)}{suffix}</span>;
}

/** A number on rolling wheels: when the value changes each digit spins to its
 *  new place, like a car's odometer. Non-numeric parts ("%", "—") stay still.
 *  On first show the digits roll up from 0. */
export function Odometer({ value, className }: { value: string | number | null | undefined; className?: string }) {
  const text = value == null ? "—" : String(value);
  const [ready, setReady] = useState(reducedMotion());
  useEffect(() => { if (ready) return; const r = requestAnimationFrame(() => requestAnimationFrame(() => setReady(true))); return () => cancelAnimationFrame(r); }, [ready]);
  const chars = text.split("");
  // Key the wheels from the right so "9" → "10" keeps the units wheel in place.
  return (
    <span className={cn("tabular inline-flex items-end overflow-hidden align-[-0.1em] leading-none", className)} dir="ltr" aria-label={text}>
      {chars.map((ch, i) => {
        const k = chars.length - i;
        if (!/\d/.test(ch)) return <span key={`s${k}${ch}`} aria-hidden className="inline-block h-[1em] leading-none">{ch}</span>;
        const d = ready ? Number(ch) : 0;
        return (
          <span key={`d${k}`} aria-hidden className="relative inline-block h-[1em] w-[0.62em] overflow-hidden">
            <span className="absolute inset-x-0 top-0 flex flex-col items-center"
              style={{ transform: `translateY(${-d}em)`, transition: `transform ${700 + k * 90}ms cubic-bezier(0.22, 1.2, 0.36, 1)` }}>
              {"0123456789".split("").map((n) => <span key={n} className="block h-[1em] leading-none">{n}</span>)}
            </span>
          </span>
        );
      })}
    </span>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cn("u-skel h-4", className)} />;
}

/** Placeholder of a typical page: header, stat tiles and a table. */
export function PageSkeleton({ stats = 4, rows = 6, header = true }: { stats?: number; rows?: number; header?: boolean }) {
  return (
    <div role="status" aria-busy className="u-fade">
      {header && (
        <div className="mb-6 border-b border-border pb-5">
          <Skeleton className="h-7 w-56" />
          <Skeleton className="mt-3 h-4 w-96 max-w-full" />
        </div>
      )}
      {stats > 0 && (
        <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {Array.from({ length: stats }, (_, i) => (
            <div key={i} className="rounded-lg border border-border bg-surface p-4">
              <Skeleton className="h-3.5 w-24" />
              <Skeleton className="mt-4 h-7 w-16" />
            </div>
          ))}
        </div>
      )}
      <TableSkeleton rows={rows} />
    </div>
  );
}

export function TableSkeleton({ rows = 6, cols = 4 }: { rows?: number; cols?: number }) {
  return (
    <div className="overflow-hidden rounded-lg border border-border bg-surface">
      <div className="flex gap-4 border-b border-border bg-surface-2/60 px-5 py-3">
        {Array.from({ length: cols }, (_, i) => <Skeleton key={i} className="h-3 flex-1" />)}
      </div>
      {Array.from({ length: rows }, (_, r) => (
        <div key={r} className="flex items-center gap-4 border-b border-border px-5 py-3.5 last:border-0">
          {Array.from({ length: cols }, (_, c) => <Skeleton key={c} className={cn("h-3.5 flex-1", c === 0 && "max-w-40", (r + c) % 3 === 0 && "max-w-24")} />)}
        </div>
      ))}
    </div>
  );
}

/** Circular progress with content in the middle. */
export function ProgressRing({ value, size = 120, stroke = 9, className, children, tone = "accent" }:
  { value: number; size?: number; stroke?: number; className?: string; children?: ReactNode; tone?: "accent" | "success" }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(1, value));
  return (
    <div className={cn("relative shrink-0", className)} style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--surface-2)" strokeWidth={stroke} />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={tone === "success" ? "var(--success)" : "var(--accent)"} strokeWidth={stroke}
          strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - v)} style={{ transition: "stroke-dashoffset 500ms var(--ease-out), stroke 300ms" }} />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">{children}</div>
    </div>
  );
}

/** Line illustration for empty pages: an answer sheet whose bubbles fill in,
 *  with the page's own icon on a badge. Drawn in the theme's colours. */
export function SheetIllustration({ icon, className }: { icon?: ReactNode; className?: string }) {
  const rows = [0, 1, 2, 3];
  return (
    <div className={cn("relative mx-auto h-[118px] w-[150px]", className)} aria-hidden>
      <div className="absolute inset-x-6 bottom-1 h-3 rounded-[50%] bg-fg/[0.06] blur-[2px]" />
      <svg viewBox="0 0 150 118" className="u-float absolute inset-0 size-full">
        <rect x="34" y="6" width="82" height="100" rx="6" fill="var(--surface)" stroke="var(--border-strong)" strokeWidth="1.5" />
        <rect x="44" y="16" width="38" height="5" rx="2.5" fill="var(--border-strong)" opacity="0.7" />
        <rect x="44" y="25" width="24" height="4" rx="2" fill="var(--border)" />
        {rows.map((r) => (
          <g key={r} transform={`translate(44 ${42 + r * 15})`}>
            <rect x="0" y="1" width="7" height="4" rx="1.5" fill="var(--border)" />
            {[0, 1, 2, 3].map((c) => {
              const filled = c === (r * 3 + 1) % 4;
              return (
                <circle key={c} cx={18 + c * 13} cy="3" r="4.2" stroke={filled ? "var(--accent)" : "var(--border-strong)"} strokeWidth="1.3"
                  fill="var(--accent)" fillOpacity={filled ? 1 : 0}
                  style={filled ? { animation: `u-bubble-fill 2.4s ${0.25 + r * 0.35}s ease-out both` } : undefined} />
              );
            })}
          </g>
        ))}
      </svg>
      {icon && (
        <span className="absolute bottom-2 end-3 flex size-10 items-center justify-center rounded-xl border border-border bg-surface text-accent shadow-sm [&_svg]:size-5">{icon}</span>
      )}
    </div>
  );
}

/** Progress for an operation that reports no steps (one engine call): moves
 *  quickly at first, slows down near 90 %, jumps to 100 % when it is done. */
export function useWorkProgress(active: boolean): number | null {
  const [p, setP] = useState<number | null>(null);
  const started = useRef(0);
  useEffect(() => {
    if (active) {
      started.current = performance.now();
      setP(2);
      const h = setInterval(() => {
        const s = (performance.now() - started.current) / 1000;
        setP(Math.min(92, Math.round(92 * (1 - Math.exp(-s / 1.4)))));
      }, 90);
      return () => clearInterval(h);
    }
    setP((x) => (x == null ? null : 100));
    const h = setTimeout(() => setP(null), 700);
    return () => clearTimeout(h);
  }, [active]);
  return p;
}

export function ProgressLine({ value, label }: { value: number | null; label?: string }) {
  if (value == null) return null;
  return (
    <div className="u-fade flex items-center gap-3 text-[12px]">
      <div className="h-2 flex-1 overflow-hidden rounded-full bg-surface-2">
        <div className={cn("h-full rounded-full transition-[width] duration-200", value >= 100 ? "bg-success" : "bg-accent")} style={{ width: `${value}%` }} />
      </div>
      <span className="tabular w-10 text-end font-semibold" dir="ltr">{value}%</span>
      {label && <span className="text-muted">{label}</span>}
    </div>
  );
}
