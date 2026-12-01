import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/misc";
import { api } from "@/lib/engine";
import { useI18n, type TKey } from "@/lib/i18n";
import type { Design } from "@/lib/types";

/** The sheet as a student would hand it in (sample pencil marks). */
export function FilledPreviewDialog({ design, open, onClose }: { design: Design; open: boolean; onClose: () => void }) {
  const { t } = useI18n();
  const [img, setImg] = useState<string>();
  const [error, setError] = useState<string>();
  const [seed, setSeed] = useState(7);
  useEffect(() => {
    if (!open) return;
    setImg(undefined);
    setError(undefined);
    api.designer.previewFilled(design, seed).then((r) => setImg(r.png_base64)).catch((e) => setError((e as Error).message));
  }, [open, design, seed]);
  return (
    <Dialog open={open} onClose={onClose} title={t("fp.title")} className="w-[min(96vw,860px)]"
      footer={<><Button variant="ghost" onClick={() => setSeed((s) => s + 1)}>{t("fp.another")}</Button><Button onClick={onClose}>{t("common.close")}</Button></>}>
      <p className="mb-3 text-[13px] text-muted">{t("fp.hint")}</p>
      <div className="flex max-h-[70vh] justify-center overflow-auto rounded-lg bg-canvas p-4">
        {error ? <p className="text-danger">{error}</p> : img ? <img src={`data:image/png;base64,${img}`} alt={t("fp.title")} className="w-full max-w-[720px] bg-white shadow" /> : <Spinner className="my-20" />}
      </div>
    </Dialog>
  );
}

const STEPS: { title: TKey; body: TKey }[] = [
  { title: "guide.s1", body: "guide.s1b" },
  { title: "guide.s2", body: "guide.s2b" },
  { title: "guide.s3", body: "guide.s3b" },
  { title: "guide.s4", body: "guide.s4b" },
  { title: "guide.s5", body: "guide.s5b" },
  { title: "guide.s6", body: "guide.s6b" },
];
const TIPS: TKey[] = ["guide.t1", "guide.t2", "guide.t3", "guide.t4", "guide.t5"];
const KEYS: [string, TKey][] = [
  ["Ctrl+Z / Ctrl+Y", "guide.k.undo"], ["Shift + click", "guide.k.multi"], ["Ctrl+C / Ctrl+V / Ctrl+D", "guide.k.copy"],
  ["← ↑ → ↓", "guide.k.nudge"], ["Delete", "guide.k.delete"], ["Alt + drag", "guide.k.free"],
];

/** How to design a bubble sheet, step by step. */
export function DesignGuideDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useI18n();
  return (
    <Dialog open={open} onClose={onClose} title={t("guide.title")} className="w-[min(96vw,760px)]" footer={<Button variant="primary" onClick={onClose}>{t("guide.done")}</Button>}>
      <div className="max-h-[70vh] space-y-6 overflow-y-auto pe-1 text-[13.5px] leading-relaxed">
        <ol className="space-y-3">
          {STEPS.map((s, i) => (
            <li key={s.title} className="flex gap-3">
              <span className="flex size-7 shrink-0 items-center justify-center rounded-full border-2 border-accent font-bold text-accent-strong">{i + 1}</span>
              <div><div className="font-semibold">{t(s.title)}</div><div className="text-muted">{t(s.body)}</div></div>
            </li>
          ))}
        </ol>
        <div>
          <div className="mb-2 font-semibold">{t("guide.tips")}</div>
          <ul className="list-disc space-y-1 ps-5 text-muted">{TIPS.map((k) => <li key={k}>{t(k)}</li>)}</ul>
        </div>
        <div>
          <div className="mb-2 font-semibold">{t("guide.keys")}</div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
            {KEYS.map(([k, d]) => (
              <div key={k} className="contents">
                <dt><kbd dir="ltr" className="rounded border border-border-strong bg-surface-2 px-1.5 py-0.5 font-mono text-[11.5px]">{k}</kbd></dt>
                <dd className="text-muted">{t(d)}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </Dialog>
  );
}
