import { CheckCircle2, Grid3x3, Hash, Maximize, Minus, Plus, Redo2, ShieldCheck, Trash2, Undo2, XCircle } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { NumberInput, Select } from "@/components/ui/input";
import { Segmented, Spinner } from "@/components/ui/misc";
import { useToast } from "@/components/ui/toast";
import { api, call } from "@/lib/engine";
import { useHistory } from "@/lib/history";
import { useI18n, type TKey } from "@/lib/i18n";
import type { AnswerRegion, IdRegion, ImportedDesign, Issue, Region, SelfTestResult, Template } from "@/lib/types";
import { cn } from "@/lib/utils";
import { PX_PER_MM } from "./Canvas";
import { IssuesList, Section } from "./Panels";
import { activeSnap, newRegion, regionBubbles } from "./regions";
import { useZoomPan } from "./useZoomPan";

/** Fixed colours per kind of area, so answers and IDs are told apart at a
 * glance whatever the app's colour theme: green for answers, violet for IDs. */
const KIND = {
  answers: { stroke: "#1f7a4d", fill: "rgba(31,122,77,.16)", soft: "rgba(31,122,77,.10)", text: "#1f7a4d" },
  id_grid: { stroke: "#7c3aed", fill: "rgba(124,58,237,.15)", soft: "rgba(124,58,237,.10)", text: "#6d28d9" },
} as const;

type Drag =
  | { mode: "draw"; type: Region["type"]; x0: number; y0: number; x1: number; y1: number }
  | { mode: "move" | "resize"; id: string; sx: number; sy: number; dx: number; dy: number };

/**
 * Editor for existing (non-UniOMR) answer sheets: the blank sheet is shown as
 * an image; the user draws a rectangle around each block of bubbles and sets
 * how many questions/options it holds. The computed bubbles are drawn live on
 * top of the image so the user can line them up with the printed ones.
 */
