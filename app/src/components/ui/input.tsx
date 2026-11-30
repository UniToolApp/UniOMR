import { forwardRef, type InputHTMLAttributes, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

const base =
  "w-full rounded-md border border-border bg-surface px-3 text-sm text-fg shadow-xs transition-colors placeholder:text-muted/70 focus:border-accent focus:outline-none focus:ring-2 focus:ring-ring/40 disabled:opacity-50 aria-[invalid=true]:border-danger";

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(({ className, ...p }, ref) => (
  <input ref={ref} className={cn(base, "h-10", className)} {...p} />
));
Input.displayName = "Input";

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(({ className, ...p }, ref) => (
  <textarea ref={ref} className={cn(base, "min-h-20 py-2 leading-relaxed", className)} {...p} />
));
Textarea.displayName = "Textarea";

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(({ className, ...p }, ref) => (
  <select ref={ref} className={cn(base, "h-10 cursor-pointer pe-8", className)} {...p} />
));
Select.displayName = "Select";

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
