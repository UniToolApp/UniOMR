// Answer-key groups (see engine/uniomr/services/groups.py): versions A–D on
// the sheet, the student's stage 1–4, or the morning / evening shift.
import type { TKey } from "./i18n";

export type KeyBy = "version" | "stage" | "shift";

/** Display name of a group, e.g. "النموذج A", "المرحلة الثانية", "صباحي". */
export function groupLabel(keyBy: KeyBy | undefined, id: string, t: (k: TKey, v?: Record<string, string | number>) => string): string {
  if (keyBy === "stage") return t(`grp.stage.${id}` as TKey);
  if (keyBy === "shift") return t(`grp.shift.${id}` as TKey);
  return t("grp.version", { v: id });
}

/** Column / field title for the group of a paper. */
export function groupTitle(keyBy: KeyBy | undefined, t: (k: TKey) => string): string {
  return t(keyBy === "stage" ? "grp.titleStage" : keyBy === "shift" ? "grp.titleShift" : "ex.version");
}