export function ImportedEditor({ tpl }: { tpl: Template }) {
  const { t } = useI18n();
  const toast = useToast();
  const hist = useHistory<ImportedDesign>(tpl.design as ImportedDesign);
  const d = hist.value;
  const [img, setImg] = useState<string>();
  const [zoom, setZoom] = useState(1);
  const [sel, setSel] = useState<string>();
  const [drawType, setDrawType] = useState<Region["type"] | null>(null);
  const [showIssues, setShowIssues] = useState(false);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [issues, setIssues] = useState<Issue[]>([]);
  const [save, setSave] = useState<"saved" | "saving" | "dirty" | "failed">("saved");
  const [check, setCheck] = useState<{ running: boolean; result?: SelfTestResult; error?: string }>();
  const scrollRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const saved = useRef(d);
  useZoomPan(scrollRef, zoom, setZoom, 0.3, 4);

  useEffect(() => {
    api.templates.sheetImage(tpl.id).then((r) => setImg(r.png_base64)).catch((e) => toast("error", (e as Error).message));
  }, [tpl.id, toast]);

  // Validation + autosave.
  useEffect(() => {
    let alive = true;
    call<{ issues: Issue[] }>("designer.compile", { design: d }).then((r) => alive && setIssues(r.issues)).catch(() => {});
    if (d === saved.current) return;
    setSave("dirty");
    const h = setTimeout(async () => {
      setSave("saving");
      try {
        const res = await api.templates.update(tpl.id, { design: d as never });
        saved.current = d;
        setSave("saved");
        // The engine matched the regions to the printed bubbles while saving:
        // take its snaps for regions that haven't changed since.
        const snaps = new Map(((res.design as ImportedDesign).regions || []).map((r) => [r.id, r.snap ?? null]));
        const sent = new Map(d.regions.map((r) => [r.id, r]));
        if (alive && d.regions.some((r) => !r.snap && snaps.get(r.id))) {
          hist.replace((cur) => {
            const next = { ...cur, regions: cur.regions.map((r) => (sent.get(r.id) === r && !r.snap && snaps.get(r.id) ? { ...r, snap: snaps.get(r.id) } : r)) };
            if (cur === d) saved.current = next;
            return next;
          });
        }
      } catch (e) {
        setSave("failed");
        toast("error", (e as Error).message);
      }
    }, 800);
    return () => {
      alive = false;
      clearTimeout(h);
    };
  }, [d, tpl.id, toast]);

  const fit = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    setZoom(Math.max(0.3, Math.min(4, +Math.min((el.clientWidth - 48) / (d.page_w * PX_PER_MM), (el.clientHeight - 48) / (d.page_h * PX_PER_MM)).toFixed(2))));
  }, [d.page_w, d.page_h]);
  useEffect(() => {
    fit();
  }, [fit]);

  const scale = PX_PER_MM * zoom;
  const mm = (e: { clientX: number; clientY: number }) => {
    const r = pageRef.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / scale, y: (e.clientY - r.top) / scale };
  };
  const setRegion = (id: string, patch: Partial<Region>) =>
    hist.set((cur) => ({ ...cur, regions: cur.regions.map((r) => (r.id === id ? ({ ...r, ...patch, snap: null } as Region) : r)) }));
  const removeRegion = (id: string) => {
    hist.set((cur) => ({ ...cur, regions: cur.regions.filter((r) => r.id !== id) }));
    setSel(undefined);
  };
  const nextQuestion = () => d.regions.reduce((m, r) => (r.type === "answers" ? Math.max(m, r.first_question + r.count) : m), 1);

  // Pointer handling on the page: draw new regions, move/resize existing ones.
  useEffect(() => {
    if (!drag) return;
    const move = (e: PointerEvent) => {
      const p = mm(e);
      setDrag((g) => (!g ? g : g.mode === "draw" ? { ...g, x1: p.x, y1: p.y } : { ...g, dx: p.x - g.sx, dy: p.y - g.sy }));
    };
    const up = () => {
      setDrag((g) => {
        if (!g) return null;
        if (g.mode === "draw") {
          const x = Math.min(g.x0, g.x1), y = Math.min(g.y0, g.y1), w = Math.abs(g.x1 - g.x0), h = Math.abs(g.y1 - g.y0);
          if (w > 3 && h > 3) {
            const r = newRegion(g.type, +x.toFixed(2), +y.toFixed(2), +w.toFixed(2), +h.toFixed(2), nextQuestion());
            hist.set((cur) => ({ ...cur, regions: [...cur.regions, r] }));
            setSel(r.id);
            // Count the printed bubbles inside the rectangle and fill in the
            // number of questions / options / digits automatically.
            api.designer.detectRegion({ ...d, regions: [...d.regions, r] }, r.id).then((res) => {
              if (!Object.keys(res.patch).length) return;
              hist.replace((cur) => ({ ...cur, regions: cur.regions.map((x) => (x.id === r.id && x.x === r.x && x.y === r.y && x.w === r.w && x.h === r.h ? ({ ...x, ...res.patch, snap: null } as Region) : x)) }));
              const p = res.patch as { count?: number; options?: number; digits?: number };
              toast("success", p.digits ? t("imp.detectedId").replace("{n}", String(p.digits)) : t("imp.detectedAnswers").replace("{q}", String(p.count)).replace("{o}", String(p.options)));
            }).catch(() => {});
          }
          setDrawType(null);
        } else {
          const r = d.regions.find((x) => x.id === g.id);
          if (r && (Math.abs(g.dx) > 0.2 || Math.abs(g.dy) > 0.2)) {
            if (g.mode === "move") setRegion(g.id, { x: +(r.x + g.dx).toFixed(2), y: +(r.y + g.dy).toFixed(2) });
            else setRegion(g.id, { w: +Math.max(3, r.w + g.dx).toFixed(2), h: +Math.max(3, r.h + g.dy).toFixed(2) });
          }
        }
        return null;
      });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drag !== null, d.regions, scale]);

  const onPageDown = (e: RPointerEvent) => {
    if (e.button !== 0) return;
    if (drawType) {
      e.preventDefault();
      e.stopPropagation();
      const p = mm(e);
      setDrag({ mode: "draw", type: drawType, x0: p.x, y0: p.y, x1: p.x, y1: p.y });
    } else {
      setSel(undefined);
    }
  };
  const startRegion = (e: RPointerEvent, id: string, mode: "move" | "resize") => {
    if (e.button !== 0 || drawType) return;
    e.preventDefault();
    e.stopPropagation();
    setSel(id);
    const p = mm(e);
    setDrag({ mode, id, sx: p.x, sy: p.y, dx: 0, dy: 0 });
  };

  // Regions with in-progress drag applied, for live preview.
  const shown = d.regions.map((r) => {
    if (drag && drag.mode !== "draw" && drag.id === r.id)
      return drag.mode === "move" ? { ...r, x: r.x + drag.dx, y: r.y + drag.dy } : { ...r, w: Math.max(3, r.w + drag.dx), h: Math.max(3, r.h + drag.dy) };
    return r;
  });
  const selected = d.regions.find((r) => r.id === sel);
  const errors = issues.filter((i) => i.level === "error").length;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-1 border-b border-border bg-surface px-3 py-2">
        <span className="me-2 text-[15px] font-semibold" dir="auto">{tpl.name}</span>
        <span className={cn("text-[12px]", save === "failed" ? "text-danger" : save === "dirty" ? "text-warning" : "text-muted")}>
          {t(save === "saved" ? "des.saved" : save === "saving" ? "des.saving" : save === "dirty" ? "common.unsaved" : "des.saveFailed")}
        </span>
        <div className="mx-2 h-5 w-px bg-border" />
        <Button size="icon" variant="ghost" aria-label={t("des.undo")} disabled={!hist.canUndo} onClick={hist.undo}><Undo2 className="rtl:-scale-x-100" /></Button>
        <Button size="icon" variant="ghost" aria-label={t("des.redo")} disabled={!hist.canRedo} onClick={hist.redo}><Redo2 className="rtl:-scale-x-100" /></Button>
        <div className="mx-1 h-5 w-px bg-border" />
        <Button size="icon" variant="ghost" aria-label={t("des.zoomOut")} onClick={() => setZoom(Math.max(0.3, +(zoom / 1.15).toFixed(2)))}><Minus /></Button>
        <input type="range" min={30} max={400} step={5} value={Math.round(zoom * 100)} aria-label={t("sd.zoom")} onChange={(e) => setZoom(Number(e.target.value) / 100)} className="w-24 accent-[var(--accent)]" />
        <span className="tabular w-11 text-center text-[12.5px] text-muted">{Math.round(zoom * 100)}%</span>
        <Button size="icon" variant="ghost" aria-label={t("des.zoomIn")} onClick={() => setZoom(Math.min(4, +(zoom * 1.15).toFixed(2)))}><Plus /></Button>
        <Button size="icon" variant="ghost" aria-label={t("des.zoomFit")} onClick={fit}><Maximize /></Button>
        <span className="flex-1" />
        <Button size="sm" variant="ghost" disabled={errors > 0} onClick={async () => {
          setCheck({ running: true });
          try { setCheck({ running: false, result: await api.designer.selfTest(d as never) }); } catch (e) { setCheck({ running: false, error: (e as Error).message }); }
        }}><ShieldCheck />{t("des.check")}</Button>
      </div>

      <div className="flex min-h-0 flex-1">
        <aside className="w-80 shrink-0 overflow-y-auto border-e border-border bg-surface">
          <Section title={t("imp.howTo")}>
            <ol className="list-decimal space-y-1 ps-5 text-[12.5px] text-muted">
              <li>{t("imp.step1")}</li>
              <li>{t("imp.step2")}</li>
              <li>{t("imp.step3")}</li>
              <li>{t("imp.step4")}</li>
            </ol>
            <div className="grid gap-2">
              {(["answers", "id_grid"] as const).map((k) => {
                const on = drawType === k;
                const c = KIND[k];
                return (
                  <button key={k} type="button" aria-pressed={on} onClick={() => setDrawType(on ? null : k)}
                    className="flex h-10 items-center justify-center gap-2 rounded-md border text-[13.5px] font-medium transition-colors [&_svg]:size-4"
                    style={on ? { background: c.stroke, borderColor: c.stroke, color: "#fff" } : { borderColor: c.stroke, color: c.text, background: c.soft }}>
                    {k === "answers" ? <Grid3x3 /> : <Hash />}{t(k === "answers" ? "imp.addAnswers" : "imp.addId")}
                  </button>
                );
              })}
              {drawType && <p className="rounded-md px-3 py-2 text-[12.5px]" style={{ background: KIND[drawType].soft, color: KIND[drawType].text }}>{t("imp.drawNow")}</p>}
            </div>
          </Section>
          <Section title={t("imp.regions")}>
            {!d.regions.length ? <p className="text-[12.5px] text-muted">{t("imp.noRegions")}</p> : (
              <ul className="-mx-2 flex flex-col">
                {d.regions.map((r) => (
                  <li key={r.id}>
                    <button type="button" onClick={() => setSel(r.id)} className={cn("flex w-full items-center gap-2 rounded-xl px-2 py-1.5 text-start text-[13px]", sel === r.id ? "bg-accent-soft text-accent-strong" : "hover:bg-surface-2")}>
                      {r.type === "answers" ? <Grid3x3 className="size-4" style={{ color: KIND.answers.stroke }} /> : <Hash className="size-4" style={{ color: KIND.id_grid.stroke }} />}
                      <span className="flex-1">{r.type === "answers" ? `${t("imp.questions")} ${r.first_question}–${r.first_question + r.count - 1}` : t(`des.kind.${r.kind}` as TKey)}</span>
                      <SnapBadge r={r} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Section>
          {selected && <RegionProps r={selected} onChange={(p) => setRegion(selected.id, p)} onDelete={() => removeRegion(selected.id)} />}
          <p className="px-4 pb-1 pt-3 text-[12px] leading-relaxed text-muted">{t("imp.alignHint")}</p>
          <p className="px-4 pb-4 text-[11.5px] text-muted">{t("sd.guidesHint")}</p>
        </aside>

        <div className="relative flex min-w-0 flex-1">
        <div ref={scrollRef} className="designer-desk flex min-w-0 flex-1 overflow-auto">
          <div data-pan-area="1" className="m-auto p-6">
            <div ref={pageRef} dir="ltr" onPointerDown={onPageDown}
              className={cn("relative bg-white shadow-[0_1px_3px_rgba(0,0,0,.12),0_8px_30px_rgba(0,0,0,.10)]", drawType && "cursor-crosshair")}
              style={{ width: d.page_w * scale, height: d.page_h * scale }}>
              {img ? <img src={`data:image/png;base64,${img}`} alt="" draggable={false} className="pointer-events-none absolute inset-0 size-full select-none" /> : <div className="flex size-full items-center justify-center"><Spinner /></div>}
              <svg className="pointer-events-none absolute inset-0 size-full" viewBox={`0 0 ${d.page_w} ${d.page_h}`} preserveAspectRatio="none">
                {shown.map((r) => regionBubbles(r).map(([cx, cy, rad], i) => (
                  <circle key={`${r.id}-${i}`} cx={cx} cy={cy} r={rad} fill={KIND[r.type].fill} stroke={KIND[r.type].stroke} strokeWidth={0.25} />
                )))}
                {drag?.mode === "draw" && (
                  <rect x={Math.min(drag.x0, drag.x1)} y={Math.min(drag.y0, drag.y1)} width={Math.abs(drag.x1 - drag.x0)} height={Math.abs(drag.y1 - drag.y0)}
                    fill={KIND[drag.type].soft} stroke={KIND[drag.type].stroke} strokeWidth={0.4} strokeDasharray="1.5 1" />
                )}
              </svg>
              {shown.map((r) => (
                <div key={r.id} onPointerDown={(e) => startRegion(e, r.id, "move")}
                  className="absolute cursor-move rounded-md transition-shadow"
                  style={{ left: r.x * scale, top: r.y * scale, width: r.w * scale, height: r.h * scale, pointerEvents: drawType ? "none" : "auto",
                    boxShadow: `0 0 0 ${sel === r.id ? 2.5 : 1.5}px ${KIND[r.type].stroke}${sel === r.id ? "" : "b3"}`, background: sel === r.id ? KIND[r.type].soft : undefined }}>
                  <span className="pointer-events-none absolute -top-5 left-0 whitespace-nowrap rounded px-1.5 text-[10px] text-white" style={{ background: KIND[r.type].stroke }}>
                    {r.type === "answers" ? `${r.first_question}–${r.first_question + r.count - 1} · ${r.options}` : `ID · ${r.digits}`}
                  </span>
                  {sel === r.id && (
                    <div onPointerDown={(e) => startRegion(e, r.id, "resize")} aria-label="Resize"
                      className="absolute -bottom-2 -right-2 size-4 cursor-nwse-resize rounded-full border-2 border-white shadow" style={{ background: KIND[r.type].stroke }} />
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Layout check: hidden until asked for. */}
        <div className="pointer-events-none absolute bottom-4 end-5 flex flex-col items-end gap-2">
          {showIssues && (
            <div role="dialog" aria-label={t("des.issues")} className="pointer-events-auto w-[360px] overflow-hidden rounded-xl border border-border bg-surface shadow-[0_18px_48px_-12px_rgb(15_23_42/0.35)]">
              <div className="border-b border-border px-4 py-2.5 text-[13px] font-semibold">{t("des.issues")}</div>
              <div className="max-h-72 overflow-y-auto">
                {issues.length ? <IssuesList issues={issues} onSelect={(id) => { setSel(id); setShowIssues(false); }} />
                  : <p className="flex items-center gap-2 px-4 py-4 text-[13px] text-success"><CheckCircle2 className="size-4" />{t("sd.statusOk")}</p>}
              </div>
            </div>
          )}
          <button type="button" onClick={() => setShowIssues((v) => !v)} aria-expanded={showIssues}
            className={cn("pointer-events-auto flex items-center gap-2 rounded-full border bg-surface/95 px-3.5 py-2 text-[12.5px] font-medium shadow-[0_6px_20px_-6px_rgb(15_23_42/0.35)] backdrop-blur transition-colors hover:bg-surface",
              errors ? "border-danger/40 text-danger" : issues.length ? "border-warning/40 text-warning" : "border-border text-success")}>
            {errors ? <XCircle className="size-4" /> : <CheckCircle2 className="size-4" />}
            {errors ? t("sd.statusErrors", { n: errors }) : issues.length ? t("sd.statusWarnings", { n: issues.length }) : t("sd.checkOk")}
          </button>
        </div>
        </div>
      </div>

      <Dialog open={!!check} onClose={() => setCheck(undefined)} title={t("des.check")} footer={<Button onClick={() => setCheck(undefined)}>{t("common.close")}</Button>}>
        {check?.running && <div className="flex items-center gap-3 py-6 text-[13.5px] text-muted"><Spinner />{t("des.checkRunning")}</div>}
        {check?.error && <p className="text-[13.5px] text-danger">{check.error}</p>}
        {check?.result && (
          <div className="space-y-2 text-[13px]">
            <div className={cn("flex items-center gap-2 font-semibold", check.result.passed ? "text-success" : "text-danger")}>
              {check.result.passed ? <CheckCircle2 className="size-5" /> : <XCircle className="size-5" />}{check.result.passed ? t("des.checkPassed") : t("des.checkFailed")}
            </div>
            <ul className="divide-y divide-border rounded-xl border border-border">
              {check.result.scenarios.map((s) => (
                <li key={s.scenario} className="flex justify-between gap-3 px-3 py-2">
                  <span>{t(`des.checkScenario.${s.scenario}` as TKey)}</span>
                  <span className="tabular text-[12px] text-muted">{s.error ?? `${s.silent_errors} ${t("des.checkWrong")} · ${s.needs_review} ${t("des.checkReview")}`}</span>
                </li>
              ))}
            </ul>
            <p className="text-[12px] text-muted">{t("imp.checkNote")}</p>
          </div>
        )}
      </Dialog>
    </div>
  );
}

function RegionProps({ r, onChange, onDelete }: { r: Region; onChange: (p: Partial<Region>) => void; onDelete: () => void }) {
  const { t } = useI18n();
  const Num = ({ label, value, min, max, step = 1, on }: { label: string; value: number; min: number; max: number; step?: number; on: (v: number) => void }) => (
    <label className="grid grid-cols-[1fr_110px] items-center gap-2 text-[13px]"><span>{label}</span><NumberInput className="h-9" value={value} min={min} max={max} step={step} onChange={on} /></label>
  );
  return (
    <Section title={t("des.inspector")}>
      {r.type === "answers" ? (
        <>
          <Num label={t("des.questionStart")} value={r.first_question} min={1} max={999} on={(v) => onChange({ first_question: Math.round(v) } as Partial<AnswerRegion>)} />
          <Num label={t("imp.count")} value={r.count} min={1} max={200} on={(v) => onChange({ count: Math.round(v) } as Partial<AnswerRegion>)} />
          <Num label={t("des.options")} value={r.options} min={2} max={5} on={(v) => onChange({ options: Math.round(v) } as Partial<AnswerRegion>)} />
          <div className="space-y-1.5 text-[13px]"><span>{t("imp.orientation")}</span>
            <Segmented className="w-full" value={r.orientation} onChange={(v) => onChange({ orientation: v } as Partial<AnswerRegion>)}
              options={[{ value: "rows", label: t("imp.rows") }, { value: "columns", label: t("imp.columns") }]} /></div>
          <div className="space-y-1.5 text-[13px]"><span>{t("imp.optionOrder")}</span>
            <Segmented className="w-full" value={r.option_order} onChange={(v) => onChange({ option_order: v } as Partial<AnswerRegion>)}
              options={[{ value: "ltr", label: t("imp.ltr") }, { value: "rtl", label: t("imp.rtl") }]} /></div>
          <label className="grid grid-cols-[1fr_110px] items-center gap-2 text-[13px]"><span>{t("des.labelSet")}</span>
            <Select className="h-9" value={r.label_set} onChange={(e) => onChange({ label_set: e.target.value as AnswerRegion["label_set"] } as Partial<AnswerRegion>)}>
              <option value="latin">A B C D</option><option value="arabic">أ ب ج د</option><option value="numeric">1 2 3 4</option>
            </Select></label>
        </>
      ) : (
        <>
          <div className="space-y-1.5 text-[13px]"><span>{t("des.kind")}</span>
            <Segmented className="w-full" value={r.kind} onChange={(v) => onChange({ kind: v } as Partial<IdRegion>)}
              options={[{ value: "student_id", label: t("des.kind.student_id") }, { value: "exam_code", label: t("des.kind.exam_code") }]} /></div>
          <Num label={t("des.digits")} value={r.digits} min={1} max={14} on={(v) => onChange({ digits: Math.round(v) } as Partial<IdRegion>)} />
          <div className="space-y-1.5 text-[13px]"><span>{t("imp.valueOrder")}</span>
            <Segmented className="w-full" value={r.value_order} onChange={(v) => onChange({ value_order: v } as Partial<IdRegion>)}
              options={[{ value: "0-9", label: "0 → 9" }, { value: "1-0", label: "1 → 9, 0" }]} /></div>
        </>
      )}
      <Num label={t("imp.radius")} value={r.radius} min={0} max={8} step={0.1} on={(v) => onChange({ radius: v })} />
      <p className="-mt-1 text-[11.5px] text-muted">{t("imp.radiusHint")}</p>
      <details className="rounded-xl border border-border px-3 py-2 text-[13px]">
        <summary className="cursor-pointer text-muted">{t("sd.advanced")}</summary>
        <div className="mt-2 grid grid-cols-2 gap-2">
          {(["x", "y", "w", "h"] as const).map((k) => (
            <label key={k} className="flex flex-col gap-1"><span className="text-muted">{t(`des.${k}` as TKey)}</span>
              <NumberInput className="h-9" value={r[k]} step={0.25} onChange={(v) => onChange({ [k]: v })} /></label>
          ))}
        </div>
      </details>
      <Button variant="danger" size="sm" className="self-start" onClick={onDelete}><Trash2 />{t("des.delete")}</Button>
    </Section>
  );
}

function SnapBadge({ r }: { r: Region }) {
  const { t } = useI18n();
  if (!r.snap) return <span title={t("imp.snapPending")} className="size-2 rounded-full bg-border" />;
  return activeSnap(r)
    ? <span title={t("imp.snapOk")} className="rounded-full bg-accent-soft px-1.5 text-[10.5px] text-accent-strong">✓</span>
    : <span title={t("imp.snapWeak")} className="rounded-full bg-warning/15 px-1.5 text-[10.5px] text-warning">!</span>;
}
