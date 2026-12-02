import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";

/** A right-click menu: it opens at the pointer with a small zoom from that
 *  point, flips to stay on screen, and works with the arrow keys. */
export interface MenuItem {
  label?: ReactNode;
  icon?: ComponentType<{ className?: string }>;
  hint?: string; // e.g. a keyboard shortcut
  onClick?: () => void;
  danger?: boolean;
  disabled?: boolean;
  separator?: boolean;
  heading?: ReactNode;
}

type Open = (e: { clientX: number; clientY: number; preventDefault?: () => void; stopPropagation?: () => void }, items: MenuItem[]) => void;
const C = createContext<Open>(() => {});
export const useContextMenu = () => useContext(C);

export function ContextMenuProvider({ children }: { children: ReactNode }) {
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const open = useCallback<Open>((e, items) => {
    e.preventDefault?.();
    e.stopPropagation?.();
    setMenu({ x: e.clientX, y: e.clientY, items });
  }, []);
  return (
    <C.Provider value={open}>
      {children}
      {menu && <Menu {...menu} onClose={() => setMenu(null)} />}
    </C.Provider>
  );
}

function Menu({ x, y, items, onClose }: { x: number; y: number; items: MenuItem[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y, ox: "left", oy: "top" });
  const [focus, setFocus] = useState(-1);
  const actionable = items.map((it, i) => (it.separator || it.heading || it.disabled ? -1 : i)).filter((i) => i >= 0);
  useLayoutEffect(() => {
    const r = ref.current!.getBoundingClientRect();
    const flipX = x + r.width > window.innerWidth - 8;
    const flipY = y + r.height > window.innerHeight - 8;
    setPos({ left: flipX ? Math.max(8, x - r.width) : x, top: flipY ? Math.max(8, y - r.height) : y, ox: flipX ? "right" : "left", oy: flipY ? "bottom" : "top" });
  }, [x, y]);
  useEffect(() => {
    const down = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") return onClose();
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const at = actionable.indexOf(focus);
        const next = e.key === "ArrowDown" ? actionable[(at + 1) % actionable.length] : actionable[(at - 1 + actionable.length) % actionable.length];
        setFocus(next ?? -1);
      }
      if (e.key === "Enter" && focus >= 0) {
        e.preventDefault();
        items[focus].onClick?.();
        onClose();
      }
    };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("keydown", key, true);
    window.addEventListener("blur", onClose);
    window.addEventListener("resize", onClose);
    document.addEventListener("scroll", onClose, true);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("blur", onClose);
      window.removeEventListener("resize", onClose);
      document.removeEventListener("scroll", onClose, true);
    };
  });
  return createPortal(
    <div ref={ref} role="menu" onContextMenu={(e) => e.preventDefault()}
      className="u-menu fixed z-[200] min-w-[210px] overflow-hidden rounded-xl border border-border bg-surface/95 p-1 text-[13px] shadow-2xl backdrop-blur-md"
      style={{ left: pos.left, top: pos.top, transformOrigin: `${pos.oy} ${pos.ox}` }}>
      {items.map((it, i) => {
        if (it.separator) return <div key={i} className="mx-2 my-1 border-t border-border" />;
        if (it.heading) return <div key={i} className="truncate px-3 pb-1 pt-1.5 text-[11.5px] font-semibold text-muted" dir="auto">{it.heading}</div>;
        const Icon = it.icon;
        return (
          <button key={i} type="button" role="menuitem" disabled={it.disabled} onMouseEnter={() => setFocus(i)}
            onClick={() => { it.onClick?.(); onClose(); }}
            className={cn("u-menu-item flex w-full items-center gap-2.5 rounded-lg px-3 py-1.5 text-start transition-colors disabled:opacity-40",
              focus === i && "bg-surface-2", it.danger ? "text-danger" : "text-fg")}
            style={{ animationDelay: `${Math.min(i, 10) * 18}ms` }}>
            {Icon ? <Icon className={cn("size-4 shrink-0", it.danger ? "text-danger" : "text-muted")} /> : <span className="size-4" />}
            <span className="flex-1 truncate" dir="auto">{it.label}</span>
            {it.hint && <kbd dir="ltr" className="text-[10.5px] text-muted">{it.hint}</kbd>}
          </button>
        );
      })}
    </div>,
    document.body,
  );
}
