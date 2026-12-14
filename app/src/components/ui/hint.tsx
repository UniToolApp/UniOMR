/** First-time hint bubbles: a small "did you know" pointing at a feature the
 *  first time its page is opened. Each one is shown once, never during the
 *  guided tour, and only one at a time. */
import { Lightbulb, X } from "lucide-react";
import { useEffect, useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import { portalHost } from "./overlay";
import { useI18n, type TKey } from "@/lib/i18n";
import { storageGet, storageSet } from "@/lib/utils";

const KEY = "uniomr.hints.seen";
let showing: string | null = null;
const seen = (): string[] => { try { return JSON.parse(storageGet(KEY) ?? "[]"); } catch { return []; } };
const markSeen = (id: string) => storageSet(KEY, JSON.stringify([...new Set([...seen(), id])]));
export const resetHints = () => storageSet(KEY, "[]");

/** Point at the element marked data-hint={id}. `text` and `title` are i18n keys. */
export function Hint({ id, title, text, delay = 900 }: { id: string; title: TKey; text: TKey; delay?: number }) {
  const { t } = useI18n();
  const [on, setOn] = useState(false);
  const [r, setR] = useState<DOMRect | null>(null);
  useEffect(() => {
    if (seen().includes(id)) return;
    const h = window.setTimeout(() => {
      if (showing || document.querySelector("[data-tour-overlay]") || !storageGet("uniomr.tour.done")) return;
      if (!document.querySelector(`[data-hint="${id}"]`)) return;
      showing = id;
      setOn(true);
    }, delay);
    return () => { window.clearTimeout(h); if (showing === id) showing = null; };
  }, [id, delay]);
  useLayoutEffect(() => {
    if (!on) return;
    const place = () => {
      const el = document.querySelector<HTMLElement>(`[data-hint="${id}"]`);
      if (!el) return close();
      setR(el.getBoundingClientRect());
    };
    place();
    const h = window.setInterval(place, 300);
    window.addEventListener("resize", place);
    return () => { window.clearInterval(h); window.removeEventListener("resize", place); };
  }, [on, id]);
  const close = () => { markSeen(id); showing = null; setOn(false); };
  if (!on || !r) return null;
  const W = 290;
  const vw = window.innerWidth;
  const left = Math.max(12, Math.min(vw - W - 12, r.left + r.width / 2 - W / 2));
  const arrow = Math.max(16, Math.min(W - 16, r.left + r.width / 2 - left));
  return createPortal(
    <div role="status" className="u-fade-up fixed z-[250]" style={{ left, top: r.bottom + 12, width: W }}>
      <span aria-hidden className="absolute -top-1.5 size-3 rotate-45 border-s border-t border-accent/50 bg-surface" style={{ left: arrow - 6 }} />
      <span aria-hidden className="pointer-events-none fixed rounded-lg ring-2 ring-accent/70 animate-pulse"
        style={{ left: r.left - 4, top: r.top - 4, width: r.width + 8, height: r.height + 8 }} />
      <div className="rounded-xl border border-accent/50 bg-surface p-3.5 shadow-xl">
        <div className="flex items-start gap-2.5">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent-strong"><Lightbulb className="size-4" /></span>
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-semibold">{t(title)}</div>
            <p className="mt-0.5 text-[12.5px] leading-relaxed text-muted">{t(text)}</p>
          </div>
          <button type="button" aria-label={t("common.close")} onClick={close} className="rounded p-0.5 text-muted hover:bg-surface-2 hover:text-fg"><X className="size-3.5" /></button>
        </div>
        <div className="mt-2.5 flex justify-end"><button type="button" onClick={close} className="rounded-md bg-accent px-3 py-1 text-[12px] font-semibold text-accent-fg hover:opacity-90">{t("hint.ok")}</button></div>
      </div>
    </div>,
    portalHost(null),
  );
}
