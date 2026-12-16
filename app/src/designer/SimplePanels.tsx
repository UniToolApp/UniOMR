import { ArrowDownToLine, ArrowLeftToLine, ArrowRightToLine, ArrowUpToLine, Plus } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input, NumberInput, Select } from "@/components/ui/input";
import { Segmented, Switch } from "@/components/ui/misc";
import { useI18n, type TKey } from "@/lib/i18n";
import { SHEET_COLORS, type AnswersBlock, type Design, type SheetColor, type SheetTheme } from "@/lib/types";
import { cn } from "@/lib/utils";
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

export function ElementsPanel({ design, onToggle, onChange, onChangeArrange }: { design: Design; onToggle: (el: string, on: boolean) => void; onChange: (d: Design) => void; onChangeArrange: (d: Design) => void }) {
  const { t } = useI18n();
  const st = elementState(design);
  const setHeader = (p: Partial<Design["header"]>) => onChange({ ...design, header: { ...design.header, ...p } });
  return (
    <>
      <SectionsPanel design={design} onChange={onChange} onChangeArrange={onChangeArrange} />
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
        <Row label={t("sd.theme")}>
          <div role="radiogroup" className="grid grid-cols-3 gap-2">
            {(["classic", "modern", "elegant", "minimal", "bold"] as SheetTheme[]).map((th) => (
              <button key={th} type="button" role="radio" aria-checked={(style.theme ?? "classic") === th}
                onClick={() => setStyle({ theme: th, ...(th !== "classic" && (style.color ?? "ink") === "ink" ? { color: "navy" as SheetColor } : {}) })}
                className={cn("flex flex-col items-center gap-1 rounded-lg border p-1.5 text-[11.5px] transition-colors",
                  (style.theme ?? "classic") === th ? "border-accent ring-2 ring-accent/30" : "border-border hover:bg-surface-2")}>
                <ThemeThumb theme={th} color={th === "classic" ? "#8c9099" : SHEET_COLORS[style.color && style.color !== "ink" ? style.color : "navy"]} />
                {t(`sd.theme.${th}` as TKey)}
              </button>
            ))}
          </div>
        </Row>
        {(style.theme ?? "classic") !== "classic" && (
          <Row label={t("sd.color")}>
            <div role="radiogroup" className="flex flex-wrap gap-2">
              {(Object.keys(SHEET_COLORS) as SheetColor[]).map((c) => (
                <button key={c} type="button" role="radio" aria-checked={(style.color ?? "ink") === c} title={t(`sd.color.${c}` as TKey)}
                  onClick={() => setStyle({ color: c })}
                  className={cn("size-7 rounded-full ring-offset-2 ring-offset-surface transition-shadow", (style.color ?? "ink") === c ? "ring-2 ring-accent" : "hover:ring-2 hover:ring-border-strong")}
                  style={{ background: SHEET_COLORS[c] }} />
              ))}
            </div>
          </Row>
        )}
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

/** A tiny drawing of a sheet in the given look. */
function ThemeThumb({ theme, color }: { theme: SheetTheme; color: string }) {
  const band = theme === "modern" || theme === "bold";
  const box = (x: number, y: number, w: number, h: number) => theme === "minimal"
    ? <g><line x1={x} y1={y + h} x2={x + w} y2={y + h} stroke={color} strokeWidth="0.8" /><line x1={x} y1={y} x2={x + 6} y2={y} stroke={color} strokeWidth="1.6" /></g>
    : <g><rect x={x} y={y} width={w} height={h} rx={theme === "modern" ? 2.5 : 1.2} fill="none" stroke={color} strokeWidth={theme === "bold" ? 1.6 : 0.8} />
      {theme === "elegant" && <rect x={x + 1.2} y={y + 1.2} width={w - 2.4} height={h - 2.4} rx="0.6" fill="none" stroke={color} strokeWidth="0.4" />}</g>;
  return (
    <svg viewBox="0 0 48 60" className="h-12 w-auto rounded-sm bg-white shadow-sm" aria-hidden>
      {band && <rect x="5" y="4" width="38" height="11" rx="2" fill={color} opacity={theme === "bold" ? 0.14 : 0.08} />}
      <rect x="15" y="6.5" width="18" height="2" rx="1" fill={theme === "classic" ? "#333" : color} />
      <rect x="18" y="10.5" width="12" height="1.4" rx="0.7" fill="#999" />
      <line x1="5" y1="17" x2="43" y2="17" stroke={theme === "classic" ? "#bbb" : color} strokeWidth={theme === "bold" ? 1.8 : 0.7} />
      {box(5, 21, 24, 34)}{box(32, 21, 11, 16)}
      {[0, 1, 2, 3, 4, 5].map((i) => [0, 1, 2, 3].map((j) => <circle key={`${i}${j}`} cx={10 + j * 4.6} cy={26 + i * 5} r="1.5" fill="none" stroke="#333" strokeWidth="0.5" />))}
    </svg>
  );
}

function Row({ label, children }: { label: ReactNode; children: ReactNode }) {
  return <div className="flex flex-col gap-1.5 text-[13px]"><span className="text-fg/85">{label}</span>{children}</div>;
}

/** Question sections: each is an answer block with its own type, count and
 * title. Numbering stays consecutive; geometry changes re-run auto-arrange. */
function SectionsPanel({ design, onChange, onChangeArrange }: { design: Design; onChange: (d: Design) => void; onChangeArrange: (d: Design) => void }) {
  const { t } = useI18n();
  const secs = design.blocks.filter((b): b is AnswersBlock => b.type === "answers").sort((a, b) => a.question_start - b.question_start);
  const isTF = (b: AnswersBlock) => b.label_set === "truefalse_ar" || b.label_set === "truefalse_en";
  const tfSet = design.language === "en" ? "truefalse_en" : "truefalse_ar";
  const mcSet = design.language === "ar" && secs.some((b) => b.label_set === "arabic") ? "arabic" : "latin";
  const renumber = (list: AnswersBlock[]) => {
    let next = 1;
    const byId = new Map(list.map((b) => { const nb = { ...b, question_start: next }; next += b.question_count; return [b.id, nb]; }));
    return { ...design, blocks: [...design.blocks.filter((b) => b.type !== "answers"), ...list.map((b) => byId.get(b.id)!)] };
  };
  const patch = (id: string, p: Partial<AnswersBlock>, arrange = true) => {
    const next = renumber(secs.map((b) => (b.id === id ? { ...b, ...p } : b)));
    if (arrange) onChangeArrange(next);
    else onChange(next);
  };
  const add = (tf: boolean) => {
    const b: AnswersBlock = {
      ...secs[secs.length - 1], id: `answers_${Date.now().toString(36)}`, question_count: tf ? 10 : 20, options: tf ? 2 : 4,
      label_set: tf ? tfSet : mcSet, title: "", columns: 2,
    };
    onChangeArrange(renumber([...secs, b]));
  };
  const remove = (id: string) => secs.length > 1 && onChangeArrange(renumber(secs.filter((b) => b.id !== id)));
  return (
    <Section title={t("sec.group")}>
      <p className="text-[12px] text-muted">{t("sec.hint")}</p>
      <ol className="space-y-2">
        {secs.map((b, i) => (
          <li key={b.id} className="space-y-2 rounded-lg border border-border p-2.5">
            <div className="flex items-center gap-2 text-[12px] text-muted">
              <span className="tabular font-semibold text-fg">{t("sec.n", { n: i + 1 })}</span>
              <span className="tabular">{b.question_start}–{b.question_start + b.question_count - 1}</span>
              <span className="flex-1" />
              {secs.length > 1 && <button type="button" onClick={() => remove(b.id)} className="rounded px-1.5 text-muted hover:text-danger" aria-label={t("common.delete")}>×</button>}
            </div>
            <Input dir="auto" className="h-8 text-[13px]" placeholder={t("sec.titlePlaceholder")} value={b.title ?? ""}
              onChange={(e) => patch(b.id, { title: e.target.value }, false)} onBlur={() => patch(b.id, {}, true)} />
            <Segmented className="w-full" value={isTF(b) ? "tf" : "mc"} onChange={(v) => patch(b.id, v === "tf" ? { label_set: tfSet, options: 2 } : { label_set: mcSet, options: 4 })}
              options={[{ value: "mc", label: t("sec.mc") }, { value: "tf", label: t("sec.tf") }]} />
            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1 text-[12px] text-muted">{t("sec.count")}
                <NumberInput className="h-8" value={b.question_count} min={1} max={300} step={1} onChange={(v) => patch(b.id, { question_count: Math.max(1, Math.min(300, Math.round(v))) })} /></label>
              {!isTF(b) && (
                <label className="flex flex-col gap-1 text-[12px] text-muted">{t("des.options")}
                  <Select compact className="h-8" value={b.options} onChange={(e) => patch(b.id, { options: Number(e.target.value) })}>
                    {[2, 3, 4, 5].map((n) => <option key={n} value={n}>{n} ({"ABCDE".slice(0, n).split("").join(" ")})</option>)}
                  </Select></label>
              )}
            </div>
          </li>
        ))}
      </ol>
      <div className="grid grid-cols-2 gap-2">
        <Button size="sm" variant="secondary" onClick={() => add(false)}><Plus />{t("sec.addMc")}</Button>
        <Button size="sm" variant="secondary" onClick={() => add(true)}><Plus />{t("sec.addTf")}</Button>
      </div>
    </Section>
  );
}
