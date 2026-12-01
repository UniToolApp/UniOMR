import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { RadioDot } from "./ui/check";

/** Which exam version to print on the sheets: none (the student shades it),
 * one fixed version (printed already shaded), or alternating A, B, A, B … */
export function PrintVersionPicker({ letters, value, onChange }: { letters: string[]; value: string; onChange: (v: string) => void }) {
  const { t } = useI18n();
  if (letters.length < 2) return null;
  const options: { value: string; label: string; hint: string }[] = [
    { value: "", label: t("pv.none"), hint: t("pv.noneHint") },
    ...letters.map((v) => ({ value: v, label: t("pv.fixed", { v }), hint: t("pv.fixedHint", { v }) })),
    { value: "alternate", label: t("pv.alternate", { seq: letters.join("، ") }), hint: t("pv.alternateHint") },
  ];
  return (
    <fieldset className="space-y-2">
      <legend className="mb-2 text-[13px] font-medium">{t("pv.title")}</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {options.map((o) => (
          <label key={o.value || "none"} className={cn("flex cursor-pointer items-start gap-2.5 rounded-md border p-3 text-[13px]",
            value === o.value ? "border-accent bg-accent-soft/60" : "border-border hover:bg-surface-2")}>
            <input type="radio" name="print-version" checked={value === o.value} onChange={() => onChange(o.value)} className="sr-only" />
            <RadioDot checked={value === o.value} />
            <span><span className="block font-medium">{o.label}</span><span className="block text-[12px] text-muted">{o.hint}</span></span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
