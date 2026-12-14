import { FileImage, PenTool as PenToolIcon, Copy, FileDown, LayoutTemplate, PenTool, Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { ExportDialog } from "@/designer/ExportDialog";
import { ErrorPanel } from "@/components/shell/EngineError";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input, Select } from "@/components/ui/input";
import { Badge, Card, EmptyState, Field, PageHeader, Segmented, Spinner } from "@/components/ui/misc";
import { Skeleton } from "@/components/ui/motion";
import { useToast, useUndoDelete } from "@/components/ui/toast";
import { api, EngineError, fileToBase64 } from "@/lib/engine";
import { useI18n } from "@/lib/i18n";
import { hashQuery, navigate } from "@/lib/router";
import type { TemplateSummary } from "@/lib/types";
import { useAsync } from "@/lib/useAsync";
import { formatDate } from "@/lib/utils";

const COUNTS = [10, 20, 30, 50, 100, 150, 200];

export function NewTemplateDialog({ open, onClose, initialMode = "new" }: { open: boolean; onClose: () => void; initialMode?: "new" | "existing" }) {
  const [mode, setMode] = useState<"new" | "existing">(initialMode);
  useEffect(() => {
    if (open) setMode(initialMode);
  }, [open, initialMode]);
  if (mode === "existing") return <ImportSheetDialog open={open} onClose={onClose} onBack={() => setMode("new")} />;
  return <NewSheetDialog open={open} onClose={onClose} onExisting={() => setMode("existing")} />;
}

/** Two big choices shown at the top of the "new template" window. */
function KindChoice({ value, onNew, onExisting }: { value: "new" | "existing"; onNew: () => void; onExisting: () => void }) {
  const { t } = useI18n();
  const card = (active: boolean) =>
    `flex flex-1 items-start gap-3 rounded-2xl border-2 p-3 text-start transition-colors ${active ? "border-accent bg-accent-soft/60" : "border-border hover:border-accent/60"}`;
  return (
    <div className="mb-4 flex flex-col gap-2 sm:flex-row">
      <button type="button" className={card(value === "new")} onClick={onNew}>
        <PenToolIcon className="mt-0.5 size-5 shrink-0 text-accent" />
        <span><span className="block text-[14px] font-semibold">{t("imp.choiceNew")}</span><span className="text-[12px] text-muted">{t("imp.choiceNewHint")}</span></span>
      </button>
      <button type="button" className={card(value === "existing")} onClick={onExisting}>
        <FileImage className="mt-0.5 size-5 shrink-0 text-accent" />
        <span><span className="block text-[14px] font-semibold">{t("imp.button")}</span><span className="text-[12px] text-muted">{t("imp.choiceExistingHint")}</span></span>
      </button>
    </div>
  );
}

