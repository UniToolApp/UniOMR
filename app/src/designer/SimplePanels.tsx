import { ArrowDownToLine, ArrowLeftToLine, ArrowRightToLine, ArrowUpToLine } from "lucide-react";
import type { ReactNode } from "react";
import { Input } from "@/components/ui/input";
import { Segmented, Switch } from "@/components/ui/misc";
import { useI18n, type TKey } from "@/lib/i18n";
import type { AnswersBlock, Design } from "@/lib/types";
import { Section } from "./Panels";

/** Which one-click elements are present (mirrors engine design/arrange.py). */
export function elementState(d: Design): Record<string, boolean> {
  const h = d.header;
  const has = (type: string, kind?: string) => d.blocks.some((b) => b.type === type && (kind === undefined || ("kind" in b && b.kind === kind)));
  const out: Record<string, boolean> = {
    header: h.enabled,
    logo: h.enabled && h.show_logo,
    university: h.enabled && h.show_university && h.show_university_alt,
    college: h.enabled && h.show_college && h.show_department,
    exam_header: h.enabled && h.show_exam_header,
    footer: d.footer.enabled,
    qr: has("qr"),
    student_id: has("id_grid", "student_id"),
    exam_code: has("id_grid", "exam_code"),
    instructions: has("text"),
    version: has("version_grid"),
    stamp_committee: has("stamp", "committee"),
    stamp_department: has("stamp", "department"),
  };
  for (const k of ["student_name", "department", "stage", "section", "subject", "date", "signature"])
    out[`field:${k}`] = d.blocks.some((b) => b.type === "info_field" && b.key === k);
  return out;
}

const GROUPS: { title: TKey; items: string[] }[] = [
  { title: "sd.group.header", items: ["header", "logo", "university", "college", "exam_header"] },
  { title: "sd.group.student", items: ["field:student_name", "field:department", "field:stage", "field:section", "field:subject", "field:date", "field:signature"] },
  { title: "sd.group.identify", items: ["student_id", "exam_code", "version", "qr"] },
  { title: "sd.group.other", items: ["instructions", "stamp_committee", "stamp_department", "footer"] },
];

export function ElementsPanel({ design, onToggle, onChange }: { design: Design; onToggle: (el: string, on: boolean) => void; onChange: (d: Design) => void }) {
  const { t } = useI18n();
  const st = elementState(design);
  const setHeader = (p: Partial<Design["header"]>) => onChange({ ...design, header: { ...design.header, ...p } });
  return (
    <>
      {GROUPS.map((g) => (
        <Section key={g.title} title={t(g.title)}>
          {g.items.map((el) => (
            <Switch key={el} label={t(`sd.el.${el}` as TKey)} checked={!!st[el]} onChange={(v) => onToggle(el, v)} />
          ))}
          {g.title === "sd.group.header" && design.header.enabled && (
            <div className="mt-1 space-y-2">
              <Labeled label={t("des.examTitle")}><Input dir="auto" value={design.header.exam_title} onChange={(e) => setHeader({ exam_title: e.target.value })} /></Labeled>
              <div className="grid grid-cols-2 gap-2">
                <Labeled label={t("des.academicYear")}><Input dir="auto" value={design.header.academic_year} onChange={(e) => setHeader({ academic_year: e.target.value })} /></Labeled>
                <Labeled label={t("des.examDate")}><Input dir="auto" value={design.header.exam_date} onChange={(e) => setHeader({ exam_date: e.target.value })} /></Labeled>
              </div>
            </div>
          )}
        </Section>
      ))}
    </>
  );
}

function Labeled({ label, children }: { label: ReactNode; children: ReactNode }) {
  return <label className="flex flex-col gap-1 text-[13px]"><span className="text-muted">{label}</span>{children}</label>;
}

export const BUBBLE_SIZES = { small: 3.6, medium: 4.6, large: 5.4 } as const;
type BubbleSize = keyof typeof BUBBLE_SIZES;

function currentBubbleSize(d: Design): BubbleSize | "auto" {
  const a = d.blocks.find((b) => b.type === "answers") as AnswersBlock | undefined;
  if (!a) return "auto";
  const e = (Object.entries(BUBBLE_SIZES) as [BubbleSize, number][]).find(([, v]) => Math.abs(v - a.bubble_d) < 0.05);
  return e ? e[0] : "auto";
}

