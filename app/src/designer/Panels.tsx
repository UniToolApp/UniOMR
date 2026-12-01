import { AlertCircle, AlertTriangle, CheckCircle2, Trash2 } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input, NumberInput, Select, Textarea } from "@/components/ui/input";
import { Segmented, Switch } from "@/components/ui/misc";
import { api } from "@/lib/engine";
import { useI18n, type TKey } from "@/lib/i18n";
import type { AnswersBlock, Block, Design, IdGridBlock, InfoFieldBlock, InfoKey, Issue, QrBlock, StampBlock, TextBlock, VersionGridBlock } from "@/lib/types";
import { cn } from "@/lib/utils";
import { BLOCK_ICON, blockTitle } from "./blockMeta";

export function Section({ title, children, defaultOpen = true }: { title: ReactNode; children: ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="border-b border-border">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex w-full items-center justify-between px-4 py-2.5 text-[12px] font-semibold uppercase tracking-wider text-muted hover:text-fg">
        {title}
        <span className={cn("text-[10px] transition-transform", open ? "rotate-0" : "-rotate-90 rtl:rotate-90")}>▼</span>
      </button>
      {open && <div className="flex flex-col gap-3 px-4 pb-4">{children}</div>}
    </section>
  );
}

function Row({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <label className="grid grid-cols-[1fr_auto] items-center gap-3 text-[13px]">
      <span className="text-fg/85">{label}</span>
      <div className="w-[136px]">{children}</div>
    </label>
  );
}

function Num({ label, value, onChange, min, max, step = 0.1 }: { label: ReactNode; value: number; onChange: (v: number) => void; min?: number; max?: number; step?: number }) {
  return (
    <Row label={label}>
      <NumberInput value={value} onChange={onChange} min={min} max={max} step={step} />
    </Row>
  );
}

