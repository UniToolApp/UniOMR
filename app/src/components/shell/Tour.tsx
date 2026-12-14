/** First-run guided tour: a spotlight walks over the navigation, one step
 *  per stage of the workflow. Shown once; replay from Settings. */
import { Sparkles } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import { useI18n, type TKey } from "@/lib/i18n";
import { storageGet, storageSet } from "@/lib/utils";

const DONE_KEY = "uniomr.tour.done";
const EVENT = "uniomr:tour";
const STEPS: { id: string; target?: string }[] = [
  { id: "welcome" }, { id: "profile", target: "profile" }, { id: "designer", target: "designer" }, { id: "exams", target: "exams" },
  { id: "scan", target: "scan" }, { id: "results", target: "results" }, { id: "reports", target: "reports" }, { id: "end", target: "dashboard" },
];

export function startTour() { window.dispatchEvent(new Event(EVENT)); }

function findTarget(key?: string): HTMLElement | null {
  if (!key) return null;
  for (const el of document.querySelectorAll<HTMLElement>(`[data-tour="${key}"]`)) {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) return el;
  }
  return null;
}

export function Tour() {
  const { t } = useI18n();
  const [step, setStep] = useState<number | null>(null);
  const [rect, setRect] = useState<DOMRect | null>(null);
  useEffect(() => {
    const go = () => setStep(0);
    window.addEventListener(EVENT, go);
    // First launch: wait for the splash and the first page to settle.
    const h = !storageGet(DONE_KEY) && !navigator.webdriver ? window.setTimeout(go, 1400) : 0;
    return () => { window.removeEventListener(EVENT, go); window.clearTimeout(h); };
  }, []);
  const finish = useCallback(() => { storageSet(DONE_KEY, "1"); setStep(null); }, []);
  const s = step == null ? null : STEPS[step];
  useLayoutEffect(() => {
    if (!s) return;
    const place = () => setRect(findTarget(s.target)?.getBoundingClientRect() ?? null);
    place();
    window.addEventListener("resize", place);
    const h = window.setInterval(place, 400); // the nav can animate / reflow
    return () => { window.removeEventListener("resize", place); window.clearInterval(h); };
  }, [s]);
  useEffect(() => {
    if (step == null) return;
    const k = (e: KeyboardEvent) => {
      if (e.key === "Escape") finish();
      else if (e.key === "Enter") setStep((x) => (x == null ? x : x + 1 >= STEPS.length ? (finish(), null) : x + 1));
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [step, finish]);
  if (step == null || !s) return null;
  const last = step === STEPS.length - 1;
  const pad = 6;
  const W = 340;
  // Card placement: below the target when there is room, else beside it.
  let cardStyle: React.CSSProperties = { left: "50%", top: "50%", transform: "translate(-50%, -50%)" };
  if (rect) {
    const vw = window.innerWidth, vh = window.innerHeight;
    if (rect.bottom + 220 < vh && rect.width < vw / 2) {
      cardStyle = { top: rect.bottom + pad + 12, left: Math.min(vw - W - 16, Math.max(16, rect.left + rect.width / 2 - W / 2)) };
    } else if (rect.right + W + 30 < vw) {
      cardStyle = { left: rect.right + pad + 14, top: Math.min(vh - 240, Math.max(16, rect.top - 20)) };
    } else {
      cardStyle = { left: Math.max(16, rect.left - W - 20), top: Math.min(vh - 240, Math.max(16, rect.top - 20)) };
    }
  }
  return createPortal(
    <div data-block-shortcuts data-tour-overlay className="fixed inset-0 z-[300]" role="dialog" aria-modal aria-label={t(`tour.${s.id}.t` as TKey)}>
      {rect ? (
        <div className="pointer-events-none absolute rounded-xl transition-all duration-300 ease-out"
          style={{ left: rect.left - pad, top: rect.top - pad, width: rect.width + 2 * pad, height: rect.height + 2 * pad,
            boxShadow: "0 0 0 9999px rgba(8,16,13,.62), 0 0 0 3px var(--accent), 0 0 24px 4px color-mix(in srgb, var(--accent) 60%, transparent)" }} />
      ) : <div className="absolute inset-0 bg-[rgba(8,16,13,.62)] backdrop-blur-[2px]" />}
      <div key={step} className="u-scale-in absolute rounded-xl border border-border bg-surface p-5 text-fg shadow-2xl" style={{ width: W, ...cardStyle }}>
        {!rect && <div className="mb-3 flex size-11 items-center justify-center rounded-full bg-accent-soft text-accent"><Sparkles className="size-5" /></div>}
        <div className="mb-1 text-[16px] font-bold">{t(`tour.${s.id}.t` as TKey)}</div>
        <p className="text-[13px] leading-relaxed text-muted">{t(`tour.${s.id}.b` as TKey)}</p>
        <div className="mt-4 flex items-center gap-2">
          <div className="flex gap-1">{STEPS.map((x, i) => <span key={x.id} className={`h-1.5 rounded-full transition-all ${i === step ? "w-5 bg-accent" : "w-1.5 bg-border-strong"}`} />)}</div>
          <span className="tabular ms-1 whitespace-nowrap text-[11px] text-muted" dir="ltr">{t("tour.step", { i: step + 1, n: STEPS.length })}</span>
          <div className="ms-auto flex gap-1.5">
            {!last && <Button size="sm" variant="ghost" onClick={finish}>{t("tour.skip")}</Button>}
            {step > 0 && <Button size="sm" onClick={() => setStep(step - 1)}>{t("tour.back")}</Button>}
            <Button size="sm" variant="primary" onClick={() => (last ? finish() : setStep(step + 1))}>{t(last ? "tour.done" : "tour.next")}</Button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