function NewSheetDialog({ open, onClose, onExisting }: { open: boolean; onClose: () => void; onExisting: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [name, setName] = useState("");
  const [count, setCount] = useState(50);
  const [options, setOptions] = useState(4);
  const [orientation, setOrientation] = useState<"portrait" | "landscape">("portrait");
  const [language, setLanguage] = useState("bilingual");
  const [err, setErr] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function create() {
    setBusy(true);
    setErr(undefined);
    try {
      const tpl = await api.templates.create({ name, question_count: count, options, orientation, language });
      onClose();
      navigate(`/designer/${tpl.id}`);
    } catch (e) {
      if (e instanceof EngineError && e.data && typeof e.data === "object" && "name" in e.data) setErr(e.message);
      else toast("error", e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t("tpl.new")}
      footer={<><Button variant="ghost" onClick={onClose}>{t("common.cancel")}</Button><Button variant="primary" onClick={create} disabled={busy || !name.trim()}>{busy && <Spinner />}{t("common.create")}</Button></>}
    >
      <KindChoice value="new" onNew={() => {}} onExisting={onExisting} />
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); if (name.trim()) void create(); }}>
        <Field label={t("tpl.name")} htmlFor="nt-name" error={err} className="sm:col-span-2">
          <Input id="nt-name" dir="auto" autoFocus value={name} aria-invalid={!!err} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t("tpl.questions")} htmlFor="nt-count">
          <Select id="nt-count" value={count} onChange={(e) => setCount(Number(e.target.value))}>{COUNTS.map((c) => <option key={c} value={c}>{c}</option>)}</Select>
        </Field>
        <Field label={t("tpl.options")} htmlFor="nt-options">
          <Select id="nt-options" value={options} onChange={(e) => setOptions(Number(e.target.value))}>{[2, 3, 4, 5].map((c) => <option key={c} value={c}>{c} ({"ABCDE".slice(0, c).split("").join(" ")})</option>)}</Select>
        </Field>
        <Field label={t("tpl.orientation")}>
          <Segmented value={orientation} onChange={setOrientation} options={[{ value: "portrait", label: t("tpl.portrait") }, { value: "landscape", label: t("tpl.landscape") }]} />
        </Field>
        <Field label={t("tpl.language")} htmlFor="nt-lang">
          <Select id="nt-lang" value={language} onChange={(e) => setLanguage(e.target.value)}>
            <option value="bilingual">{t("tpl.lang.bilingual")}</option>
            <option value="ar">{t("tpl.lang.ar")}</option>
            <option value="en">{t("tpl.lang.en")}</option>
          </Select>
        </Field>
        <button type="submit" className="hidden" />
      </form>
    </Dialog>
  );
}

