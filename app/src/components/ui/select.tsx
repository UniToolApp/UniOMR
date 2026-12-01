import { Check, ChevronDown } from "lucide-react";
import {
  Children, isValidElement, useCallback, useEffect, useId, useLayoutEffect, useRef, useState,
  type ChangeEvent, type KeyboardEvent, type ReactElement, type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";
import { portalHost } from "./overlay";

/**
 * Drop-down list drawn by the app (the browser's native list cannot be
 * styled). Drop-in for <select>: same `value` / `onChange(e)` / <option>
 * children, so existing call sites keep working.
 */
type Opt = { value: string; label: ReactNode; text: string; disabled?: boolean };

function collect(children: ReactNode, out: Opt[] = []): Opt[] {
  Children.forEach(children, (c) => {
    if (!isValidElement(c)) return;
    const el = c as ReactElement<{ value?: string | number; children?: ReactNode; disabled?: boolean }>;
    if (el.type === "option") {
      const label = el.props.children;
      const text = Children.toArray(label).filter((x) => typeof x === "string" || typeof x === "number").join("");
      out.push({ value: String(el.props.value ?? text), label, text, disabled: el.props.disabled });
    } else if (el.props.children) {
      collect(el.props.children, out);
    }
  });
  return out;
}

export interface SelectProps {
  value?: string | number;
  onChange?: (e: ChangeEvent<HTMLSelectElement>) => void;
  children?: ReactNode;
  className?: string;
  id?: string;
  disabled?: boolean;
  title?: string;
  "aria-label"?: string;
  /** Compact look for dense tables and grids. */
  compact?: boolean;
}

export function Select({ value, onChange, children, className, id, disabled, title, compact, ...aria }: SelectProps) {
  const options = collect(children);
  const current = String(value ?? "");
  const selected = options.find((o) => o.value === current);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [pos, setPos] = useState<{ left: number; right: number; top: number; width: number; up: boolean; maxH: number; rtl: boolean }>();
  const btn = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const typed = useRef({ s: "", t: 0 });
  const listId = useId();

  const place = useCallback(() => {
    const r = btn.current?.getBoundingClientRect();
    if (!r) return;
    const below = window.innerHeight - r.bottom - 8;
    const above = r.top - 8;
    const want = Math.min(300, options.length * 34 + 10);
    const up = below < want && above > below;
    const rtl = getComputedStyle(btn.current!).direction === "rtl";
    setPos({ left: r.left, right: window.innerWidth - r.right, top: up ? r.top - 4 : r.bottom + 4, width: r.width, up, rtl,
      maxH: Math.max(120, Math.min(300, up ? above : below)) });
  }, [options.length]);

  const show = () => {
    if (disabled) return;
    setActive(Math.max(0, options.findIndex((o) => o.value === current)));
    place();
    setOpen(true);
  };
  const choose = (o: Opt) => {
    if (o.disabled) return;
    setOpen(false);
    btn.current?.focus();
    if (o.value !== current) onChange?.({ target: { value: o.value }, currentTarget: { value: o.value } } as unknown as ChangeEvent<HTMLSelectElement>);
  };

  useLayoutEffect(() => {
    if (!open) return;
    list.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [open, active]);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!list.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) setOpen(false);
    };
    const scroll = (e: Event) => {
      if (!list.current?.contains(e.target as Node)) place();
    };
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("scroll", scroll, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("pointerdown", away, true);
      window.removeEventListener("scroll", scroll, true);
      window.removeEventListener("resize", place);
    };
  }, [open, place]);

  const step = (from: number, d: number) => {
    let i = from;
    for (let n = 0; n < options.length; n++) {
      i = Math.min(options.length - 1, Math.max(0, i + d));
      if (!options[i]?.disabled) return i;
    }
    return from;
  };
  const onKey = (e: KeyboardEvent) => {
    // Keys belong to this list (the answer grid around it listens for keys too).
    if (e.key !== "Tab") e.stopPropagation();
    if (!open) {
      if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) {
        e.preventDefault();
        show();
      }
      return;
    }
    if (e.key === "Escape" || e.key === "Tab") {
      setOpen(false);
      if (e.key === "Escape") e.preventDefault();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => step(a, 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => step(a, -1));
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      setActive(e.key === "Home" ? step(-1, 1) : step(options.length, -1));
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (options[active]) choose(options[active]);
    } else if (e.key.length === 1) {
      // Type-ahead: jump to the first option starting with the typed text.
      const now = Date.now();
      typed.current = { s: (now - typed.current.t < 700 ? typed.current.s : "") + e.key.toLowerCase(), t: now };
      const i = options.findIndex((o) => !o.disabled && o.text.toLowerCase().startsWith(typed.current.s));
      if (i >= 0) setActive(i);
    }
  };

  return (
    <>
      <button
        ref={btn} id={id} type="button" disabled={disabled} title={title} aria-label={aria["aria-label"]}
        aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? listId : undefined}
        onClick={() => (open ? setOpen(false) : show())} onKeyDown={onKey}
        className={cn(
          "inline-flex w-full items-center justify-between gap-2 rounded-md border border-border-strong/80 bg-surface text-start text-fg transition-colors",
          "hover:border-border-strong focus-visible:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:cursor-not-allowed disabled:opacity-50",
          compact ? "h-7 px-2 text-[12px]" : "h-9 px-3 text-sm",
          open && "border-accent ring-2 ring-ring/30",
          className,
        )}
      >
        <span className={cn("min-w-0 flex-1 truncate", !selected && "text-muted")}>{selected?.label ?? "—"}</span>
        <ChevronDown className={cn("shrink-0 text-muted transition-transform", compact ? "size-3.5" : "size-4", open && "rotate-180")} />
      </button>
      {open && pos && createPortal(
        <ul
          ref={list} id={listId} role="listbox" tabIndex={-1} aria-activedescendant={`${listId}-${active}`}
          onKeyDown={onKey}
          dir={document.documentElement.dir || undefined}
          className="fixed z-[100] overflow-y-auto rounded-lg border border-border bg-surface p-1 shadow-[0_12px_32px_-8px_rgb(15_23_42/0.28),0_2px_6px_rgb(15_23_42/0.08)]"
          style={{
            ...(pos.rtl ? { right: pos.right } : { left: pos.left }), width: Math.max(pos.width, compact ? 120 : 160), maxHeight: pos.maxH,
            ...(pos.up ? { bottom: window.innerHeight - pos.top } : { top: pos.top }),
          }}
        >
          {options.map((o, i) => {
            const isSel = o.value === current;
            return (
              <li
                key={o.value} id={`${listId}-${i}`} data-i={i} role="option" aria-selected={isSel} aria-disabled={o.disabled || undefined}
                onPointerEnter={() => !o.disabled && setActive(i)} onClick={() => choose(o)}
                className={cn(
                  "flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-[13px]",
                  i === active && "bg-surface-2",
                  isSel && "font-semibold text-accent-strong",
                  o.disabled && "cursor-not-allowed opacity-40",
                )}
              >
                <span className="min-w-0 flex-1 truncate">{o.label}</span>
                {isSel && <Check className="size-3.5 shrink-0" />}
              </li>
            );
          })}
        </ul>,
        portalHost(btn.current),
      )}
    </>
  );
}