// ------------------------------------------------------------------ page
export function PageSettings({ design, onChange }: { design: Design; onChange: (d: Design) => void }) {
  const { t } = useI18n();
  const setPage = (p: Partial<Design["page"]>) => onChange({ ...design, page: { ...design.page, ...p } });
  const setHeader = (p: Partial<Design["header"]>) => onChange({ ...design, header: { ...design.header, ...p } });
  const setFooter = (p: Partial<Design["footer"]>) => onChange({ ...design, footer: { ...design.footer, ...p } });
  const h = design.header;
  return (
    <>
      <Section title={t("des.page")}>
        <div className="flex flex-col gap-1.5 text-[13px]">
          <span>{t("des.orientation")}</span>
          <Segmented value={design.page.orientation} onChange={(v) => setPage({ orientation: v })} options={[{ value: "portrait", label: t("tpl.portrait") }, { value: "landscape", label: t("tpl.landscape") }]} />
        </div>
        <div className="flex flex-col gap-1.5 text-[13px]">
          <span>{t("des.language")}</span>
          <Select value={design.language} onChange={(e) => onChange({ ...design, language: e.target.value as Design["language"] })} className="h-9">
            <option value="bilingual">{t("tpl.lang.bilingual")}</option>
            <option value="ar">{t("tpl.lang.ar")}</option>
            <option value="en">{t("tpl.lang.en")}</option>
          </Select>
        </div>
        <Num label={t("des.margin")} value={design.page.margin} min={13} max={40} step={0.5} onChange={(v) => setPage({ margin: v })} />
        <Num label={t("des.markerSize")} value={design.fiducials.size} min={5} max={12} step={0.5} onChange={(v) => onChange({ ...design, fiducials: { ...design.fiducials, size: v } })} />
        <Num label={t("des.markerInset")} value={design.fiducials.inset} min={4} max={15} step={0.5} onChange={(v) => onChange({ ...design, fiducials: { ...design.fiducials, inset: v } })} />
      </Section>
      <Section title={t("des.header")}>
        <Switch label={t("des.enabled")} checked={h.enabled} onChange={(v) => setHeader({ enabled: v })} />
        {h.enabled && (
          <>
            <Field2 label={t("des.examTitle")}><Input dir="auto" className="h-9" value={h.exam_title} onChange={(e) => setHeader({ exam_title: e.target.value })} /></Field2>
            <div className="grid grid-cols-2 gap-2">
              <Field2 label={t("des.academicYear")}><Input dir="auto" className="h-9" value={h.academic_year} onChange={(e) => setHeader({ academic_year: e.target.value })} /></Field2>
              <Field2 label={t("des.examDate")}><Input dir="auto" className="h-9" value={h.exam_date} onChange={(e) => setHeader({ exam_date: e.target.value })} /></Field2>
            </div>
            <Num label={t("des.height")} value={h.height} min={14} max={80} step={1} onChange={(v) => setHeader({ height: v })} />
            <div className="flex flex-col gap-1.5 text-[13px]">
              <span>{t("des.direction")}</span>
              <Segmented value={h.direction} onChange={(v) => setHeader({ direction: v })} options={[{ value: "rtl", label: "RTL ←" }, { value: "ltr", label: "LTR →" }]} />
            </div>
            <Switch label={t("des.showLogo")} checked={h.show_logo} onChange={(v) => setHeader({ show_logo: v })} />
            {h.show_logo && (
              <Row label={t("des.logoSide")}>
                <Select className="h-9" value={h.logo_side} onChange={(e) => setHeader({ logo_side: e.target.value as Design["header"]["logo_side"] })}>
                  <option value="start">{t("des.side.start")}</option>
                  <option value="end">{t("des.side.end")}</option>
                  <option value="both">{t("des.side.both")}</option>
                </Select>
              </Row>
            )}
            <Switch label={t("des.showUniversity")} checked={h.show_university} onChange={(v) => setHeader({ show_university: v })} />
            <Switch label={t("des.showUniversityAlt")} checked={h.show_university_alt} onChange={(v) => setHeader({ show_university_alt: v })} />
            <Switch label={t("des.showCollege")} checked={h.show_college} onChange={(v) => setHeader({ show_college: v })} />
            <Switch label={t("des.showDepartment")} checked={h.show_department} onChange={(v) => setHeader({ show_department: v })} />
            <Switch label={t("des.showFaculty")} checked={h.show_faculty} onChange={(v) => setHeader({ show_faculty: v })} />
            <Switch label={t("des.showExamHeader")} checked={h.show_exam_header} onChange={(v) => setHeader({ show_exam_header: v })} />
          </>
        )}
      </Section>
      <Section title={t("des.footer")} defaultOpen={false}>
        <Switch label={t("des.enabled")} checked={design.footer.enabled} onChange={(v) => setFooter({ enabled: v })} />
        {design.footer.enabled && (
          <>
            <Field2 label={t("des.footerText")}><Input dir="auto" className="h-9" value={design.footer.text} onChange={(e) => setFooter({ text: e.target.value })} /></Field2>
            <Switch label={t("des.showContact")} checked={design.footer.show_contact} onChange={(v) => setFooter({ show_contact: v })} />
            <Switch label={t("des.showLayoutId")} checked={design.footer.show_layout_id} onChange={(v) => setFooter({ show_layout_id: v })} />
          </>
        )}
      </Section>
    </>
  );
}

function Field2({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-[13px]">
      <span className="text-fg/85">{label}</span>
      {children}
    </label>
  );
}

