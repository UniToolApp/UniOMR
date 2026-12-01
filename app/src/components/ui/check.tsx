import { Check, Minus } from "lucide-react";
import { cn } from "@/lib/utils";

/** Checkbox drawn by the app. */
export function Checkbox({ checked, indeterminate, onChange, className, ...aria }: { checked: boolean; indeterminate?: boolean; onChange: (v: boolean) => void; className?: string; "aria-label"?: string }) {
  return (
    <button type="button" role="checkbox" aria-checked={indeterminate ? "mixed" : checked} aria-label={aria["aria-label"]}
      onClick={(e) => { e.stopPropagation(); onChange(!checked); }}
      className={cn("inline-flex size-[18px] shrink-0 items-center justify-center rounded-[5px] border-[1.5px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40",
        checked || indeterminate ? "border-accent bg-accent text-accent-fg" : "border-border-strong bg-surface hover:border-accent", className)}>
      {indeterminate ? <Minus className="size-3" strokeWidth={3} /> : checked ? <Check className="size-3" strokeWidth={3} /> : null}
    </button>
  );
}

/** Radio indicator (use inside a <label> with a visually hidden <input type=radio>). */
export function RadioDot({ checked }: { checked: boolean }) {
  return (
    <span aria-hidden className={cn("mt-0.5 inline-flex size-[18px] shrink-0 items-center justify-center rounded-full border-[1.5px] transition-colors",
      checked ? "border-accent" : "border-border-strong")}>
      {checked && <span className="size-2 rounded-full bg-accent" />}
    </span>
  );
}
