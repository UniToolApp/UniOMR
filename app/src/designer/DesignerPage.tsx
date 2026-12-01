import { FileImage } from "lucide-react";
import { navigate } from "@/lib/router";
import {
  ArrowDownToLine, ArrowLeftToLine, ArrowRightToLine, ArrowUpToLine, BookOpen, CheckCircle2, Eye, FileDown, Grid3x3, Hash,
  Layers, LayoutGrid, Maximize, Minus, Plus, QrCode, Redo2, ShieldCheck, Stamp, TextCursorInput, Type, Undo2, XCircle,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { ErrorPanel } from "@/components/shell/EngineError";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Card, EmptyState, PageHeader, Spinner } from "@/components/ui/misc";
import { useToast } from "@/components/ui/toast";
import { NewTemplateDialog } from "@/pages/Templates";
import { api, call } from "@/lib/engine";
import { useHistory } from "@/lib/history";
import { useI18n, type TKey } from "@/lib/i18n";
import type { Block, Design, Issue, Layout, SelfTestResult, Template } from "@/lib/types";
import { useAsync } from "@/lib/useAsync";
import { cn, formatDate } from "@/lib/utils";
import { Canvas, PX_PER_MM } from "./Canvas";
import { ExportDialog } from "./ExportDialog";
import { Menu } from "./Menu";
import { BlockList, Inspector, IssuesList, PageSettings } from "./Panels";
import { ElementsPanel, LookPanel } from "./SimplePanels";
import { DesignGuideDialog, FilledPreviewDialog } from "./DesignHelp";
import { ArrangeBar, type AlignMode } from "./ArrangeBar";
import { useZoomPan } from "./useZoomPan";
import { ImportedEditor } from "./ImportedEditor";
import { Segmented } from "@/components/ui/misc";

/** Apply an async engine result (arrange/toggle) on top of the *latest*
 * design, taking only the parts the operation is responsible for, so edits
 * made while it was running are not lost. */
function mergeResult(cur: Design, res: Design, parts: ("blocks" | "page" | "preset" | "fiducials" | "header" | "footer" | "bubble")[]): Design {
  const out: Design = { ...cur };
  for (const p of parts) {
    if (p === "bubble") out.style = { ...cur.style, bubble_size: res.style.bubble_size };
    else (out as unknown as Record<string, unknown>)[p] = res[p];
  }
  return out;
}

export function DesignerPage({ templateId }: { templateId?: number }) {
  if (!templateId) return <TemplatePicker />;
  return <Designer key={templateId} templateId={templateId} />;
}