// ------------------------------------------------------------------ block list
export function BlockList({ design, selected, issues, onSelect }: { design: Design; selected?: string; issues: Issue[]; onSelect: (id: string) => void }) {
  const { t } = useI18n();
  const errs = new Set(issues.filter((i) => i.level === "error").map((i) => i.block));
  return (
    <Section title={t("des.blocks")}>
      <ul className="-mx-2 flex flex-col">
        {design.blocks.map((b) => {
          const Icon = BLOCK_ICON[b.type];
          return (
            <li key={b.id}>
              <button
                type="button"
                onClick={() => onSelect(b.id)}
                className={cn("flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-start text-[13px]", selected === b.id ? "bg-accent-soft text-accent-strong" : "hover:bg-surface-2")}
              >
                <Icon className="size-4 shrink-0 text-muted" />
                <span className="flex-1 truncate">{blockTitle(b, t)}</span>
                {errs.has(b.id) && <AlertCircle className="size-3.5 text-danger" />}
              </button>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

// ------------------------------------------------------------------ inspector
const INFO_KEYS: InfoKey[] = ["student_name", "student_id", "exam_code", "department", "stage", "section", "date", "subject", "signature", "custom"];
const INFO_LABELS: Record<InfoKey, string> = {
  student_name: "اسم الطالب / Student name", student_id: "الرقم الجامعي / Student ID", exam_code: "رمز الامتحان / Exam code",
  department: "القسم / Department", stage: "المرحلة / Stage", section: "الشعبة / Section", date: "التاريخ / Date",
  subject: "المادة / Subject", signature: "التوقيع / Signature", custom: "مخصص / Custom",
};

export function Inspector({ block, page, onChange, onDelete }: { block?: Block; page?: { W: number; margin: number; width?: number }; onChange: (patch: Partial<Block>) => void; onDelete: () => void }) {
  const { t } = useI18n();
  if (!block) return <p className="px-4 py-4 text-[13px] leading-relaxed text-muted">{t("des.selectHint")}</p>;
  const set = <K extends Block>(p: Partial<K>) => onChange(p as Partial<Block>);
  const Icon = BLOCK_ICON[block.type];
  return (
    <div className="flex flex-col gap-3 px-4 pb-4 pt-3">
      <div className="flex items-center gap-2 pt-1 text-[14px] font-semibold"><Icon className="size-4 text-accent" />{blockTitle(block, t)}</div>
      {page && (
        <div className="flex flex-col gap-1.5 text-[13px]">
          <span className="text-fg/85">{t("sd.placeOnPage")}</span>
          <div className="grid grid-cols-3 gap-1.5">
            {(["right", "center", "left"] as const).map((side) => {
              const w = "w" in block ? block.w : block.type === "qr" ? block.size : page.width ?? 0;
              const x = side === "left" ? page.margin : side === "right" ? page.W - page.margin - w : (page.W - w) / 2;
              return (
                <button key={side} type="button" onClick={() => onChange({ x: +x.toFixed(2) })}
                  className="rounded-xl border border-border px-2 py-1.5 text-[12.5px] hover:border-accent hover:bg-accent-soft">
                  {t(`sd.${side}` as TKey)}
                </button>
              );
            })}
          </div>
        </div>
      )}
      <details className="group rounded-xl border border-border px-3 py-2 text-[13px]">
        <summary className="cursor-pointer select-none text-muted">{t("sd.advanced")}</summary>
        <div className="mt-2 grid grid-cols-2 gap-2">
          <Field2 label={t("des.x")}><NumberInput value={block.x} step={0.5} onChange={(v) => onChange({ x: v })} /></Field2>
          <Field2 label={t("des.y")}><NumberInput value={block.y} step={0.5} onChange={(v) => onChange({ y: v })} /></Field2>
          {"w" in block && <Field2 label={t("des.w")}><NumberInput value={block.w} step={0.5} min={10} onChange={(v) => set({ w: v })} /></Field2>}
          {"h" in block && <Field2 label={t("des.h")}><NumberInput value={block.h} step={0.5} min={5} onChange={(v) => set({ h: v })} /></Field2>}
        </div>
        {block.type === "answers" && <div className="mt-3 flex flex-col gap-3"><AnswersAdvanced block={block} set={set} /></div>}
      </details>

      {block.type === "info_field" && (
        <>
          <Field2 label={t("des.field")}>
            <Select className="h-9" value={block.key} onChange={(e) => set<InfoFieldBlock>({ key: e.target.value as InfoKey })}>
              {INFO_KEYS.map((k) => <option key={k} value={k}>{INFO_LABELS[k]}</option>)}
            </Select>
          </Field2>
          <Field2 label={t("des.label")}><Input dir="auto" className="h-9" placeholder={t("des.labelPlaceholder")} value={block.label} onChange={(e) => set<InfoFieldBlock>({ label: e.target.value })} /></Field2>
        </>
      )}

      {block.type === "answers" && <AnswersInspector block={block} set={set} />}

      {block.type === "id_grid" && (
        <>
          <Field2 label={t("des.kind")}>
            <Segmented value={block.kind} onChange={(v) => set<IdGridBlock>({ kind: v })} options={[{ value: "student_id", label: t("des.kind.student_id") }, { value: "exam_code", label: t("des.kind.exam_code") }]} />
          </Field2>
          <Num label={t("des.digits")} value={block.digits} min={1} max={14} step={1} onChange={(v) => set<IdGridBlock>({ digits: Math.round(v) })} />
          {block.kind === "student_id" && <AutoDigits current={block.digits} onSet={(n) => set<IdGridBlock>({ digits: n })} />}
          <Num label={t("des.bubbleD")} value={block.bubble_d} min={2.6} max={8} onChange={(v) => set<IdGridBlock>({ bubble_d: v })} />
          <Num label={t("des.colPitch")} value={block.col_pitch} min={3} max={15} onChange={(v) => set<IdGridBlock>({ col_pitch: v })} />
          <Num label={t("des.rowPitch")} value={block.row_pitch} min={2.5} max={15} onChange={(v) => set<IdGridBlock>({ row_pitch: v })} />
          <Switch label={t("des.writeBoxes")} checked={block.write_boxes} onChange={(v) => set<IdGridBlock>({ write_boxes: v })} />
        </>
      )}

      {block.type === "version_grid" && (
        <>
          <Field2 label={t("des.versions")}>
            <Segmented value={String(block.versions)} onChange={(v) => set<VersionGridBlock>({ versions: Number(v) })}
              options={["2", "3", "4"].map((n) => ({ value: n, label: "ABCD".slice(0, Number(n)).split("").join(" ") }))} />
          </Field2>
          <p className="text-[12px] text-muted">{t("des.versionsHint")}</p>
          <Num label={t("des.bubbleD")} value={block.bubble_d} min={3} max={8} onChange={(v) => set<VersionGridBlock>({ bubble_d: v })} />
        </>
      )}

      {block.type === "stamp" && (
        <>
          <Field2 label={t("des.kind")}>
            <Segmented value={block.kind} onChange={(v) => set<StampBlock>({ kind: v })}
              options={(["committee", "department", "custom"] as const).map((k) => ({ value: k, label: t(`des.stamp.${k}` as TKey) }))} />
          </Field2>
          <Field2 label={t("des.label")}><Input dir="auto" className="h-9" placeholder={t(`des.stamp.${block.kind}` as TKey)} value={block.label} onChange={(e) => set<StampBlock>({ label: e.target.value })} /></Field2>
          <Num label={t("des.w")} value={block.w} min={20} max={120} step={1} onChange={(v) => set<StampBlock>({ w: v })} />
          <Num label={t("des.height")} value={block.h} min={15} max={80} step={1} onChange={(v) => set<StampBlock>({ h: v })} />
        </>
      )}

      {block.type === "qr" && (
        <>
          <Num label={t("des.qrSize")} value={block.size} min={12} max={60} step={1} onChange={(v) => set<QrBlock>({ size: v })} />
          <Switch label={t("des.showSerial")} checked={block.show_serial} onChange={(v) => set<QrBlock>({ show_serial: v })} />
        </>
      )}

      {block.type === "text" && (
        <>
          <Field2 label={t("des.text")}><Textarea dir="auto" rows={6} value={block.text} onChange={(e) => set<TextBlock>({ text: e.target.value })} /></Field2>
          <Num label={t("des.fontSize")} value={block.font_size} min={5} max={24} step={0.5} onChange={(v) => set<TextBlock>({ font_size: v })} />
          <Switch label={t("des.markingExample")} checked={block.show_marking_example} onChange={(v) => set<TextBlock>({ show_marking_example: v })} />
        </>
      )}

      <Button variant="danger" size="sm" className="mt-2 self-start" onClick={onDelete}><Trash2 />{t("des.delete")}</Button>
    </div>
  );
}

function AnswersAdvanced({ block, set }: { block: AnswersBlock; set: <K extends Block>(p: Partial<K>) => void }) {
  const { t } = useI18n();
  const s = (p: Partial<AnswersBlock>) => set<AnswersBlock>(p);
  return (
    <>
      <Num label={t("des.bubbleD")} value={block.bubble_d} min={2.6} max={8} onChange={(v) => s({ bubble_d: v })} />
      <Num label={t("des.bubbleGap")} value={block.bubble_gap} min={0.8} max={8} onChange={(v) => s({ bubble_gap: v })} />
      <Num label={t("des.rowPitch")} value={block.row_pitch} min={2.5} max={15} onChange={(v) => s({ row_pitch: v })} />
      <Num label={t("des.columnGap")} value={block.column_gap} min={1} max={30} step={0.5} onChange={(v) => s({ column_gap: v })} />
      <Num label={t("des.numberW")} value={block.number_w} min={4} max={20} step={0.5} onChange={(v) => s({ number_w: v })} />
    </>
  );
}

function AnswersInspector({ block, set }: { block: AnswersBlock; set: <K extends Block>(p: Partial<K>) => void }) {
  const { t } = useI18n();
  const s = (p: Partial<AnswersBlock>) => set<AnswersBlock>(p);
  return (
    <>
      <Field2 label={t("sec.title")}><Input dir="auto" className="h-9" placeholder={t("sec.titlePlaceholder")} value={block.title ?? ""} onChange={(e) => s({ title: e.target.value })} /></Field2>
      <Num label={t("des.questionStart")} value={block.question_start} min={1} max={999} step={1} onChange={(v) => s({ question_start: Math.round(v) })} />
      <Num label={t("des.questionCount")} value={block.question_count} min={1} max={300} step={1} onChange={(v) => s({ question_count: Math.round(v) })} />
      <Row label={t("des.options")}>
        <Select className="h-9" value={block.options} onChange={(e) => s({ options: Number(e.target.value) })}>{[2, 3, 4, 5].map((c) => <option key={c} value={c}>{c}</option>)}</Select>
      </Row>
      <Row label={t("des.labelSet")}>
        <Select className="h-9" value={block.label_set} onChange={(e) => s({ label_set: e.target.value as AnswersBlock["label_set"] })}>
          {(["latin", "arabic", "numeric", "truefalse_ar", "truefalse_en"] as const).map((k) => <option key={k} value={k}>{t(`des.labelSet.${k}` as TKey)}</option>)}
        </Select>
      </Row>
      <Num label={t("des.columns")} value={block.columns} min={1} max={8} step={1} onChange={(v) => s({ columns: Math.round(v) })} />
      <Row label={t("des.labelStyle")}>
        <Select className="h-9" value={block.label_style} onChange={(e) => s({ label_style: e.target.value as AnswersBlock["label_style"] })}>
          <option value="inside">{t("des.labelStyle.inside")}</option>
          <option value="header">{t("des.labelStyle.header")}</option>
        </Select>
      </Row>
      <Row label={t("des.rowDirection")}>
        <Select className="h-9" value={block.direction} onChange={(e) => s({ direction: e.target.value as AnswersBlock["direction"] })}>
          <option value="auto">{t("des.dir.auto")}</option>
          <option value="ltr">{t("des.dir.ltr")}</option>
          <option value="rtl">{t("des.dir.rtl")}</option>
        </Select>
      </Row>
    </>
  );
}

// ------------------------------------------------------------------ issues
/** Localised issue text by code; falls back to the engine's English message. */
export function issueText(i: Issue, t: (k: TKey) => string) {
  const key = `issue.${i.code}` as TKey;
  const s = t(key);
  return s === key ? i.message : s;
}

export function IssuesList({ issues, onSelect }: { issues: Issue[]; onSelect: (id: string) => void }) {
  const { t } = useI18n();
  if (!issues.length)
    return <p className="flex items-start gap-2 px-4 py-3 text-[13px] text-success"><CheckCircle2 className="mt-0.5 size-4 shrink-0" />{t("des.noIssues")}</p>;
  const sorted = [...issues].sort((a, b) => (a.level === b.level ? 0 : a.level === "error" ? -1 : 1));
  return (
    <ul className="flex flex-col gap-1 px-2 pb-3">
      {sorted.map((i, n) => (
        <li key={n}>
          <button type="button" disabled={!i.block} onClick={() => i.block && onSelect(i.block)} className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-start text-[12.5px] leading-snug hover:bg-surface-2 disabled:hover:bg-transparent">
            {i.level === "error" ? <AlertCircle className="mt-0.5 size-3.5 shrink-0 text-danger" /> : <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" />}
            <span>{issueText(i, t)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Student-ID digits from the student list (longest student number). */
function AutoDigits({ current, onSet }: { current: number; onSet: (n: number) => void }) {
  const { t } = useI18n();
  const [digits, setDigits] = useState<number | null>(null);
  useEffect(() => {
    api.students.idLength().then((r) => setDigits(r.digits)).catch(() => setDigits(null));
  }, []);
  if (!digits) return <p className="text-[12px] text-muted">{t("des.digitsHint")}</p>;
  if (digits === current) return <p className="text-[12px] text-accent-strong">{t("des.digitsMatch").replace("{n}", String(digits))}</p>;
  return (
    <Button size="sm" variant="secondary" className="w-full" onClick={() => onSet(digits)}>
      {t("des.digitsAuto").replace("{n}", String(digits))}
    </Button>
  );
}
