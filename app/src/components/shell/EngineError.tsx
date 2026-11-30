import { PlugZap, RotateCcw } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/misc";
import { EngineError, isTauri, restartEngine } from "@/lib/engine";
import { useI18n } from "@/lib/i18n";

export function ErrorPanel({ error, onRetry }: { error: Error; onRetry?: () => void }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const down = error instanceof EngineError && error.code === "engine_unreachable";
  const desktop = isTauri();
  return (
    <div className="mx-auto mt-16 flex max-w-xl flex-col items-center gap-3 rounded-xl border border-border bg-surface p-8 text-center">
      <PlugZap className="size-8 text-danger" />
      <div className="font-semibold">{down ? t("common.engineDown") : error.message}</div>
      {down && <p className="text-sm text-muted">{desktop ? t("common.engineDownDesktop") : t("common.engineDownHint")}</p>}
      {down && <pre dir="ltr" className="max-h-40 w-full overflow-auto whitespace-pre-wrap rounded-md bg-surface-2 p-3 text-start text-[11.5px] text-muted">{error.message}</pre>}
      <div className="flex gap-2">
        {down && desktop && (
          <Button variant="primary" disabled={busy} onClick={async () => {
            setBusy(true);
            try { await restartEngine(); } catch { /* shown on retry */ }
            setTimeout(() => { setBusy(false); onRetry?.(); }, 1500);
          }}>{busy ? <Spinner /> : <RotateCcw />}{t("common.restartEngine")}</Button>
        )}
        {onRetry && <Button onClick={onRetry}>{t("common.retry")}</Button>}
      </div>
    </div>
  );
}
