import type { HTMLAttributes, ReactNode, Ref } from "react";
import { Lightbulb } from "lucide-react";
import { cn } from "@/lib/utils";
import { play } from "@/lib/sound";
import { SheetIllustration } from "./motion";

export function Card({ className, ref, ...p }: HTMLAttributes<HTMLDivElement> & { ref?: Ref<HTMLDivElement> }) {
  return <div ref={ref} className={cn("rounded-lg border border-border bg-surface", className)} {...p} />;
}

export function CardHeader({ title, description, actions, className }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; className?: string }) {
  return (
    <div className={cn("flex items-start justify-between gap-4 border-b border-border px-5 py-4", className)}>
      <div className="min-w-0">
        <h2 className="text-[14.5px] font-semibold text-fg">{title}</h2>
        {description && <p className="mt-0.5 text-[13px] text-muted">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Badge({ tone = "neutral", className, children }: { tone?: "neutral" | "accent" | "danger" | "warning" | "success"; className?: string; children: ReactNode }) {
  const tones = {
    neutral: "bg-surface-2 text-muted border-border",
    accent: "bg-accent-soft text-accent-strong border-accent/20",
    danger: "bg-danger-soft text-danger border-danger/20",
    warning: "bg-warning-soft text-warning border-warning/20",
    success: "bg-success-soft text-success border-success/20",
  };
  return <span className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium leading-4", tones[tone], className)}>{children}</span>;
}

export function Label({ htmlFor, children, className }: { htmlFor?: string; children: ReactNode; className?: string }) {
  return (
    <label htmlFor={htmlFor} className={cn("text-[13px] font-medium text-fg", className)}>
      {children}
    </label>
  );
}

export function Field({ label, htmlFor, error, hint, children, className }: { label: ReactNode; htmlFor?: string; error?: string; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {error ? <p className="text-xs text-danger">{error}</p> : hint ? <p className="text-xs text-muted">{hint}</p> : null}
    </div>
  );
}

export function Switch({ checked, onChange, label, id }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode; id?: string }) {
  const emit = (v: boolean) => { play("toggle"); onChange(v); };
  return (
    <label htmlFor={id} className="flex cursor-pointer items-center justify-between gap-3 py-1 text-[13px] text-fg">
      <span>{label}</span>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => emit(!checked)}
        className={cn(
          "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          checked ? "bg-accent" : "bg-border-strong",
        )}
      >
        <span className={cn("absolute size-4 rounded-full bg-white shadow transition-[inset-inline-start]", checked ? "start-[18px]" : "start-0.5")} />
      </button>
    </label>
  );
}

export function Segmented<T extends string>({ value, onChange, options, className }: { value: T | ""; onChange: (v: T) => void; options: { value: T; label: ReactNode }[]; className?: string }) {
  return (
    <div role="radiogroup" className={cn("inline-flex rounded-md border border-border bg-surface-2 p-0.5", className)}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            "flex-1 whitespace-nowrap rounded-[5px] px-2.5 py-1 text-[12.5px] font-medium transition-colors",
            value === o.value ? "bg-surface text-fg shadow-[0_0_0_1px_var(--border-strong)]" : "text-muted hover:text-fg",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** An empty page: an illustration, what to do, and optionally the steps to
 *  get there and a tip (a shortcut, drag and drop…). */
export function EmptyState({ icon, title, body, action, steps, tip }: {
  icon: ReactNode; title: ReactNode; body?: ReactNode; action?: ReactNode; steps?: ReactNode[]; tip?: ReactNode;
}) {
  return (
    <div className="u-fade relative flex flex-col items-center justify-center gap-3 overflow-hidden px-6 py-12 text-center">
      <div aria-hidden className="pointer-events-none absolute left-1/2 top-6 size-64 -translate-x-1/2 rounded-full bg-[radial-gradient(circle,color-mix(in_srgb,var(--accent)_13%,transparent),transparent_68%)]" />
      <div aria-hidden className="pointer-events-none absolute left-1/2 top-10 h-28 w-56 -translate-x-1/2">
        {[[6, 20, 5], [92, 8, 4], [80, 70, 6], [14, 78, 3], [50, 0, 3]].map(([x, y, r], i) => (
          <span key={i} className="u-float absolute rounded-full bg-accent/25" style={{ left: `${x}%`, top: `${y}%`, width: r * 2, height: r * 2, animationDelay: `${i * 0.6}s` }} />
        ))}
      </div>
      <SheetIllustration icon={icon} className="relative" />
      <div className="relative mt-1 text-[15px] font-semibold text-fg">{title}</div>
      {body && <p className="relative max-w-md text-[13px] text-muted">{body}</p>}
      {steps && steps.length > 0 && (
        <ol className="relative my-1 flex flex-wrap items-center justify-center gap-2 text-[12.5px]">
          {steps.map((st, i) => (
            <li key={i} className="u-fade-up flex items-center gap-2" style={{ animationDelay: `${120 + i * 90}ms` }}>
              {i > 0 && <span aria-hidden className="h-px w-5 bg-border-strong" />}
              <span className="flex items-center gap-1.5 rounded-full border border-border bg-surface px-2.5 py-1">
                <span className="tabular flex size-4.5 items-center justify-center rounded-full bg-accent text-[10.5px] font-bold text-accent-fg">{i + 1}</span>{st}
              </span>
            </li>
          ))}
        </ol>
      )}
      <div className="relative">{action}</div>
      {tip && <p className="relative flex max-w-md items-center gap-1.5 text-[12px] text-muted"><Lightbulb className="size-3.5 shrink-0 text-accent" />{tip}</p>}
    </div>
  );
}

export function Spinner({ className }: { className?: string }) {
  return <span className={cn("inline-block size-4 animate-spin rounded-full border-2 border-current border-e-transparent", className)} aria-hidden />;
}

export function PageHeader({ title, subtitle, actions }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4 border-b border-border pb-5">
      <div>
        <h1 className="font-display text-[22px] font-bold leading-snug text-fg">{title}</h1>
        {subtitle && <p className="mt-1.5 max-w-3xl text-[13.5px] text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}
