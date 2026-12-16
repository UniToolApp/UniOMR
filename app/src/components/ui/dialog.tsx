import { X } from "lucide-react";
import { play } from "@/lib/sound";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Modal built on the native <dialog> element (focus trap + Esc for free). */
export function Dialog({ open, onClose, title, children, footer, className }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode; className?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  // Content stays while the closing animation plays.
  const [shown, setShown] = useState(open);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open) {
      d.classList.remove("u-closing");
      setShown(true);
      if (!d.open) { d.showModal(); play("open"); }
      return;
    }
    if (!d.open) return setShown(false);
    play("close");
    if (document.documentElement.dataset.motion === "reduce") {
      d.close();
      return setShown(false);
    }
    d.classList.add("u-closing");
    const h = setTimeout(() => { d.classList.remove("u-closing"); d.close(); setShown(false); }, 150);
    return () => clearTimeout(h);
  }, [open]);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className={cn("m-auto w-[min(92vw,520px)] rounded-xl border border-border bg-surface p-0 text-fg shadow-2xl backdrop:bg-black/40 backdrop:backdrop-blur-[2px]", className)}
    >
      {(open || shown) && (
        <div className="flex max-h-[85vh] flex-col">
          <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
            <h2 className="text-[15px] font-semibold">{title}</h2>
            <button type="button" onClick={onClose} className="rounded-md p-1 text-muted hover:bg-surface-2 hover:text-fg" aria-label="Close">
              <X className="size-4" />
            </button>
          </div>
          <div className="overflow-y-auto px-5 py-4">{children}</div>
          {footer && <div className="flex justify-end gap-2 border-t border-border bg-surface-2/50 px-5 py-3">{footer}</div>}
        </div>
      )}
    </dialog>
  );
}
