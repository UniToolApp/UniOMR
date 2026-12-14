/** The phone as a scanner: a QR code the phone opens on the same Wi-Fi; its
 *  photos arrive here live, each one popping in as it lands. */
import { CheckCircle2, Copy, Play, Smartphone, Wifi } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/misc";
import { useToast } from "@/components/ui/toast";
import { api } from "@/lib/engine";
import { useI18n } from "@/lib/i18n";
import type { MobileStatus } from "@/lib/types";
import { cn } from "@/lib/utils";

export function MobileScanDialog({ examId, onClose, onRead }: { examId: number; onClose: () => void; onRead: (paperIds: number[]) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [st, setSt] = useState<MobileStatus | null>(null);
  const [err, setErr] = useState<string>();
  const seen = useRef(0);
  const [fresh, setFresh] = useState(0);
  useEffect(() => {
    let alive = true;
    let h = 0;
    api.mobile.start(examId).then((s) => { if (alive) setSt(s); }).catch((e) => setErr((e as Error).message));
    const poll = () => {
      h = window.setTimeout(() => {
        api.mobile.status().then((s) => {
          if (!alive) return;
          setSt(s);
          if ((s.count ?? 0) > seen.current) { setFresh(Date.now()); seen.current = s.count ?? 0; }
        }).catch(() => {}).finally(() => { if (alive) poll(); });
      }, 1200);
    };
    poll();
    return () => { alive = false; window.clearTimeout(h); void api.mobile.stop(); };
  }, [examId]);
  const items = [...(st?.received ?? [])].reverse();
  const ids = items.flatMap((r) => r.paper_ids);
  return (
    <Dialog open onClose={onClose} className="w-[min(96vw,900px)]"
      title={<span className="flex items-center gap-2"><Smartphone className="size-4 text-accent" />{t("mob.title")}</span>}
      footer={<>
        <span className="me-auto text-[12px] text-muted">{t("mob.private")}</span>
        <Button variant="ghost" onClick={onClose}>{t("common.close")}</Button>
        <Button variant="primary" disabled={!ids.length} onClick={() => onRead(ids)}><Play />{t("mob.read", { n: ids.length })}</Button>
      </>}>
      {err ? <p className="py-10 text-center text-danger">{err}</p> : !st?.active ? <div className="flex justify-center py-16"><Spinner /></div> : (
        <div className="grid gap-6 md:grid-cols-[300px_1fr]">
          <div className="flex flex-col items-center gap-3">
            <div className="relative rounded-2xl border border-border bg-white p-3 shadow-sm">
              <div className="size-60 [&_svg]:size-full" dangerouslySetInnerHTML={{ __html: st.qr_svg ?? "" }} />
              <span aria-hidden className="mob-scanline pointer-events-none absolute inset-x-3 top-3 h-10 bg-gradient-to-b from-accent/0 via-accent/25 to-accent/0" />
            </div>
            <div className={cn("flex items-center gap-2 rounded-full px-3 py-1 text-[12.5px] font-medium",
              st.phone_online ? "bg-success-soft text-success" : "bg-surface-2 text-muted")}>
              <span className={cn("size-2 rounded-full", st.phone_online ? "animate-pulse bg-success" : "bg-muted/50")} />
              {st.phone_online ? t("mob.connected") : t("mob.waiting")}
            </div>
            <button type="button" className="flex max-w-full items-center gap-1.5 truncate rounded-md px-2 py-1 font-mono text-[11.5px] text-muted hover:bg-surface-2" dir="ltr"
              onClick={() => { void navigator.clipboard.writeText(st.url ?? ""); toast("success", t("cm.copied")); }}>
              <Copy className="size-3 shrink-0" />{st.url}
            </button>
          </div>
          <div className="flex min-w-0 flex-col gap-3">
            <ol className="space-y-2 text-[13px]">
              {(["mob.s1", "mob.s2", "mob.s3"] as const).map((k, i) => (
                <li key={k} className="flex items-start gap-2.5">
                  <span className="tabular mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-accent text-[11px] font-bold text-accent-fg">{i + 1}</span>
                  <span>{t(k)}</span>
                </li>
              ))}
            </ol>
            <p className="flex items-center gap-1.5 text-[12px] text-muted"><Wifi className="size-3.5" />{t("mob.sameWifi")}</p>
            <div className="flex items-baseline gap-2 border-t border-border pt-3">
              <span key={fresh} className="tabular u-pop text-3xl font-bold text-accent-strong">{st.count ?? 0}</span>
              <span className="text-[13px] text-muted">{t("mob.arrived")}</span>
            </div>
            <div className="grid max-h-[300px] grid-cols-4 gap-2 overflow-y-auto pe-1 sm:grid-cols-5">
              {items.map((r, i) => (
                <div key={r.at} className={cn("mob-arrive relative aspect-[0.72] overflow-hidden rounded-lg border bg-surface-2", r.duplicate ? "border-warning" : "border-border")}
                  style={{ animationDelay: `${Math.min(i, 4) * 40}ms` }}>
                  {r.thumb && <img alt="" src={`data:image/jpeg;base64,${r.thumb}`} className="size-full object-cover" />}
                  <span className={cn("absolute bottom-1 end-1 flex size-5 items-center justify-center rounded-full text-white", r.duplicate ? "bg-warning" : "bg-success")}>
                    {r.duplicate ? "=" : <CheckCircle2 className="size-3.5" />}
                  </span>
                </div>
              ))}
              {!items.length && Array.from({ length: 5 }, (_, i) => <div key={i} className="aspect-[0.72] rounded-lg border border-dashed border-border-strong/60" />)}
            </div>
          </div>
        </div>
      )}
    </Dialog>
  );
}