function TemplatePicker() {
  const { t, lang } = useI18n();
  const { data, error, reload } = useAsync(() => api.templates.list(), []);
  const [creating, setCreating] = useState(false);
  if (error) return <ErrorPanel error={error} onRetry={reload} />;
  return (
    <>
      <PageHeader title={t("des.title")} subtitle={t("des.pick")} actions={<><Button onClick={() => navigate("/templates?import")}><FileImage />{t("imp.button")}</Button><Button variant="primary" onClick={() => setCreating(true)}><Plus />{t("tpl.new")}</Button></>} />
      <Card>
        {!data ? <div className="flex justify-center py-16"><Spinner /></div> : data.length === 0 ? (
          <EmptyState icon={<LayoutGrid />} title={t("tpl.empty")} body={t("tpl.emptyHint")} action={<Button variant="primary" onClick={() => setCreating(true)}><Plus />{t("tpl.new")}</Button>} />
        ) : (
          <ul className="divide-y divide-border">
            {data.map((tp) => (
              <li key={tp.id}>
                <a href={`#/designer/${tp.id}`} className="flex items-center justify-between gap-4 px-5 py-3 hover:bg-surface-2">
                  <span className="font-medium">{tp.name}</span>
                  <span className="text-xs text-muted">{tp.question_count} · {formatDate(tp.updated_at, lang)}</span>
                </a>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <NewTemplateDialog open={creating} onClose={() => setCreating(false)} />
    </>
  );
}

type SaveState = "saved" | "saving" | "dirty" | "failed";

function Designer({ templateId }: { templateId: number }) {
  const { t } = useI18n();
  const toast = useToast();
  const { data: tpl, error, reload } = useAsync(() => api.templates.get(templateId), [templateId]);
  if (error) return <div className="p-8"><ErrorPanel error={error} onRetry={reload} /></div>;
  if (!tpl) return <div className="flex flex-1 items-center justify-center text-muted"><Spinner /> <span className="ms-2">{t("common.loading")}</span></div>;
  if ((tpl.design as { kind?: string }).kind === "imported") return <ImportedEditor tpl={tpl} />;
  return <DesignerLoaded tpl={tpl} toast={toast} />;
}

function DesignerLoaded({ tpl, toast }: { tpl: Template; toast: ReturnType<typeof useToast> }) {
  const { t } = useI18n();
  const hist = useHistory<Design>(tpl.design as Design);
  const design = hist.value;
  const [name, setName] = useState(tpl.name);
  const [selection, setSelection] = useState<string[]>([]);
  const selected = selection[selection.length - 1];
  const setSelected = useCallback((id?: string, additive?: boolean) => {
    if (!id) return setSelection([]);
    setSelection((s) => (additive ? (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]) : [id]));
  }, []);
  const clipboard = useRef<Block[]>([]);
  const [zoom, setZoom] = useState(1);
  const [preview, setPreview] = useState<{ png: string; layout: Layout; issues: Issue[] }>();
  const [rendering, setRendering] = useState(false);
  const [save, setSave] = useState<SaveState>("saved");
  const [exportOpen, setExportOpen] = useState(false);
  const [check, setCheck] = useState<{ running: boolean; result?: SelfTestResult; error?: string }>();
  const scrollRef = useRef<HTMLDivElement>(null);
  const [tab, setTab] = useState<"elements" | "look" | "block" | "advanced">("elements");
  const [showIssues, setShowIssues] = useState(false);
  const [filledOpen, setFilledOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  // Selecting something on the page opens its settings.
  useEffect(() => {
    if (selected) setTab("block");
  }, [selected]);
  const savedDesign = useRef<Design>(tpl.design as Design);

  // ---------------------------------------------------------------- preview
  useEffect(() => {
    let alive = true;
    setRendering(true);
    const dpi = Math.min(200, Math.round(110 * Math.max(1, zoom) * Math.min(window.devicePixelRatio || 1, 1.5)));
    const h = setTimeout(async () => {
      try {
        const r = await api.designer.preview(design, dpi);
        if (alive) setPreview({ png: r.png_base64, layout: r.layout, issues: r.issues });
      } catch (e) {
        if (alive) toast("error", e instanceof Error ? e.message : String(e));
      } finally {
        if (alive) setRendering(false);
      }
    }, 220);
    return () => {
      alive = false;
      clearTimeout(h);
    };
  }, [design, zoom, toast]);

  // ---------------------------------------------------------------- autosave
  useEffect(() => {
    if (design === savedDesign.current) return;
    setSave("dirty");
    const h = setTimeout(async () => {
      setSave("saving");
      try {
        await api.templates.update(tpl.id, { design });
        savedDesign.current = design;
        setSave("saved");
      } catch (e) {
        setSave("failed");
        toast("error", e instanceof Error ? e.message : String(e));
      }
    }, 900);
    return () => clearTimeout(h);
  }, [design, tpl.id, toast]);

  const saveName = async () => {
    if (!name.trim() || name === tpl.name) return setName(name.trim() || tpl.name);
    try {
      await api.templates.update(tpl.id, { name: name.trim() });
      tpl.name = name.trim();
    } catch (e) {
      setName(tpl.name);
      toast("error", e instanceof Error ? e.message : String(e));
    }
  };

  // ---------------------------------------------------------------- editing
  const changeBlock = useCallback(
    (id: string, patch: Partial<Block>) => hist.set((d) => ({ ...d, blocks: d.blocks.map((b) => (b.id === id ? ({ ...b, ...patch } as Block) : b)) })),
    [hist],
  );
  const deleteBlock = useCallback(
    (id: string) => {
      hist.set((d) => ({ ...d, blocks: d.blocks.filter((b) => b.id !== id) }));
      setSelected(undefined);
    },
    [hist, setSelected],
  );
  const moveGroup = useCallback(
    (ids: string[], dx: number, dy: number) =>
      hist.set((d) => ({ ...d, blocks: d.blocks.map((b) => (ids.includes(b.id) && !b.locked ? ({ ...b, x: +(b.x + dx).toFixed(2), y: +(b.y + dy).toFixed(2) } as Block) : b)) })),
    [hist],
  );
  const addBlock = async (type: string, attrs: Record<string, unknown> = {}) => {
    try {
      const d = await api.designer.addBlock(design, type, attrs);
      hist.set(d);
      setSelected(d.blocks[d.blocks.length - 1]?.id);
    } catch (e) {
      toast("error", e instanceof Error ? e.message : String(e));
    }
  };
  const arrange = async (position: string) => {
    try {
      const r = await api.designer.arrange(design, position);
      hist.set((cur) => mergeResult(cur, r.design, ["blocks", "preset", "bubble"]));
      if (r.notes.length) toast("error", `${t("des.notes")}: ${r.notes.join(" ")}`);
    } catch (e) {
      toast("error", e instanceof Error ? e.message : String(e));
    }
  };
  // Toggles run one after another, each on the latest design, so quick
  // successive clicks never overwrite each other.
  const designRef = useRef(design);
  designRef.current = design;
  const queue = useRef<Promise<void>>(Promise.resolve());
  const toggle = (element: string, on: boolean) => {
    queue.current = queue.current.then(async () => {
      try {
        const r = await call<{ design: Design; notes: string[] }>("designer.toggle", { design: designRef.current, element, on });
        const parts: Parameters<typeof mergeResult>[2] =
          element === "footer" ? ["footer"] : ["header", "logo", "university", "college", "exam_header"].includes(element) ? ["header"] : ["blocks", "preset"];
        // Merge eagerly against the latest design so the next queued toggle sees it.
        const merged = mergeResult(designRef.current, r.design, parts);
        designRef.current = merged;
        hist.set(merged);
        if (r.notes.length) toast("error", `${t("des.notes")}: ${r.notes.join(" ")}`);
      } catch (e) {
        toast("error", e instanceof Error ? e.message : String(e));
      }
    });
  };
  // Mouse wheel zooms the sheet (Shift+wheel scrolls, drag the grey area to pan).
  useZoomPan(scrollRef, zoom, setZoom);
  const arrangeDesign = async (d: Design) => {
    try {
      const r = await api.designer.arrange(d, d.preset ?? "top");
      hist.set((cur) => mergeResult(cur, r.design, ["blocks", "page", "preset", "fiducials", "bubble"]));
    } catch (e) {
      toast("error", e instanceof Error ? e.message : String(e));
    }
  };
  const runCheck = async () => {
    setCheck({ running: true });
    try {
      setCheck({ running: false, result: await api.designer.selfTest(design) });
    } catch (e) {
      setCheck({ running: false, error: e instanceof Error ? e.message : String(e) });
    }
  };

  // keyboard: undo/redo, nudge, delete
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) hist.redo();
        else hist.undo();
        return;
      }
      if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault();
        hist.redo();
        return;
      }
      if (mod && e.key.toLowerCase() === "a") {
        e.preventDefault();
        setSelection(design.blocks.map((b) => b.id));
        return;
      }
      if (mod && e.key.toLowerCase() === "v" && clipboard.current.length) {
        e.preventDefault();
        paste(clipboard.current);
        return;
      }
      if (!selection.length) return;
      const sel = design.blocks.filter((x) => selection.includes(x.id));
      if (!sel.length) return;
      if (mod && e.key.toLowerCase() === "c") {
        e.preventDefault();
        clipboard.current = sel.map((b) => ({ ...b }));
        toast("success", t("ed.copied", { n: sel.length }));
        return;
      }
      if (mod && e.key.toLowerCase() === "d") {
        e.preventDefault();
        paste(sel);
        return;
      }
      const step = e.shiftKey ? 5 : 0.5;
      const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
      if (moves[e.key]) {
        e.preventDefault();
        moveGroup(selection, ...moves[e.key]);
      } else if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        hist.set((d) => ({ ...d, blocks: d.blocks.filter((b) => !selection.includes(b.id) || b.locked) }));
        setSelected(undefined);
      } else if (e.key === "Escape") setSelected(undefined);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [design, selection, hist, changeBlock, deleteBlock, moveGroup]);

  /** Paste copies 5 mm down-right with new ids; answer copies continue the numbering. */
  const paste = (src: Block[]) => {
    let next = nextQuestion(design);
    const copies = src.map((b) => {
      const c = { ...b, id: `${b.type}_${Math.random().toString(36).slice(2, 8)}`, x: +(b.x + 5).toFixed(2), y: +(b.y + 5).toFixed(2), locked: undefined } as Block;
      if (c.type === "answers") { c.question_start = next; next += c.question_count; }
      return c;
    });
    hist.set((d) => ({ ...d, blocks: [...d.blocks, ...copies] }));
    setSelection(copies.map((c) => c.id));
  };

  /** Rectangle of an element in mm (real size from the compiled layout). */
  const rectOf = (b: Block) => {
    const r = preview?.layout.blocks.find((x) => x.id === b.id);
    return { x: b.x, y: b.y, w: "w" in b ? b.w : r?.w ?? 10, h: "h" in b ? b.h : r?.h ?? 10 };
  };
  const pageW = design.page.orientation === "landscape" ? 297 : 210;
  const pageH = design.page.orientation === "landscape" ? 210 : 297;
  const align = (mode: AlignMode) => {
    const sel = design.blocks.filter((b) => selection.includes(b.id) && !b.locked);
    if (!sel.length) return;
    const rs = sel.map(rectOf);
    const m = design.page.margin;
    // One element: align on the page (inside the margins); several: on their common box.
    const box = sel.length === 1 ? { x0: m, y0: m, x1: pageW - m, y1: pageH - m }
      : { x0: Math.min(...rs.map((r) => r.x)), y0: Math.min(...rs.map((r) => r.y)), x1: Math.max(...rs.map((r) => r.x + r.w)), y1: Math.max(...rs.map((r) => r.y + r.h)) };
    const pos = new Map<string, { x?: number; y?: number; w?: number; h?: number }>();
    if (mode === "dist-h" || mode === "dist-v") {
      const horiz = mode === "dist-h";
      const order = sel.map((b, i) => ({ b, r: rs[i] })).sort((a, c) => (horiz ? a.r.x - c.r.x : a.r.y - c.r.y));
      const span = horiz ? box.x1 - box.x0 : box.y1 - box.y0;
      const gap = (span - order.reduce((t2, o) => t2 + (horiz ? o.r.w : o.r.h), 0)) / Math.max(1, order.length - 1);
      let cur = horiz ? box.x0 : box.y0;
      for (const o of order) { pos.set(o.b.id, horiz ? { x: cur } : { y: cur }); cur += (horiz ? o.r.w : o.r.h) + gap; }
    } else if (mode === "same-w" || mode === "same-h") {
      const lead = design.blocks.find((b) => b.id === selected);
      if (!lead || !("w" in lead)) return;
      for (const b of sel) if (b.id !== lead.id && "w" in b) pos.set(b.id, mode === "same-w" ? { w: lead.w } : { h: lead.h });
    } else {
      sel.forEach((b, i) => {
        const r = rs[i];
        const p = {
          left: { x: box.x0 }, hcenter: { x: (box.x0 + box.x1) / 2 - r.w / 2 }, right: { x: box.x1 - r.w },
          top: { y: box.y0 }, vcenter: { y: (box.y0 + box.y1) / 2 - r.h / 2 }, bottom: { y: box.y1 - r.h },
        }[mode];
        pos.set(b.id, p);
      });
    }
    hist.set((d) => ({ ...d, blocks: d.blocks.map((b) => {
      const p = pos.get(b.id);
      if (!p) return b;
      const out = { ...b } as Record<string, unknown>;
      for (const [k, v] of Object.entries(p)) out[k] = +(v as number).toFixed(2);
      return out as unknown as Block;
    }) }));
  };
  const toggleLock = () => {
    const sel = design.blocks.filter((b) => selection.includes(b.id));
    const lock = !sel.every((b) => b.locked);
    hist.set((d) => ({ ...d, blocks: d.blocks.map((b) => (selection.includes(b.id) ? ({ ...b, locked: lock || undefined } as Block) : b)) }));
  };

  const fit = () => {
    const el = scrollRef.current;
    if (!el) return;
    const W = design.page.orientation === "landscape" ? 297 : 210;
    const H = design.page.orientation === "landscape" ? 210 : 297;
    const z = Math.min((el.clientWidth - 64) / (W * PX_PER_MM), (el.clientHeight - 64) / (H * PX_PER_MM));
    setZoom(Math.max(0.3, Math.min(3, +z.toFixed(2))));
  };
  useEffect(() => {
    fit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [design.page.orientation]);

  const issues = preview?.issues ?? [];
  const errors = issues.filter((i) => i.level === "error").length;
  const selBlock = design.blocks.find((b) => b.id === selected);

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* ------------------------------------------------ toolbar */}
      <div className="flex flex-wrap items-center gap-1 border-b border-border bg-surface px-3 py-2">
        <input
          aria-label={t("tpl.name")}
          dir="auto"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={saveName}
          onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
          className="me-2 h-8 w-72 rounded-md border border-transparent bg-transparent px-2 text-[15px] font-semibold hover:border-border focus:border-accent focus:outline-none"
        />
        <SaveIndicator state={save} />
        <div className="mx-2 h-5 w-px bg-border" />
        <Button size="icon" variant="ghost" title={`${t("des.undo")} (Ctrl+Z)`} aria-label={t("des.undo")} disabled={!hist.canUndo} onClick={hist.undo}><Undo2 className="rtl:-scale-x-100" /></Button>
        <Button size="icon" variant="ghost" title={`${t("des.redo")} (Ctrl+Y)`} aria-label={t("des.redo")} disabled={!hist.canRedo} onClick={hist.redo}><Redo2 className="rtl:-scale-x-100" /></Button>
        <div className="mx-1 h-5 w-px bg-border" />
        <Button size="icon" variant="ghost" title={t("des.zoomOut")} aria-label={t("des.zoomOut")} onClick={() => setZoom((z) => Math.max(0.3, +(z - 0.15).toFixed(2)))}><Minus /></Button>
        <input type="range" min={30} max={300} step={5} value={Math.round(zoom * 100)} aria-label={t("sd.zoom")} title={t("sd.zoom")}
          onChange={(e) => setZoom(Number(e.target.value) / 100)} className="w-24 accent-[var(--accent)]" />
        <span className="tabular w-11 text-center text-[12.5px] text-muted">{Math.round(zoom * 100)}%</span>
        <Button size="icon" variant="ghost" title={t("des.zoomIn")} aria-label={t("des.zoomIn")} onClick={() => setZoom((z) => Math.min(3, +(z + 0.15).toFixed(2)))}><Plus /></Button>
        <Button size="icon" variant="ghost" title={t("des.zoomFit")} aria-label={t("des.zoomFit")} onClick={fit}><Maximize /></Button>
        <div className="mx-1 h-5 w-px bg-border" />
        <Menu
          label={t("des.arrange")}
          icon={<LayoutGrid />}
          items={[
            { key: "top", label: t("des.arrange.top"), icon: <ArrowUpToLine />, onSelect: () => arrange("top") },
            { key: "bottom", label: t("des.arrange.bottom"), icon: <ArrowDownToLine />, onSelect: () => arrange("bottom") },
            { key: "left", label: t("des.arrange.left"), icon: <ArrowLeftToLine />, onSelect: () => arrange("left") },
            { key: "right", label: t("des.arrange.right"), icon: <ArrowRightToLine />, onSelect: () => arrange("right") },
          ]}
        />
        <Menu
          label={t("des.add")}
          icon={<Plus />}
          items={[
            { key: "info", label: t("des.block.info_field"), icon: <TextCursorInput />, onSelect: () => addBlock("info_field", { key: "custom" }) },
            { key: "answers", label: t("des.block.answers"), icon: <Grid3x3 />, onSelect: () => addBlock("answers", { question_start: nextQuestion(design), question_count: 10, columns: 1 }) },
            { key: "sid", label: t("des.kind.student_id"), icon: <Hash />, onSelect: () => addBlock("id_grid", { kind: "student_id" }) },
            { key: "code", label: t("des.kind.exam_code"), icon: <Hash />, onSelect: () => addBlock("id_grid", { kind: "exam_code" }) },
            { key: "qr", label: t("des.block.qr"), icon: <QrCode />, onSelect: () => addBlock("qr") },
            { key: "text", label: t("des.block.text"), icon: <Type />, onSelect: () => addBlock("text", { text: "" }) },
            { key: "version", label: t("des.block.version_grid"), icon: <Layers />, onSelect: () => addBlock("version_grid") },
            { key: "stamp", label: t("des.block.stamp"), icon: <Stamp />, onSelect: () => addBlock("stamp", { kind: "committee" }) },
          ]}
        />
        <div className="mx-1 h-5 w-px bg-border" />
        <Segmented value={design.language} onChange={(v) => hist.set({ ...design, language: v })}
          options={[{ value: "ar", label: "عربي" }, { value: "en", label: "EN" }, { value: "bilingual", label: t("sd.bilingual") }]} />
        <span className="flex-1" />
        <Button size="sm" variant="ghost" onClick={() => setGuideOpen(true)}><BookOpen />{t("guide.button")}</Button>
        <Button size="sm" variant="ghost" onClick={() => setFilledOpen(true)}><Eye />{t("fp.button")}</Button>
        <Button size="sm" variant="ghost" onClick={runCheck} disabled={errors > 0}><ShieldCheck />{t("des.check")}</Button>
        <Button size="sm" variant="primary" onClick={() => setExportOpen(true)} disabled={errors > 0 || save === "saving" || save === "dirty"} title={errors ? t("des.fixErrors") : undefined}><FileDown />{t("des.export")}</Button>
      </div>

      {/* ------------------------------------------------ body: settings | page preview */}
      <div className="flex min-h-0 flex-1">
        <aside className="flex w-[360px] shrink-0 flex-col border-e border-border bg-surface">
          <div className="border-b border-border p-3">
            <Segmented className="w-full" value={tab} onChange={setTab}
              options={[
                { value: "elements", label: t("sd.tab.elements") },
                { value: "look", label: t("sd.tab.look") },
                { value: "block", label: t("sd.tab.block") },
                { value: "advanced", label: t("sd.tab.advanced") },
              ]} />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {tab === "elements" && <ElementsPanel design={design} onToggle={toggle} onChange={hist.set} onChangeArrange={arrangeDesign} />}
            {tab === "look" && <LookPanel design={design} onChange={hist.set} onArrange={arrange} onChangeArrange={arrangeDesign} />}
            {tab === "block" && selection.length > 0 && (
              <ArrangeBar count={selection.length} locked={design.blocks.filter((b) => selection.includes(b.id)).every((b) => b.locked)}
                canSize={design.blocks.filter((b) => selection.includes(b.id) && "w" in b).length > 1}
                onAlign={align} onLock={toggleLock} onCopy={() => paste(design.blocks.filter((b) => selection.includes(b.id)))}
                onDelete={() => { hist.set((d) => ({ ...d, blocks: d.blocks.filter((b) => !selection.includes(b.id) || b.locked) })); setSelected(undefined); }} />
            )}
            {tab === "block" && (
              selection.length > 1 ? (
                <p className="px-4 py-3 text-[12.5px] text-muted">{t("ed.multiHint")}</p>
              ) : selBlock ? (
                <Inspector key={selBlock.id} block={selBlock} page={{ W: design.page.orientation === "landscape" ? 297 : 210, margin: design.page.margin, width: preview?.layout.blocks.find((r) => r.id === selBlock.id)?.w }}
                  onChange={(p) => changeBlock(selBlock.id, p)} onDelete={() => deleteBlock(selBlock.id)} />
              ) : (
                <div className="space-y-3 p-5 text-[13px] text-muted">
                  <p>{t("sd.selectHint")}</p>
                  <BlockList design={design} selected={selected} issues={issues} onSelect={setSelected} />
                </div>
              )
            )}
            {tab === "advanced" && (
              <>
                <PageSettings design={design} onChange={hist.set} />
                <BlockList design={design} selected={selected} issues={issues} onSelect={setSelected} />
                <p className="px-4 py-3 text-[11.5px] text-muted">{t("sd.guidesHint")}</p>
              </>
            )}
          </div>
        </aside>
        <div className="relative flex min-w-0 flex-1">
        <div ref={scrollRef} className="designer-desk flex min-w-0 flex-1 overflow-auto" onPointerDown={(e) => e.target === e.currentTarget && setSelected(undefined)}>
          <Canvas design={design} layout={preview?.layout} png={preview?.png} issues={issues} zoom={zoom} selection={selection} rendering={rendering} onSelect={setSelected} onChangeBlock={changeBlock} onMoveGroup={moveGroup} sameSizeLabel={{ w: t("sd.sameW"), h: t("sd.sameH") }} />
        </div>
        {/* Layout check: hidden until asked for. */}
        <div className="pointer-events-none absolute bottom-4 end-5 flex flex-col items-end gap-2">
          {showIssues && (
            <div role="dialog" aria-label={t("des.issues")} className="pointer-events-auto w-[360px] overflow-hidden rounded-xl border border-border bg-surface shadow-[0_18px_48px_-12px_rgb(15_23_42/0.35)]">
              <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
                <span className="text-[13px] font-semibold">{t("des.issues")}</span>
                {preview && <span className="mono text-[11px] text-muted">{preview.layout.layout_id}</span>}
              </div>
              <div className="max-h-72 overflow-y-auto">
                {issues.length ? <IssuesList issues={issues} onSelect={(id) => { setSelected(id ?? undefined); setShowIssues(false); }} />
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

      <FilledPreviewDialog design={design} open={filledOpen} onClose={() => setFilledOpen(false)} />
      <DesignGuideDialog open={guideOpen} onClose={() => setGuideOpen(false)} />
      <ExportDialog open={exportOpen} templateId={tpl.id} templateName={name} onClose={() => setExportOpen(false)}
        versions={(() => { const v = design.blocks.find((b) => b.type === "version_grid"); return v && v.type === "version_grid" ? "ABCD".slice(0, v.versions).split("") : []; })()} />
      <Dialog open={!!check} onClose={() => setCheck(undefined)} title={t("des.check")} footer={<Button onClick={() => setCheck(undefined)}>{t("common.close")}</Button>}>
        {check?.running && <div className="flex items-center gap-3 py-6 text-[13.5px] text-muted"><Spinner />{t("des.checkRunning")}</div>}
        {check?.error && <p className="text-[13.5px] text-danger">{check.error}</p>}
        {check?.result && <SelfTestView result={check.result} />}
      </Dialog>
    </div>
  );
}

function nextQuestion(d: Design) {
  let max = 0;
  for (const b of d.blocks) if (b.type === "answers") max = Math.max(max, b.question_start + b.question_count - 1);
  return max + 1;
}

function SaveIndicator({ state }: { state: SaveState }) {
  const { t } = useI18n();
  const map: Record<SaveState, [string, string]> = {
    saved: [t("des.saved"), "text-muted"],
    saving: [t("des.saving"), "text-muted"],
    dirty: [t("common.unsaved"), "text-warning"],
    failed: [t("des.saveFailed"), "text-danger"],
  };
  const [label, cls] = map[state];
  return <span className={cn("text-[12px]", cls)} role="status">{label}</span>;
}

function SelfTestView({ result }: { result: SelfTestResult }) {
  const { t } = useI18n();
  return (
    <div className="space-y-3 text-[13px]">
      <div className={cn("flex items-center gap-2 font-semibold", result.passed ? "text-success" : "text-danger")}>
        {result.passed ? <CheckCircle2 className="size-5" /> : <XCircle className="size-5" />}
        {result.passed ? t("des.checkPassed") : t("des.checkFailed")}
      </div>
      <ul className="divide-y divide-border rounded-lg border border-border">
        {result.scenarios.map((s) => (
          <li key={s.scenario} className="flex items-center justify-between gap-3 px-3 py-2">
            <span className="flex items-center gap-2">
              {s.ok ? <CheckCircle2 className="size-4 text-success" /> : <XCircle className="size-4 text-danger" />}
              {t(`des.checkScenario.${s.scenario}` as TKey)}
            </span>
            <span className="tabular text-[12px] text-muted">
              {s.error ?? `${s.silent_errors} ${t("des.checkWrong")} · ${s.needs_review} ${t("des.checkReview")}${s.student_id_ok === false ? " · ID ✗" : ""}${s.qr_ok === false ? " · QR ✗" : ""}`}
            </span>
          </li>
        ))}
      </ul>
      <p className="text-[12px] text-muted">{t("des.checkNote")}</p>
    </div>
  );
}
