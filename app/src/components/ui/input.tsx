import { forwardRef, type InputHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

const base =
  "w-full rounded-md border border-border-strong/80 bg-surface px-3 text-sm text-fg transition-colors placeholder:text-muted/70 focus:border-accent focus:outline-none focus:ring-2 focus:ring-ring/40 disabled:opacity-50 aria-[invalid=true]:border-danger";

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(({ className, ...p }, ref) => (
  <input ref={ref} className={cn(base, "h-9", className)} {...p} />
));
Input.displayName = "Input";

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(({ className, ...p }, ref) => (
  <textarea ref={ref} className={cn(base, "min-h-20 py-2 leading-relaxed", className)} {...p} />
));
Textarea.displayName = "Textarea";

// The drop-down is drawn by the app (see select.tsx); re-exported here so
// existing imports keep working.
export { Select } from "./select";

/** Numeric input that commits on blur/Enter so typing "1." isn't clobbered. */
export function NumberInput({
  value, onChange, min, max, step = 0.1, className, ...rest
}: { value: number; onChange: (v: number) => void; min?: number; max?: number; step?: number; className?: string; id?: string; "aria-label"?: string }) {
  return (
    <input
      key={value}
      type="number"
      inputMode="decimal"
      defaultValue={value}
      min={min}
      max={max}
      step={step}
      className={cn(base, "h-8 tabular-nums", className)}
      onBlur={(e) => {
        const v = parseFloat(e.target.value);
        if (!Number.isNaN(v) && v !== value) onChange(v);
        else e.target.value = String(value);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
      }}
      {...rest}
    />
  );
}