export function ImportSheetDialog({ open, onClose, onBack }: { open: boolean; onClose: () => void; onBack?: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [name, setName] = useState("");
  const [file, setFile] = useState<File>();
  const [busy, setBusy] = useState(false);
  const go = async () => {
    if (!file) return;
    setBusy(true);
    try {
      const tpl = await api.templates.importSheet(name.trim(), { name: file.name, data_base64: await fileToBase64(file) });
      onClose();
      navigate(`/designer/${tpl.id}`);
    } catch (e) {
      toast("error", e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onClose={onClose} title={t("imp.title")}
      footer={<><Button variant="ghost" onClick={onClose}>{t("common.cancel")}</Button><Button variant="primary" disabled={busy || !name.trim() || !file} onClick={go}>{busy && <Spinner />}{t("imp.create")}</Button></>}>
      <div className="space-y-4">
        {onBack && <KindChoice value="existing" onNew={onBack} onExisting={() => {}} />}
        <p className="text-[13px] text-muted">{t("imp.intro")}</p>
        <Field label={t("tpl.name")} htmlFor="is-name"><Input id="is-name" dir="auto" autoFocus value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label={t("imp.file")} htmlFor="is-file">
          <input id="is-file" type="file" accept=".pdf,.png,.jpg,.jpeg,.tif,.tiff,.bmp" onChange={(e) => setFile(e.target.files?.[0])}
            className="block w-full rounded-xl border border-border bg-surface p-2 text-[13px] file:me-3 file:rounded-lg file:border-0 file:bg-accent-soft file:px-3 file:py-1.5 file:text-accent-strong" />
        </Field>
      </div>
    </Dialog>
  );
}

export function TemplatesPage() {
  const { t, lang } = useI18n();
  const toast = useToast();
  const undo = useUndoDelete();
  const { data: all, error, loading, reload } = useAsync(() => api.templates.list(), []);
  const data = all?.filter((x) => !undo.hidden.has(x.id));
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState<TemplateSummary>();

  useEffect(() => {
    const q = hashQuery();
    if (q.has("new")) {
      setCreating(true);
      history.replaceState(null, "", "#/templates");
    } else if (q.has("import")) {
      setImporting(true);
      history.replaceState(null, "", "#/templates");
    }
  }, []);

  if (error) return <ErrorPanel error={error} onRetry={reload} />;

  async function act(fn: () => Promise<unknown>) {
    try {
      await fn();
      await reload();
    } catch (e) {
      toast("error", e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <>
      <PageHeader title={t("tpl.title")} subtitle={t("tpl.subtitle")} actions={<><Button onClick={() => setImporting(true)}><FileImage />{t("imp.button")}</Button><Button variant="primary" onClick={() => setCreating(true)}><Plus />{t("tpl.new")}</Button></>} />
      {loading && !data ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{[0, 1, 2].map((i) => <div key={i} className="rounded-lg border border-border bg-surface p-4"><Skeleton className="h-5 w-40" /><div className="mt-5 grid grid-cols-3 gap-3"><Skeleton className="h-8" /><Skeleton className="h-8" /><Skeleton className="h-8" /></div><Skeleton className="mt-5 h-3 w-full" /></div>)}</div>
      ) : !data?.length ? (
        <Card><EmptyState icon={<LayoutTemplate />} title={t("tpl.empty")} body={t("tpl.emptyHint")} steps={[t("es.tpl.1"), t("es.tpl.2"), t("es.tpl.3")]} action={<div className="flex flex-wrap justify-center gap-2"><Button variant="primary" onClick={() => setCreating(true)}><Plus />{t("tpl.new")}</Button><Button onClick={() => setImporting(true)}><FileImage />{t("imp.button")}</Button></div>} /></Card>
      ) : (
        <div className="u-stagger grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {data.map((tp) => (
            <Card key={tp.id} className="u-lift flex flex-col">
              <a href={`#/designer/${tp.id}`} className="group flex-1 p-4">
                <div className="flex items-start justify-between gap-2">
                  <h3 className="font-semibold leading-snug group-hover:text-accent-strong">{tp.name}</h3>
                  <div className="flex shrink-0 gap-1">
                    {tp.imported && <Badge tone="neutral">{t("imp.badge")}</Badge>}
                    {tp.printed && <Badge tone="accent">{t("tpl.printed")}</Badge>}
                    {tp.error_count > 0 && <Badge tone="danger">{t("tpl.errors", { n: tp.error_count })}</Badge>}
                  </div>
                </div>
                <div className="mt-3 grid grid-cols-3 gap-2 text-[12px]">
                  <div><div className="text-muted">{t("tpl.questions")}</div><div className="tabular text-[15px] font-semibold">{tp.question_count}</div></div>
                  <div><div className="text-muted">{t("des.options")}</div><div className="tabular text-[15px] font-semibold">{tp.max_options}</div></div>
                  <div><div className="text-muted">{t("tpl.orientation")}</div><div className="text-[13px] font-medium">{tp.orientation === "portrait" ? t("tpl.portrait") : t("tpl.landscape")}</div></div>
                </div>
                <div className="mt-3 flex items-center justify-between text-[11.5px] text-muted">
                  <span>{t("tpl.layout")} <span className="mono">{tp.layout_id}</span></span>
                  <span>{formatDate(tp.updated_at, lang)}</span>
                </div>
              </a>
              <div className="flex items-center gap-1 border-t border-border px-2 py-1.5">
                <Button size="sm" variant="ghost" onClick={() => navigate(`/designer/${tp.id}`)}><PenTool />{t("tpl.edit")}</Button>
                <Button size="sm" variant="ghost" disabled={tp.error_count > 0 || tp.imported} title={tp.error_count ? t("des.fixErrors") : undefined} onClick={() => setExporting(tp)}><FileDown />{t("tpl.export")}</Button>
                <span className="flex-1" />
                <Button size="icon" variant="ghost" title={t("common.duplicate")} aria-label={t("common.duplicate")} onClick={() => act(() => api.templates.duplicate(tp.id))}><Copy /></Button>
                <Button size="icon" variant="ghost" title={t("common.delete")} aria-label={t("common.delete")} onClick={() => undo.remove([tp.id], t("ux.tplDeleted", { name: tp.name }), t("ux.undo"), () => api.templates.remove(tp.id).then(reload))}><Trash2 /></Button>
              </div>
            </Card>
          ))}
        </div>
      )}
      <NewTemplateDialog open={creating} onClose={() => setCreating(false)} />
      <ImportSheetDialog open={importing} onClose={() => setImporting(false)} />
      {exporting && <ExportDialog open templateId={exporting.id} templateName={exporting.name} onClose={() => setExporting(undefined)} onExported={reload} />}
    </>
  );
}
