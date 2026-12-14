import { FileSpreadsheet, Pencil, Plus, Trash2, Upload, Users } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { ErrorPanel } from "@/components/shell/EngineError";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input, Select } from "@/components/ui/input";
import { Badge, Card, EmptyState, Field, PageHeader, Spinner, Switch } from "@/components/ui/misc";
import { TableSkeleton } from "@/components/ui/motion";
import { useToast } from "@/components/ui/toast";
import { useConfirm } from "@/components/ui/confirm";
import { Checkbox } from "@/components/ui/check";
import { api, EngineError, fileToBase64 } from "@/lib/engine";
import { hashQuery } from "@/lib/router";
import { useI18n } from "@/lib/i18n";
import type { ImportSummary, Student } from "@/lib/types";
import { useAsync } from "@/lib/useAsync";

const FIELDS = ["student_number", "full_name", "department", "stage", "section"] as const;
const LABEL = { student_number: "st.number", full_name: "st.name", department: "st.department", stage: "st.stage", section: "st.section" } as const;

export function StudentsPage() {
  const { t } = useI18n();
  const confirm = useConfirm();
  const toast = useToast();
  const [search, setSearch] = useState(() => hashQuery().get("q") ?? "");
  useEffect(() => {  // a search opened from Ctrl+K
    const on = () => { const v = hashQuery().get("q"); if (v != null) setSearch(v); };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  const [dept, setDept] = useState("");
  const [q, setQ] = useState({ search: "", dept: "" });
  useEffect(() => {
    const h = setTimeout(() => setQ({ search, dept }), 250);
    return () => clearTimeout(h);
  }, [search, dept]);
  const list = useAsync(() => api.students.list({ search: q.search, department: q.dept }), [q.search, q.dept]);
  const facets = useAsync(() => api.students.facets(), []);
  const [editing, setEditing] = useState<Partial<Student> | null>(null);
  const [importing, setImporting] = useState(false);
  const [selected, setSelected] = useState<Set<number>>(new Set());

  if (list.error) return <ErrorPanel error={list.error} onRetry={list.reload} />;
  const rows = list.data ?? [];
  const reload = () => {
    void list.reload();
    void facets.reload();
    setSelected(new Set());
  };

  return (
    <>
      <PageHeader
        title={t("st.title")}
        subtitle={t("st.subtitle")}
        actions={
          <>
            <Button data-shortcut="students.import" onClick={() => setImporting(true)}><Upload />{t("st.import")}</Button>
            <Button data-shortcut="students.add" variant="primary" onClick={() => setEditing({})}><Plus />{t("st.add")}</Button>
          </>
        }
      />
      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b border-border p-3">
          <Input data-shortcut="students.search" className="max-w-xs" placeholder={t("st.search")} value={search} onChange={(e) => setSearch(e.target.value)} dir="auto" />
          <Select className="w-48" value={dept} onChange={(e) => setDept(e.target.value)}>
            <option value="">{t("st.allDepartments")}</option>
            {facets.data?.departments.map((d) => <option key={d} value={d}>{d}</option>)}
          </Select>
          <span className="flex-1" />
          <span className="text-[12.5px] text-muted">{t("st.count", { n: facets.data?.total ?? 0 })}</span>
          {selected.size > 0 && (
            <Button size="sm" variant="danger" onClick={async () => {
              if (!(await confirm({ message: t("st.deleteConfirm", { n: selected.size }), danger: true, ok: t("common.delete") }))) return;
              try { await api.students.remove([...selected]); reload(); } catch (e) { toast("error", (e as Error).message); }
            }}><Trash2 />{t("common.delete")} ({selected.size})</Button>
          )}
        </div>
        {list.loading && !list.data ? <TableSkeleton rows={8} cols={5} /> : rows.length === 0 ? (
          <EmptyState icon={<Users />} title={t("st.empty")} body={t("st.emptyHint")} tip={t("es.st.tip")} action={<Button variant="primary" onClick={() => setImporting(true)}><Upload />{t("st.import")}</Button>} />
        ) : (
          <div className="max-h-[calc(100vh-260px)] overflow-auto">
            <table className="w-full text-[13px]">
              <thead className="sticky top-0 bg-surface-2 text-start text-[12px] text-muted">
                <tr>
                  <th className="w-10 px-3 py-2"><Checkbox aria-label="all" checked={rows.length > 0 && selected.size === rows.length} indeterminate={selected.size > 0 && selected.size < rows.length} onChange={(v) => setSelected(v ? new Set(rows.map((r) => r.id)) : new Set())} /></th>
                  {FIELDS.map((f) => <th key={f} className="px-3 py-2 text-start font-medium">{t(LABEL[f])}</th>)}
                  <th className="w-12" />
                </tr>
              </thead>
              <tbody className="u-stagger divide-y divide-border">
                {rows.map((s) => (
                  <tr key={s.id} className="hover:bg-surface-2/60">
                    <td className="px-3 py-2"><Checkbox aria-label={s.full_name} checked={selected.has(s.id)} onChange={(v) => { const n = new Set(selected); if (v) n.add(s.id); else n.delete(s.id); setSelected(n); }} /></td>
                    <td className="tabular px-3 py-2">{s.student_number}</td>
                    <td className="px-3 py-2 font-medium" dir="auto">{s.full_name}</td>
                    <td className="px-3 py-2" dir="auto">{s.department}</td>
                    <td className="px-3 py-2" dir="auto">{s.stage}</td>
                    <td className="px-3 py-2" dir="auto">{s.section}</td>
                    <td className="px-2"><Button size="icon" variant="ghost" aria-label={t("st.edit")} onClick={() => setEditing(s)}><Pencil /></Button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {editing && <StudentDialog student={editing} onClose={() => setEditing(null)} onSaved={reload} />}
      {importing && <ImportDialog onClose={() => setImporting(false)} onDone={reload} />}
    </>
  );
}

function StudentDialog({ student, onClose, onSaved }: { student: Partial<Student>; onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n();
  const [form, setForm] = useState<Partial<Student>>(student);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await api.students.save(form);
      onSaved();
      onClose();
    } catch (e) {
      if (e instanceof EngineError && e.data) setErrors(e.data as Record<string, string>);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onClose={onClose} title={student.id ? t("st.edit") : t("st.add")}
      footer={<><Button variant="ghost" onClick={onClose}>{t("common.cancel")}</Button><Button variant="primary" disabled={busy} onClick={save}>{t("common.save")}</Button></>}>
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        {FIELDS.map((f) => (
          <Field key={f} label={t(LABEL[f])} htmlFor={`sd-${f}`} error={errors[f]} className={f === "full_name" ? "sm:col-span-2" : ""}>
            <Input id={`sd-${f}`} dir="auto" inputMode={f === "student_number" ? "numeric" : undefined} value={String(form[f] ?? "")} aria-invalid={!!errors[f]}
              onChange={(e) => setForm({ ...form, [f]: e.target.value })} />
          </Field>
        ))}
        <button type="submit" className="hidden" />
      </form>
    </Dialog>
  );
}

export function ImportDialog({ onClose, onDone, examId }: { onClose: () => void; onDone: () => void; examId?: number }) {
  const { t } = useI18n();
  const toast = useToast();
  const ref = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<{ name: string; data: string }>();
  const [update, setUpdate] = useState(true);
  const [preview, setPreview] = useState<ImportSummary>();
  const [busy, setBusy] = useState(false);

  const run = async (mode: "preview" | "commit", f = file) => {
    if (!f) return;
    setBusy(true);
    try {
      const r = await api.students.import({ filename: f.name, data_base64: f.data, mode, update_existing: update, enrol_exam_id: examId });
      if (mode === "commit") {
        toast("success", `${t("st.imported")}: ${r.new + r.updated}`);
        onDone();
        onClose();
      } else setPreview(r);
    } catch (e) {
      toast("error", (e as Error).message);
      setPreview(undefined);
    } finally {
      setBusy(false);
    }
  };
  const count = preview ? preview.new + preview.updated : 0;
  const sampleCols = useMemo(() => (preview ? Object.keys(preview.columns) : []), [preview]);

  return (
    <Dialog open onClose={onClose} title={t("st.importTitle")} className="w-[min(94vw,720px)]"
      footer={<><Button variant="ghost" onClick={onClose}>{t("common.cancel")}</Button><Button variant="primary" disabled={!preview || !count || busy} onClick={() => run("commit")}>{busy && <Spinner />}{t("st.importNow", { n: count })}</Button></>}>
      <div className="space-y-4 text-[13px]">
        <p className="text-muted">{t("st.importHint")}</p>
        <div className="flex flex-wrap items-center gap-3">
          <input ref={ref} type="file" accept=".xlsx,.csv,.txt" className="hidden" onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (!f) return;
            const v = { name: f.name, data: await fileToBase64(f) };
            setFile(v);
            await run("preview", v);
          }} />
          <Button onClick={() => ref.current?.click()}><FileSpreadsheet />{t("st.chooseFile")}</Button>
          {file && <span className="truncate" dir="ltr">{file.name}</span>}
        </div>
        <Switch label={t("st.updateExisting")} checked={update} onChange={(v) => { setUpdate(v); }} />
        {busy && !preview && <Spinner />}
        {preview && (
          <>
            <div className="flex flex-wrap gap-2">
              <Badge tone="success">{t("st.newRows")}: {preview.new}</Badge>
              <Badge tone="accent">{t("st.updatedRows")}: {preview.updated}</Badge>
              <Badge>{t("st.skippedRows")}: {preview.skipped}</Badge>
              <Badge tone={preview.invalid ? "danger" : "neutral"}>{t("st.invalidRows")}: {preview.invalid}</Badge>
            </div>
            <div className="text-[12px] text-muted">{t("st.columnsFound")}: {Object.values(preview.columns).join(" · ")}</div>
            <div className="max-h-48 overflow-auto rounded-md border border-border">
              <table className="w-full text-[12px]">
                <tbody className="divide-y divide-border">
                  {preview.sample.map((r, i) => (
                    <tr key={i}>{sampleCols.map((c) => <td key={c} className="px-2 py-1" dir="auto">{r[c]}</td>)}<td className="px-2 text-muted">{r._status}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
            {preview.problems.length > 0 && (
              <ul className="max-h-32 space-y-1 overflow-auto rounded-md bg-danger-soft p-2 text-[12px] text-danger">
                {preview.problems.map((p) => <li key={p.row}>{t("st.row")} {p.row}: {Object.values(p.errors).join("; ")}</li>)}
              </ul>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}
