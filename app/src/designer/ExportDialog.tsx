import { CheckCircle2, FileDown, Printer } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { NumberInput } from "@/components/ui/input";
import { Field, Spinner } from "@/components/ui/misc";
import { useToast } from "@/components/ui/toast";
import { api, downloadBase64, isTauri, pickSavePath } from "@/lib/engine";
import { useI18n } from "@/lib/i18n";
import type { ExportResult } from "@/lib/types";
import { cn, formatBytes } from "@/lib/utils";
import { PrintVersionPicker } from "@/components/PrintVersion";
import { RadioDot } from "@/components/ui/check";

export function ExportDialog({ templateId, templateName, open, onClose, onExported, versions = [] }: { templateId: number; templateName: string; open: boolean; onClose: () => void; onExported?: () => void; versions?: string[] }) {
  const { t } = useI18n();
  const toast = useToast();
  const [copies, setCopies] = useState(1);
  const [numbered, setNumbered] = useState(false);
  const [version, setVersion] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ExportResult>();

  async function run() {
    setBusy(true);
    try {
      let out_path: string | undefined;
      if (isTauri()) {
        const p = await pickSavePath(`${templateName}.pdf`, "pdf", "PDF");
        if (!p) return;
        out_path = p;
      }
      const r = await api.sheets.export({ template_id: templateId, copies, numbered, out_path, return_data: !isTauri(), version });
      if (r.pdf_base64) downloadBase64(r.pdf_base64, r.file_name, "application/pdf");
      setResult(r);
      onExported?.();
    } catch (e) {
      toast("error", e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const close = () => {
    setResult(undefined);
    onClose();
  };

  return (
    <Dialog
      open={open}
      onClose={close}
      title={t("exp.title")}
      footer={
        result ? (
          <Button variant="primary" onClick={close}>{t("common.close")}</Button>
        ) : (
          <>
            <Button variant="ghost" onClick={close}>{t("common.cancel")}</Button>
            <Button variant="primary" onClick={run} disabled={busy}>{busy ? <Spinner /> : <FileDown />}{t("exp.go")}</Button>
          </>
        )
      }
    >
      {result ? (
        <div className="space-y-3 text-[13.5px]">
          <div className="flex items-center gap-2 font-semibold text-success"><CheckCircle2 className="size-5" />{t("exp.done")}</div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
            <dt className="text-muted">{t("exp.file")}</dt><dd dir="ltr" className="break-all text-start text-[12px]">{result.path} <span className="text-muted">({formatBytes(result.bytes)})</span></dd>
            <dt className="text-muted">{t("exp.layoutFile")}</dt><dd dir="ltr" className="break-all text-start text-[12px]">{result.layout_path}</dd>
            <dt className="text-muted">{t("tpl.layout")}</dt><dd className="mono">{result.layout_id}</dd>
            <dt className="text-muted">{t("exp.serials")}</dt><dd className="tabular">{result.serial_start ? `${result.serial_start} – ${result.serial_end}` : "MASTER"}</dd>
          </dl>
          <p className="flex gap-2 rounded-md bg-surface-2 p-3 text-[12.5px] text-muted"><Printer className="size-4 shrink-0" />{t("exp.printHint")}</p>
        </div>
      ) : (
        <div className="space-y-4">
          <Field label={t("exp.copies")} htmlFor="exp-copies">
            <NumberInput id="exp-copies" value={copies} min={1} max={5000} step={1} onChange={(v) => setCopies(Math.max(1, Math.min(5000, Math.round(v))))} className="h-9 w-32" />
          </Field>
          <fieldset className="space-y-2">
            <legend className="mb-1.5 text-[13px] font-medium">{t("exp.mode")}</legend>
            {[false, true].map((n) => (
              <label key={String(n)} className={cn("flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 text-[13px]", numbered === n ? "border-accent bg-accent-soft/50" : "border-border")}>
                <input type="radio" name="exp-mode" checked={numbered === n} onChange={() => setNumbered(n)} className="sr-only" />
                <RadioDot checked={numbered === n} />
                {n ? t("exp.numbered") : t("exp.master")}
              </label>
            ))}
          </fieldset>
          <PrintVersionPicker letters={versions} value={version} onChange={setVersion} />
          <p className="flex gap-2 text-[12.5px] text-muted"><Printer className="size-4 shrink-0" />{t("exp.printHint")}</p>
        </div>
      )}
    </Dialog>
  );
}