export function LookPanel({ design, onChange, onArrange, onChangeArrange }: { design: Design; onChange: (d: Design) => void; onArrange: (pos: string) => void; onChangeArrange: (d: Design) => void }) {
  const { t } = useI18n();
  const style = design.style;
  const setStyle = (p: Partial<Design["style"]>) => onChange({ ...design, style: { ...style, ...p } });
  const rtl = design.header.direction === "rtl";
  // Header alignment shown as physical sides; stored relative to reading direction.
  const align = design.header.text_align === "center" ? "center" : (design.header.text_align === "start") === rtl ? "right" : "left";
  const setAlign = (v: "right" | "center" | "left") =>
    onChange({ ...design, header: { ...design.header, text_align: v === "center" ? "center" : (v === "right") === rtl ? "start" : "end" } });
  const margin = design.page.margin <= 13.5 ? "narrow" : design.page.margin >= 19 ? "wide" : design.page.margin === 15 ? "normal" : "";
  const bubble = design.style.bubble_size === "auto" ? currentBubbleSize(design) : design.style.bubble_size;
  // Geometry-changing choices re-run auto-arrange so the sheet stays valid.
  const setBubble = (k: BubbleSize | "auto") => onChangeArrange({ ...design, style: { ...style, bubble_size: k } });
  return (
    <>
      <Section title={t("sd.group.language")}>
        <Segmented value={design.language} onChange={(v) => onChange({ ...design, language: v })}
          options={[{ value: "ar", label: "عربي" }, { value: "en", label: "English" }, { value: "bilingual", label: t("sd.bilingual") }]} />
        <p className="text-[12px] text-muted">{t("sd.languageHint")}</p>
      </Section>
      <Section title={t("sd.group.arrange")}>
        <p className="text-[12px] text-muted">{t("sd.arrangeHint")}</p>
        <div className="grid grid-cols-2 gap-2">
          {([["top", ArrowUpToLine], ["bottom", ArrowDownToLine], ["right", ArrowRightToLine], ["left", ArrowLeftToLine]] as const).map(([pos, Icon]) => (
            <button key={pos} type="button" onClick={() => onArrange(pos)}
              className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-[12.5px] transition-colors ${design.preset === pos ? "border-accent bg-accent-soft text-accent-strong" : "border-border hover:bg-surface-2"}`}>
              <Icon className="size-4" />{t(`des.arrange.${pos}` as TKey)}
            </button>
          ))}
        </div>
      </Section>
      <Section title={t("sd.group.page")}>
        <Row label={t("des.orientation")}>
          <Segmented value={design.page.orientation} onChange={(v) => onChangeArrange({ ...design, page: { ...design.page, orientation: v } })}
            options={[{ value: "portrait", label: t("tpl.portrait") }, { value: "landscape", label: t("tpl.landscape") }]} />
        </Row>
        <Row label={t("sd.margins")}>
          <Segmented value={margin} onChange={(v) => onChangeArrange({ ...design, page: { ...design.page, margin: v === "narrow" ? 13 : v === "wide" ? 20 : 15 } })}
            options={[{ value: "narrow", label: t("sd.narrow") }, { value: "normal", label: t("sd.normal") }, { value: "wide", label: t("sd.wide") }]} />
        </Row>
        <Row label={t("sd.headerAlign")}>
          <Segmented value={align} onChange={setAlign}
            options={[{ value: "right", label: t("sd.right") }, { value: "center", label: t("sd.center") }, { value: "left", label: t("sd.left") }]} />
        </Row>
      </Section>
      <Section title={t("sd.group.look")}>
        <Row label={t("sd.bubbleSize")}>
          <Segmented value={bubble} onChange={setBubble}
            options={[{ value: "small", label: t("sd.small") }, { value: "medium", label: t("sd.medium") }, { value: "large", label: t("sd.large") }, { value: "auto", label: t("sd.auto") }]} />
        </Row>
        <Row label={t("sd.fontSize")}>
          <Segmented value={style.font_size} onChange={(v) => setStyle({ font_size: v })}
            options={[{ value: "small", label: t("sd.small") }, { value: "normal", label: t("sd.medium") }, { value: "large", label: t("sd.large") }]} />
        </Row>
        <Switch label={t("sd.frames")} checked={style.frames} onChange={(v) => setStyle({ frames: v })} />
        <Row label={t("sd.frameWidth")}>
          <Segmented value={style.frame_width} onChange={(v) => setStyle({ frame_width: v })}
            options={[{ value: "thin", label: t("sd.thin") }, { value: "normal", label: t("sd.medium") }, { value: "thick", label: t("sd.thick") }]} />
        </Row>
        <Switch label={t("sd.rounded")} checked={style.rounded} onChange={(v) => setStyle({ rounded: v })} />
      </Section>
    </>
  );
}

function Row({ label, children }: { label: ReactNode; children: ReactNode }) {
  return <div className="flex flex-col gap-1.5 text-[13px]"><span className="text-fg/85">{label}</span>{children}</div>;
}
