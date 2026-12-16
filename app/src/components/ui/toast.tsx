import { AlertTriangle, Info, X } from "lucide-react";
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import { play } from "@/lib/sound";
import { cn } from "@/lib/utils";

type Tone = "success" | "error" | "info";
type Action = { label: string; run: () => void };
type Toast = { id: number; tone: Tone; text: string; action?: Action; leaving?: boolean; ms: number };
type Push = (tone: Tone, text: string, opts?: { action?: Action; duration?: number; onExpire?: () => void }) => number;
const Ctx = createContext<Push>(() => 0);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  const expire = useRef(new Map<number, () => void>());
  // Closing a toast (timeout or ✕) lets its pending action happen; "Undo"
  // cancels it first.
  const close = useCallback((id: number) => {
    clearTimeout(timers.current.get(id));
    timers.current.delete(id);
    expire.current.get(id)?.();
    expire.current.delete(id);
    setToasts((t) => t.map((x) => (x.id === id ? { ...x, leaving: true } : x)));
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 200);
  }, []);
  const push = useCallback<Push>((tone, text, opts) => {
    play(tone === "error" ? "error" : tone === "info" ? "open" : "success");
    const id = Date.now() + Math.random();
    const ms = opts?.duration ?? (opts?.action ? 6000 : tone === "error" ? 7000 : 3500);
    setToasts((t) => [...t.slice(-4), { id, tone, text, action: opts?.action, ms }]);
    if (opts?.onExpire) expire.current.set(id, opts.onExpire);
    timers.current.set(id, setTimeout(() => close(id), ms));
    return id;
  }, [close]);
  return (
    <Ctx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed bottom-4 end-4 z-50 flex w-[min(92vw,380px)] flex-col gap-2" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id}
            className={cn("pointer-events-auto relative flex items-start gap-2.5 overflow-hidden rounded-lg border bg-surface px-3.5 py-3 text-[13px] shadow-lg",
              t.leaving ? "u-toast-out" : "u-toast-in", t.tone === "error" ? "border-danger/30" : "border-border")}>
            {t.tone === "error" ? <AlertTriangle className="mt-0.5 size-4 shrink-0 text-danger" /> : t.tone === "info" ? <Info className="mt-0.5 size-4 shrink-0 text-accent" />
              : <DrawnCheck />}
            <span className="flex-1 text-fg">{t.text}</span>
            {t.action && (
              <button type="button" className="u-press -my-1 rounded-md px-2 py-1 text-[12.5px] font-semibold text-accent-strong hover:bg-accent-soft"
                onClick={() => { expire.current.delete(t.id); t.action!.run(); close(t.id); }}>{t.action.label}</button>
            )}
            <button type="button" aria-label="Close" className="-m-1 rounded p-1 text-muted hover:bg-surface-2 hover:text-fg" onClick={() => close(t.id)}><X className="size-3.5" /></button>
            {/* Time left */}
            <span className="absolute inset-x-0 bottom-0 h-[2px] origin-left rtl:origin-right bg-accent/40" style={{ animation: `u-grow-x ${t.ms}ms linear reverse both` }} />
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}

export const useToast = () => useContext(Ctx);

/** Success mark that draws itself: every finished operation ends with it. */
function DrawnCheck() {
  return (
    <svg viewBox="0 0 20 20" className="mt-0.5 size-[18px] shrink-0" aria-hidden>
      <circle cx="10" cy="10" r="8.5" fill="var(--success-soft)" stroke="var(--success)" strokeWidth="1.6" className="u-draw" style={{ ["--len" as string]: 54, transform: "rotate(-90deg)", transformOrigin: "10px 10px" }} />
      <path d="M6 10.4 L8.8 13 L14 7.4" fill="none" stroke="var(--success)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="u-draw" style={{ ["--len" as string]: 13, animationDelay: "280ms" }} />
    </svg>
  );
}

/** Delete with an "Undo" toast instead of a confirmation: the item disappears
 *  at once and is really deleted only when the toast runs out. */
export function useUndoDelete() {
  const push = useToast();
  const [hidden, setHidden] = useState<Set<number>>(new Set());
  const remove = useCallback((ids: number[], message: string, undoLabel: string, commit: () => Promise<unknown>) => {
    setHidden((h) => new Set([...h, ...ids]));
    let undone = false;
    push("info", message, {
      action: { label: undoLabel, run: () => { undone = true; setHidden((h) => { const n = new Set(h); ids.forEach((i) => n.delete(i)); return n; }); } },
      onExpire: () => { if (!undone) void commit().catch((e) => push("error", (e as Error).message)); },
    });
  }, [push]);
  return { hidden, remove };
}
