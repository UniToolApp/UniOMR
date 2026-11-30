import { PlugZap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EngineError } from "@/lib/engine";
import { useI18n } from "@/lib/i18n";

export function ErrorPanel({ error, onRetry }: { error: Error; onRetry?: () => void }) {
  const { t } = useI18n();
  const down = error instanceof EngineError && error.code === "engine_unreachable";
  return (
    <div className="mx-auto mt-16 flex max-w-lg flex-col items-center gap-3 rounded-xl border border-border bg-surface p-8 text-center">
      <PlugZap className="size-8 text-danger" />
      <div className="font-semibold">{down ? t("common.engineDown") : error.message}</div>
      {down && <p className="text-sm text-muted">{t("common.engineDownHint")}</p>}
      {onRetry && <Button onClick={onRetry}>{t("common.retry")}</Button>}
    </div>
  );
}
