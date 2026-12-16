import { CheckCircle2, Archive, ArchiveRestore, BarChart3, Calculator, ClipboardList, Folder, FolderOpen, FolderPlus, Folders, Inbox, Pencil, Copy, FileDown, Plus, ScanLine, Trash2, UserPlus, Wrench, X } from "lucide-react";
import { groupLabel, groupTitle } from "@/lib/groups";
import { useEffect, useMemo, useRef, useState } from "react";
import { ErrorPanel } from "@/components/shell/EngineError";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input, NumberInput, Select, Textarea } from "@/components/ui/input";
import { Badge, Card, CardHeader, EmptyState, Field, PageHeader, Segmented, Spinner, Switch } from "@/components/ui/misc";
import { PageSkeleton, TableSkeleton } from "@/components/ui/motion";
import { useToast } from "@/components/ui/toast";
import { useConfirm } from "@/components/ui/confirm";
import { useContextMenu } from "@/components/ui/contextmenu";
import { api, EngineError, saveGenerated } from "@/lib/engine";
import { useI18n, type TKey } from "@/lib/i18n";
import { navigate, navigateMorph, requestLeave } from "@/lib/router";
import { useUnsavedGuard } from "@/lib/guard";
import { useOnUndone, useUndo } from "@/lib/undo";
import type { Exam, ExamFolder, GradeBand, KeyPolicy, KeyQuestion } from "@/lib/types";
import { useAsync } from "@/lib/useAsync";
import { cn, formatDate } from "@/lib/utils";
import { ImportDialog } from "./Students";
import { PrintVersionPicker } from "@/components/PrintVersion";
import { DateInput } from "@/components/ui/date";

const LETTERS = "ABCDE";

export function ExamsPage({ examId }: { examId?: number }) {
  if (examId) return <ExamDetail key={examId} id={examId} />;
  return <ExamList />;
}

export const TERMS = ["first", "second", "summer", "resit"] as const;
/** Academic year that contains today, e.g. "2026-2027" from September. */
export function currentAcademicYear(d = new Date()) {
  const y = d.getFullYear();
  return d.getMonth() >= 8 ? `${y}-${y + 1}` : `${y - 1}-${y}`;
}
export function yearChoices(extra: string[] = []) {
  const now = Number(currentAcademicYear().slice(0, 4));
  return [...new Set([...extra.filter(Boolean), ...[now + 1, now, now - 1, now - 2].map((y) => `${y}-${y + 1}`)])].sort().reverse();
}

function ExamList() {
  const { t, lang } = useI18n();
  const { data: all, error, loading, reload } = useAsync(() => api.exams.list(), []);
  const menu = useContextMenu();
  const toast = useToast();
  const confirm = useConfirm();
  const examMenu = (ev: React.MouseEvent, e: Exam) => menu(ev, [
    { heading: e.name },
    { label: t("cm.open"), icon: FolderOpen, onClick: () => navigate(`/exams/${e.id}`) },
    { label: t("ex.scanNow"), icon: ScanLine, onClick: () => navigate(`/scan/${e.id}`) },
    { label: t("cm.grade"), icon: Calculator, onClick: async () => {
      try {
        const r = await api.exams.grade(e.id);
        toast("success", t("cm.graded", { n: r.graded }));
        reload();
      } catch (x) { toast("error", (x as Error).message); }
    } },
    { label: t("ex.results"), icon: BarChart3, onClick: () => navigate(`/results/${e.id}`) },
    { label: t("nav.reports"), icon: FileDown, onClick: () => navigate(`/reports/${e.id}`) },
    { separator: true },
    { label: t("ex.duplicate"), icon: Copy, onClick: async () => { const d = await api.exams.duplicate(e.id); navigate(`/exams/${d.id}`); } },
    { label: t(e.status === "closed" ? "arc.restore" : "arc.archive"), icon: e.status === "closed" ? ArchiveRestore : Archive, onClick: async () => {
      try { await api.exams.update(e.id, { status: e.status === "closed" ? "active" : "closed" }); toast("success", t(e.status === "closed" ? "arc.restored" : "arc.done")); reload(); }
      catch (x) { toast("error", (x as Error).message); }
    } },
    { label: t("common.delete"), icon: Trash2, danger: true, onClick: async () => {
      if (!(await confirm({ message: t("ex.deleteConfirm", { name: e.name }), danger: true, ok: t("common.delete") }))) return;
      try { await api.exams.remove(e.id); reload(); } catch (x) { toast("error", (x as Error).message); }
    } },
  ]);
  const folders = useAsync(() => api.folders.list(), []);
  const [folder, setFolder] = useState<number | "all" | "none">("all");
  const [creating, setCreating] = useState(false);
  const [year, setYear] = useState("");
  const [term, setTerm] = useState("");
  const [archived, setArchived] = useState(false);
  if (error) return <ErrorPanel error={error} onRetry={reload} />;
  const years = [...new Set((all ?? []).map((e) => e.academic_year).filter(Boolean))].sort().reverse();
  const data = all?.filter((e) => (archived || e.status !== "closed") && (!year || e.academic_year === year) && (!term || e.term === term)
    && (folder === "all" || (folder === "none" ? !e.folder_id : e.folder_id === folder)));
  const groups: { key: string; label: string; items: typeof data }[] = [];
  for (const e of data ?? []) {
    const key = `${e.academic_year}|${e.term}`;
    let g = groups.find((x) => x.key === key);
    if (!g) {
      g = { key, label: [e.academic_year || t("arc.noYear"), e.term ? t(`arc.term.${e.term}` as TKey) : ""].filter(Boolean).join(" · "), items: [] };
      groups.push(g);
    }
    g.items!.push(e);
  }
  return (
    <>
      <PageHeader title={t("ex.title")} subtitle={t("ex.subtitle")} actions={<Button data-shortcut="exams.new" variant="primary" onClick={() => setCreating(true)}><Plus />{t("ex.new")}</Button>} />
      <div className="flex gap-5">
      <FolderPanel folders={folders.data ?? []} exams={all ?? []} value={folder} onChange={setFolder} onChanged={() => { void folders.reload(); void reload(); }} />
      <div className="min-w-0 flex-1">
      {!!all?.length && (
        <div className="mb-4 flex flex-wrap items-center gap-3 text-[13px]">
          <Select className="w-44" aria-label={t("arc.year")} value={year} onChange={(e) => setYear(e.target.value)}>
            <option value="">{t("arc.allYears")}</option>
            {years.map((y) => <option key={y} value={y}>{y}</option>)}
          </Select>
          <Select className="w-44" aria-label={t("arc.term")} value={term} onChange={(e) => setTerm(e.target.value)}>
            <option value="">{t("arc.allTerms")}</option>
            {TERMS.map((k) => <option key={k} value={k}>{t(`arc.term.${k}` as TKey)}</option>)}
          </Select>
          <Switch label={t("arc.showArchived")} checked={archived} onChange={setArchived} />
        </div>
      )}
      {loading && !all ? <TableSkeleton rows={6} cols={6} /> : !all?.length ? (
        <Card><EmptyState icon={<ClipboardList />} title={t("ex.empty")} body={t("ex.emptyHint")} steps={[t("es.ex.1"), t("es.ex.2"), t("es.ex.3")]} tip={t("es.ex.tip")} action={<Button variant="primary" onClick={() => setCreating(true)}><Plus />{t("ex.new")}</Button>} /></Card>
      ) : (
        <Card className="overflow-hidden">
          <table className="w-full text-[13px]">
            <thead className="bg-surface-2 text-[12px] text-muted">
              <tr>{["ex.name", "ex.date", "ex.questions", "ex.keyed", "ex.enrolled", "ex.papers", "ex.toReview", "ex.avg"].map((k) => <th key={k} className="px-3 py-2 text-start font-medium">{t(k as TKey)}</th>)}</tr>
            </thead>
            {!data?.length && <tbody><tr><td colSpan={8} className="px-3 py-8 text-center text-muted">{t("arc.none")}</td></tr></tbody>}
            {groups.map((g) => (
            <tbody key={g.key} className="u-stagger divide-y divide-border">
              <tr className="bg-surface-2/50"><td colSpan={8} className="px-3 py-1.5 text-[12px] font-semibold text-muted">{g.label} <span className="tabular font-normal">({g.items!.length})</span></td></tr>
              {g.items!.map((e) => (
                <tr key={e.id} className={cn("cursor-pointer hover:bg-surface-2/60", e.status === "closed" && "opacity-60")} onClick={(ev) => navigateMorph(`/exams/${e.id}`, ev.currentTarget)} onContextMenu={(ev) => examMenu(ev, e)}>
                  <td className="px-3 py-2.5 font-medium" dir="auto"><span data-vt="exam-title" className="inline-block">{e.name}</span>{e.status === "closed" && <Badge className="ms-2">{t("arc.archived")}</Badge>}<div className="text-[11.5px] font-normal text-muted"><span data-vt="exam-sub" className="inline-block">{e.template_name}</span></div></td>
                  <td className="px-3 py-2.5 text-muted">{e.exam_date || formatDate(e.created_at, lang)}</td>
                  <td className="tabular px-3 py-2.5">{e.question_count}</td>
                  <td className="px-3 py-2.5">{e.keyed_questions === e.question_count ? <Badge tone="success">✓</Badge> : <Badge tone="warning">{e.keyed_questions}/{e.question_count}</Badge>}</td>
                  <td className="tabular px-3 py-2.5">{e.enrolled}</td>
                  <td className="tabular px-3 py-2.5">{e.papers}</td>
                  <td className="px-3 py-2.5">{e.review ? <Badge tone="warning">{e.review}</Badge> : "—"}</td>
                  <td className="tabular px-3 py-2.5">{e.average_percentage == null ? "—" : `${e.average_percentage}%`}</td>
                </tr>
              ))}
            </tbody>
            ))}
          </table>
        </Card>
      )}
      </div>
      </div>
      {creating && <NewExamDialog onClose={() => setCreating(false)} folderId={typeof folder === "number" ? folder : null} folders={folders.data ?? []} />}
    </>
  );
}

function FolderPanel({ folders, exams, value, onChange, onChanged }: {
  folders: ExamFolder[]; exams: Exam[]; value: number | "all" | "none"; onChange: (v: number | "all" | "none") => void; onChanged: () => void;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const confirm = useConfirm();
  const [editing, setEditing] = useState<{ id?: number; name: string } | null>(null);
  const save = async () => {
    if (!editing?.name.trim()) return setEditing(null);
    try {
      const f = await api.folders.save(editing.name.trim(), editing.id);
      setEditing(null);
      onChanged();
      onChange(f.id);
    } catch (e) { toast("error", (e as Error).message); }
  };
  const item = (key: number | "all" | "none", label: string, count: number, icon = <Folder className="size-4" />) => (
    <button type="button" onClick={() => onChange(key)}
      className={cn("flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-start text-[13px] transition-colors",
        value === key ? "bg-accent-soft font-semibold text-accent-strong" : "text-fg/85 hover:bg-surface-2")}>
      {icon}<span className="min-w-0 flex-1 truncate" dir="auto">{label}</span><span className="tabular text-[11.5px] text-muted">{count}</span>
    </button>
  );
  return (
    <aside className="w-56 shrink-0">
      <div className="mb-2 flex items-center justify-between px-1">
        <span className="text-[12px] font-semibold text-muted">{t("fd.title")}</span>
        <button type="button" title={t("fd.new")} onClick={() => setEditing({ name: "" })} className="rounded-md p-1 text-muted hover:bg-surface-2 hover:text-fg"><FolderPlus className="size-4" /></button>
      </div>
      <div className="space-y-0.5">
        {item("all", t("fd.all"), exams.length, <Folders className="size-4" />)}
        {folders.map((f) => (
          <div key={f.id} className="group relative">
            {editing?.id === f.id ? (
              <Input autoFocus dir="auto" className="h-8" value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                onBlur={save} onKeyDown={(e) => { if (e.key === "Enter") void save(); if (e.key === "Escape") setEditing(null); }} />
            ) : (
              <>
                {item(f.id, f.name, f.exams, value === f.id ? <FolderOpen className="size-4" /> : <Folder className="size-4" />)}
                <div className="absolute end-1 top-1/2 hidden -translate-y-1/2 gap-0.5 bg-inherit group-hover:flex">
                  <button type="button" title={t("fd.rename")} onClick={() => setEditing({ id: f.id, name: f.name })} className="rounded p-1 text-muted hover:bg-surface hover:text-fg"><Pencil className="size-3.5" /></button>
                  <button type="button" title={t("fd.delete")} onClick={async () => {
                    if (!(await confirm({ message: t("fd.deleteConfirm", { name: f.name }), danger: true, ok: t("fd.delete") }))) return;
                    await api.folders.remove(f.id);
                    if (value === f.id) onChange("all");
                    onChanged();
                  }} className="rounded p-1 text-muted hover:bg-surface hover:text-danger"><Trash2 className="size-3.5" /></button>
                </div>
              </>
            )}
          </div>
        ))}
        {editing && !editing.id && (
          <Input autoFocus dir="auto" className="h-8" placeholder={t("fd.namePlaceholder")} value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })}
            onBlur={save} onKeyDown={(e) => { if (e.key === "Enter") void save(); if (e.key === "Escape") setEditing(null); }} />
        )}
        {item("none", t("fd.none"), exams.filter((e) => !e.folder_id).length, <Inbox className="size-4" />)}
      </div>
      {!folders.length && !editing && <p className="mt-3 px-1 text-[12px] leading-relaxed text-muted">{t("fd.hint")}</p>}
    </aside>
  );
}

export function NewExamDialog({ onClose, folderId = null, folders = [] }: { onClose: () => void; folderId?: number | null; folders?: ExamFolder[] }) {
  const { t } = useI18n();
  const templates = useAsync(() => api.templates.list(), []);
  const [form, setForm] = useState({ name: "", template_id: 0, exam_date: "", exam_code: "", description: "", academic_year: currentAcademicYear(), term: "first", folder_id: folderId ?? 0 });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<string>();
  const [busy, setBusy] = useState(false);
  const usable = (templates.data ?? []).filter((x) => x.error_count === 0);
  useEffect(() => {
    if (!form.template_id && usable.length) setForm((f) => ({ ...f, template_id: usable[0].id }));
  }, [usable, form.template_id]);
  const create = async () => {
    setBusy(true);
    setErrors({});
    setMsg(undefined);
    try {
      const e = await api.exams.create(form);
      onClose();
      navigate(`/exams/${e.id}`);
    } catch (e) {
      if (e instanceof EngineError && e.code === "validation") setErrors(e.data as Record<string, string>);
      else setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onClose={onClose} title={t("ex.new")}
      footer={<><Button variant="ghost" onClick={onClose}>{t("common.cancel")}</Button><Button variant="primary" disabled={busy || !form.name.trim() || !form.template_id} onClick={create}>{busy && <Spinner />}{t("common.create")}</Button></>}>
      {templates.data && !usable.length ? <p className="text-[13px] text-muted">{t("ex.noTemplates")}</p> : (
        <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void create(); }}>
          <Field label={t("ex.name")} htmlFor="ne-name" error={errors.name} className="sm:col-span-2">
            <Input id="ne-name" dir="auto" autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </Field>
          <Field label={t("ex.template")} htmlFor="ne-tpl" className="sm:col-span-2">
            <Select id="ne-tpl" value={form.template_id} onChange={(e) => setForm({ ...form, template_id: Number(e.target.value) })}>
              {usable.map((x) => <option key={x.id} value={x.id}>{x.name} · {x.question_count} / {x.max_options}</option>)}
            </Select>
          </Field>
          <Field label={t("ex.date")} htmlFor="ne-date"><DateInput id="ne-date" value={form.exam_date} onChange={(v) => setForm({ ...form, exam_date: v })} /></Field>
          <Field label={t("ex.code")} htmlFor="ne-code"><Input id="ne-code" dir="auto" value={form.exam_code} onChange={(e) => setForm({ ...form, exam_code: e.target.value })} /></Field>
          <Field label={t("arc.year")}>
            <Select value={form.academic_year} onChange={(e) => setForm({ ...form, academic_year: e.target.value })}>
              {yearChoices().map((y) => <option key={y} value={y}>{y}</option>)}
            </Select>
          </Field>
          <Field label={t("arc.term")}>
            <Select value={form.term} onChange={(e) => setForm({ ...form, term: e.target.value })}>
              {TERMS.map((k) => <option key={k} value={k}>{t(`arc.term.${k}` as TKey)}</option>)}
            </Select>
          </Field>
          {folders.length > 0 && (
            <Field label={t("fd.folder")} className="sm:col-span-2">
              <Select value={form.folder_id} onChange={(e) => setForm({ ...form, folder_id: Number(e.target.value) })}>
                <option value={0}>{t("fd.none")}</option>
                {folders.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
              </Select>
            </Field>
          )}
          <Field label={t("ex.description")} htmlFor="ne-desc" className="sm:col-span-2"><Textarea id="ne-desc" dir="auto" rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></Field>
          {msg && <p className="text-[12.5px] text-danger sm:col-span-2">{msg}</p>}
          <button type="submit" className="hidden" />
        </form>
      )}
    </Dialog>
  );
}

type Tab = "key" | "marking" | "students" | "print";

function ExamDetail({ id }: { id: number }) {
  const { t } = useI18n();
  const confirm = useConfirm();
  const toast = useToast();
  const { data: exam, error, reload, setData } = useAsync(() => api.exams.get(id), [id]);
  const [tab, setTab] = useState<Tab>("key");
  if (error) return <ErrorPanel error={error} onRetry={reload} />;
  if (!exam) return <PageSkeleton stats={4} rows={4} />;
  return (
    <>
      <PageHeader
        title={<span dir="auto" data-vt-target="exam-title" className="inline-block">{exam.name}</span>}
        subtitle={<span><span data-vt-target="exam-sub" className="inline-block">{exam.template_name}</span> · {exam.question_count} {t("ex.questions")} · <span className="mono">{exam.layout_id}</span>{exam.exam_date ? ` · ${exam.exam_date}` : ""}</span>}
        actions={
          <>
            <FolderMover exam={exam} onMoved={(e) => setData(e)} />
            <Button size="sm" variant="ghost" onClick={async () => {
              try { setData(await api.exams.update(id, { status: exam.status === "closed" ? "active" : "closed" })); toast("success", t(exam.status === "closed" ? "arc.restored" : "arc.done")); }
              catch (e) { toast("error", (e as Error).message); }
            }}>{exam.status === "closed" ? <ArchiveRestore /> : <Archive />}{t(exam.status === "closed" ? "arc.restore" : "arc.archive")}</Button>
            <Button size="icon" variant="ghost" title={t("ex.duplicate")} aria-label={t("ex.duplicate")} onClick={async () => { const d = await api.exams.duplicate(id); navigate(`/exams/${d.id}`); }}><Copy /></Button>
            <Button size="icon" variant="ghost" title={t("common.delete")} aria-label={t("common.delete")} onClick={async () => {
              if (!(await confirm({ message: t("ex.deleteConfirm", { name: exam.name }), danger: true, ok: t("common.delete") }))) return;
              try { await api.exams.remove(id); navigate("/exams"); } catch (e) { toast("error", (e as Error).message); }
            }}><Trash2 /></Button>
            <Button data-shortcut="exam.results" onClick={() => navigate(`/results/${id}`)}><BarChart3 />{t("ex.results")}</Button>
            <Button data-shortcut="exam.scan" variant="primary" onClick={() => navigate(`/scan/${id}`)}><ScanLine />{t("ex.scanNow")}</Button>
          </>
        }
      />
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-5">
        {([["ex.keyed", `${exam.keyed_questions}/${exam.question_count}`], ["ex.enrolled", exam.enrolled], ["ex.papers", exam.papers], ["ex.toReview", exam.review], ["ex.avg", exam.average_percentage == null ? "—" : `${exam.average_percentage}%`]] as [TKey, string | number][]).map(([k, v]) => (
          <Card key={k} className="px-4 py-3"><div className="text-[12px] text-muted">{t(k)}</div><div className="tabular text-xl font-semibold">{v}</div></Card>
        ))}
      </div>
      <Segmented<Tab> className="mb-4" value={tab} onChange={(v) => requestLeave(() => setTab(v))} options={(["key", "marking", "students", "print"] as Tab[]).map((v) => ({ value: v, label: t(`ex.tab.${v}` as TKey) }))} />
      {tab === "key" && <KeyEditor exam={exam} onSaved={reload} />}
      {tab === "marking" && <MarkingForm exam={exam} onSaved={(e) => setData(e)} />}
      {tab === "students" && <Enrolment exam={exam} onChanged={reload} />}
      {tab === "print" && <PrintPanel exam={exam} />}
    </>
  );
}

type KeyRow = { correct: string; marks: number | null; policy: KeyPolicy };

function KeyEditor({ exam, onSaved }: { exam: Exam; onSaved: () => void }) {
  const { t } = useI18n();
  const confirm = useConfirm();
  const toast = useToast();
  const versions = exam.version_letters?.length ? exam.version_letters : ["A"];
  const [version, setVersion] = useState(versions[0]);
  const { data, reload: reloadKey } = useAsync(() => api.exams.getKey(exam.id, version), [exam.id, version]);
  const [key, setKey] = useState<Record<number, KeyRow>>({});
  const [paste, setPaste] = useState("");
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const record = useUndo();
  useUnsavedGuard(dirty);
  const saveRef = useCtrlS();
  useOnUndone(() => { setSavedAt(null); void reloadKey(); });
  useEffect(() => {
    if (data) {
      setKey(Object.fromEntries(data.questions.map((q) => [q.question, { correct: q.correct, marks: q.marks, policy: q.policy ?? "normal" }])));
      setDirty(false);
    }
  }, [data]);
  if (!data) return <Spinner />;
  const qs: KeyQuestion[] = data.questions;
  const patch = (q: number, p: Partial<KeyRow>) => {
    setKey((k) => ({ ...k, [q]: { ...k[q], ...p } }));
    setDirty(true);
  };
  const toggle = (q: number, L: string) => {
    const cur = key[q]?.correct ?? "";
    patch(q, { correct: cur.includes(L) ? cur.replace(L, "") : [...cur + L].sort().join("") });
  };
  const applyPaste = () => {
    const chars = paste.toUpperCase().replace(/[\s,;|]+/g, "").split("");
    setKey((k) => {
      const n = { ...k };
      qs.forEach((q, i) => {
        const c = chars[i];
        if (c === undefined) return;
        n[q.question] = { ...n[q.question], correct: c === "-" || c === "_" ? "" : LETTERS.slice(0, q.options).includes(c) ? c : n[q.question].correct };
      });
      return n;
    });
    setDirty(true);
  };
  const save = async () => {
    setBusy(true);
    // What the key was before, so the save can be undone.
    const before = Object.fromEntries(data.questions.map((q) => [String(q.question), { correct: q.correct, marks: q.marks, policy: q.policy ?? "normal" }]));
    const v = version;
    try {
      await api.exams.setKey(exam.id, Object.fromEntries(Object.entries(key)), version);
      setDirty(false);
      setSavedAt(Date.now());
      record(t("ex.keySaved"), async () => { await api.exams.setKey(exam.id, before, v); onSaved(); });
      onSaved();
    } catch (e) {
      toast("error", e instanceof EngineError && e.data ? Object.entries(e.data as Record<string, string>).map(([q, m]) => `${q}: ${m}`).join("; ") : (e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  saveRef.current = dirty && !busy ? save : null;
  const switchVersion = async (v: string) => {
    if (dirty && !(await confirm({ message: t("ex.unsavedKey") }))) return;
    setDirty(false);
    setVersion(v);
  };
  const corrected = Object.values(key).filter((k) => k.policy !== "normal").length;
  const perCol = Math.ceil(qs.length / Math.min(4, Math.ceil(qs.length / 10)));
  const cols = Array.from({ length: Math.ceil(qs.length / perCol) }, (_, i) => qs.slice(i * perCol, (i + 1) * perCol));
  return (
    <Card>
      <CardHeader title={versions.length > 1 ? `${t("ex.tab.key")} — ${groupLabel(exam.key_by, version, t)}` : t("ex.tab.key")} description={t("ex.keyHint")}
        actions={<span className="flex items-center gap-3"><SaveState dirty={dirty} busy={busy} savedAt={savedAt} />
          <Button variant="primary" disabled={!dirty || busy} onClick={save} title="Ctrl+S">{busy && <Spinner />}{t("ex.saveKey")}</Button></span>} />
      {versions.length > 1 && (
        <div className="flex flex-wrap items-center gap-3 border-b border-border px-5 py-3">
          <span className="text-[13px] text-muted">{groupTitle(exam.key_by, t)}</span>
          <Segmented value={version} onChange={switchVersion}
            options={versions.map((v) => ({ value: v, label: `${groupLabel(exam.key_by, v, t)}  (${exam.keyed_by_version?.[v] ?? 0}/${exam.question_count})` }))} />
          <span className="text-[12px] text-muted">{t("ex.versionsHint")}</span>
        </div>
      )}
      <div className="flex flex-wrap items-end gap-2 border-b border-border px-5 py-3">
        <Field label={t("ex.pasteKey")} hint={t("ex.pasteHint")} className="min-w-72 flex-1">
          <Input dir="ltr" className="mono" value={paste} onChange={(e) => setPaste(e.target.value)} placeholder="ABCD ABCD …" />
        </Field>
        <Button onClick={applyPaste} disabled={!paste.trim()}>{t("ex.apply")}</Button>
      </div>
      <div className="flex items-start gap-3 border-b border-border bg-surface-2/50 px-5 py-3 text-[12.5px] leading-relaxed">
        <Wrench className="mt-0.5 size-4 shrink-0 text-accent-strong" />
        <div>
          <div className="font-semibold">{t("ex.correctionsTitle")}{corrected ? ` · ${t("ex.correctionsCount", { n: corrected })}` : ""}</div>
          <div className="text-muted">{t("ex.correctionsHint")}</div>
        </div>
      </div>
      <div className="grid gap-x-8 gap-y-1 p-5" style={{ gridTemplateColumns: `repeat(${cols.length}, minmax(0, 1fr))` }}>
        {cols.map((col, ci) => (
          <div key={ci} className="space-y-1">
            {col.map((q) => {
              const k = key[q.question] ?? { correct: "", marks: null, policy: "normal" as KeyPolicy };
              return (
                <div key={q.question} dir="ltr" className={cn("flex items-center gap-1.5 rounded-lg px-1",
                  k.policy === "everyone" && "bg-accent-soft", k.policy === "dropped" && "bg-surface-2 opacity-70")}>
                  <span className={cn("tabular w-8 text-end text-[12.5px] font-semibold text-muted", k.policy === "dropped" && "line-through")}>{q.question}</span>
                  {LETTERS.slice(0, q.options).split("").map((L, i) => {
                    const on = k.correct.includes(L);
                    return (
                      <button key={L} type="button" aria-pressed={on} aria-label={`${q.question} ${L}`} onClick={() => toggle(q.question, L)}
                        disabled={k.policy !== "normal"}
                        className={cn("relative isolate size-7 overflow-hidden rounded-full border text-[12px] font-semibold transition-colors disabled:opacity-40",
                          on ? "border-accent text-accent-fg" : "border-border-strong text-muted hover:border-accent hover:text-fg")}>
                        {on && <span aria-hidden className="key-ink" />}
                        {q.labels[i]}
                      </button>
                    );
                  })}
                  <input aria-label={`${t("ex.marksOverride")} ${q.question}`} title={t("ex.marksOverride")} type="number" min={0} step={0.25}
                    className="ms-1 h-7 w-12 rounded border border-transparent bg-transparent px-1 text-[12px] text-muted hover:border-border focus:border-accent focus:outline-none"
                    placeholder={String(exam.marks_per_question)} value={k.marks ?? ""}
                    onChange={(e) => patch(q.question, { marks: e.target.value === "" ? null : Number(e.target.value) })} />
                  <Select compact aria-label={`${t("ex.correction")} ${q.question}`} title={t("ex.correction")} value={k.policy}
                    onChange={(e) => patch(q.question, { policy: e.target.value as KeyPolicy })}
                    className={cn("w-36 border-transparent bg-transparent hover:border-border", k.policy === "normal" ? "text-muted" : "font-semibold text-accent-strong")}>
                    <option value="normal">{t("ex.policy.normal")}</option>
                    <option value="everyone">{t("ex.policy.everyone")}</option>
                    <option value="dropped">{t("ex.policy.dropped")}</option>
                  </Select>
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </Card>
  );
}

function MarkingForm({ exam, onSaved }: { exam: Exam; onSaved: (e: Exam) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [f, setF] = useState({ ...exam });
  const [busy, setBusy] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const record = useUndo();
  const fields = (x: Exam) => ({
    name: x.name, exam_date: x.exam_date ?? "", exam_code: x.exam_code, description: x.description,
    marks_per_question: x.marks_per_question, negative_marking: x.negative_marking, unanswered_policy: x.unanswered_policy,
    multi_mark_policy: x.multi_mark_policy, allow_negative_total: !!x.allow_negative_total, pass_percentage: x.pass_percentage,
    grading_scale: x.grading_scale, bonus_marks: x.bonus_marks, versions: x.versions, key_by: x.key_by, academic_year: x.academic_year, term: x.term,
  });
  const dirty = JSON.stringify(fields(f)) !== JSON.stringify(fields(exam));
  useUnsavedGuard(dirty);
  const saveRef = useCtrlS();
  const save = async () => {
    setBusy(true);
    const before = fields(exam);
    try {
      const e = await api.exams.update(exam.id, fields(f));
      onSaved(e);
      setF({ ...e });
      setSavedAt(Date.now());
      record(t("ex.saved"), async () => { const back = await api.exams.update(exam.id, before); onSaved(back); setF({ ...back }); });
    } catch (e) {
      toast("error", e instanceof EngineError && e.data ? Object.values(e.data as Record<string, string>).join("; ") : (e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  saveRef.current = dirty && !busy ? save : null;
  const setBand = (i: number, b: Partial<GradeBand>) => setF({ ...f, grading_scale: f.grading_scale.map((x, j) => (i === j ? { ...x, ...b } : x)) });
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card>
        <CardHeader title={t("ex.tab.marking")} actions={<span className="flex items-center gap-3"><SaveState dirty={dirty} busy={busy} savedAt={savedAt} />
          <Button variant="primary" disabled={busy || !dirty} onClick={save} title="Ctrl+S">{t("common.save")}</Button></span>} />
        <div className="grid gap-4 p-5 sm:grid-cols-2">
          <Field label={t("ex.name")} className="sm:col-span-2"><Input dir="auto" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label={t("ex.date")}><DateInput value={f.exam_date ?? ""} onChange={(v) => setF({ ...f, exam_date: v })} /></Field>
          <Field label={t("ex.code")}><Input dir="auto" value={f.exam_code} onChange={(e) => setF({ ...f, exam_code: e.target.value })} /></Field>
          <Field label={t("arc.year")}>
            <Select value={f.academic_year} onChange={(e) => setF({ ...f, academic_year: e.target.value })}>
              <option value="">—</option>
              {yearChoices([f.academic_year]).map((y) => <option key={y} value={y}>{y}</option>)}
            </Select>
          </Field>
          <Field label={t("arc.term")}>
            <Select value={f.term} onChange={(e) => setF({ ...f, term: e.target.value })}>
              <option value="">—</option>
              {TERMS.map((k) => <option key={k} value={k}>{t(`arc.term.${k}` as TKey)}</option>)}
            </Select>
          </Field>
          <Field label={t("ex.marksPerQuestion")}><NumberInput className="h-9" value={f.marks_per_question} min={0} step={0.25} onChange={(v) => setF({ ...f, marks_per_question: v })} /></Field>
          <Field label={t("ex.negative")}><NumberInput className="h-9" value={f.negative_marking} min={0} step={0.25} onChange={(v) => setF({ ...f, negative_marking: v })} /></Field>
          <Field label={t("ex.unanswered")}>
            <Select value={f.unanswered_policy} onChange={(e) => setF({ ...f, unanswered_policy: e.target.value as Exam["unanswered_policy"] })}>
              <option value="zero">{t("ex.unanswered.zero")}</option><option value="negative">{t("ex.unanswered.negative")}</option>
            </Select>
          </Field>
          <Field label={t("ex.multi")}>
            <Select value={f.multi_mark_policy} onChange={(e) => setF({ ...f, multi_mark_policy: e.target.value as Exam["multi_mark_policy"] })}>
              <option value="wrong">{t("ex.multi.wrong")}</option><option value="zero">{t("ex.multi.zero")}</option>
            </Select>
          </Field>
          <Field label={t("ex.pass")}><NumberInput className="h-9" value={f.pass_percentage} min={0} max={100} step={1} onChange={(v) => setF({ ...f, pass_percentage: v })} /></Field>
          <div className="flex items-end"><Switch label={t("ex.allowNegative")} checked={!!f.allow_negative_total} onChange={(v) => setF({ ...f, allow_negative_total: v ? 1 : 0 })} /></div>
          <Field label={t("ex.bonus")} hint={t("ex.bonusHint")}><NumberInput className="h-9" value={f.bonus_marks ?? 0} min={0} step={0.5} onChange={(v) => setF({ ...f, bonus_marks: v })} /></Field>
          <div className="grid gap-2 sm:col-span-2 sm:grid-cols-[1fr_120px]">
            <Field label={t("grp.mode")} hint={(f.versions ?? 1) > 1 ? t(`grp.hint.${f.key_by ?? "version"}` as TKey) : undefined}>
              <Select value={(f.versions ?? 1) > 1 ? f.key_by ?? "version" : "single"}
                onChange={(e) => { const v = e.target.value; setF(v === "single" ? { ...f, versions: 1 } : { ...f, key_by: v as Exam["key_by"], versions: Math.max(2, Math.min(f.versions ?? 1, v === "shift" ? 2 : 4)) }); }}>
                <option value="single">{t("grp.mode.single")}</option>
                <option value="version">{t("grp.mode.version")}</option>
                <option value="stage">{t("grp.mode.stage")}</option>
                <option value="shift">{t("grp.mode.shift")}</option>
              </Select>
            </Field>
            {(f.versions ?? 1) > 1 && f.key_by !== "shift" && (
              <Field label={t("grp.count")}>
                <Select value={String(f.versions)} onChange={(e) => setF({ ...f, versions: Number(e.target.value) })}>
                  {[2, 3, 4].map((n) => <option key={n} value={n}>{n}</option>)}
                </Select>
              </Field>
            )}
          </div>
        </div>
      </Card>
      <Card>
        <CardHeader title={t("ex.scale")} actions={<Button size="sm" onClick={() => setF({ ...f, grading_scale: [...f.grading_scale, { min: 0, grade: "" }] })}><Plus />{t("ex.addBand")}</Button>} />
        <div className="space-y-2 p-5">
          <div className="grid grid-cols-[90px_1fr_32px] gap-2 text-[12px] text-muted"><span>{t("ex.scaleMin")}</span><span>{t("ex.scaleGrade")}</span></div>
          {f.grading_scale.map((b, i) => (
            <div key={i} className="grid grid-cols-[90px_1fr_32px] items-center gap-2">
              <NumberInput className="h-9" value={b.min} min={0} max={100} step={1} onChange={(v) => setBand(i, { min: v })} />
              <Input dir="auto" value={b.grade} onChange={(e) => setBand(i, { grade: e.target.value })} />
              <Button size="icon" variant="ghost" aria-label={t("common.delete")} onClick={() => setF({ ...f, grading_scale: f.grading_scale.filter((_, j) => j !== i) })}><X /></Button>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}

function Enrolment({ exam, onChanged }: { exam: Exam; onChanged: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const list = useAsync(() => api.students.list({ exam_id: exam.id }), [exam.id, exam.enrolled]);
  const facets = useAsync(() => api.students.facets(), []);
  const [filter, setFilter] = useState({ department: "", stage: "", section: "" });
  const [importing, setImporting] = useState(false);
  const act = async (fn: () => Promise<unknown>) => {
    try {
      const r = (await fn()) as { added?: number };
      if (r && typeof r.added === "number") toast("success", t("ex.added", { n: r.added }));
      onChanged();
      void list.reload();
    } catch (e) {
      toast("error", (e as Error).message);
    }
  };
  const hasFilter = useMemo(() => Object.values(filter).some(Boolean), [filter]);
  return (
    <div className="grid gap-6 lg:grid-cols-[320px_1fr]">
      <Card className="h-fit">
        <CardHeader title={t("ex.enrolFilter")} />
        <div className="space-y-3 p-5">
          {(["department", "stage", "section"] as const).map((k) => (
            <Field key={k} label={t(`st.${k}` as TKey)}>
              <Select value={filter[k]} onChange={(e) => setFilter({ ...filter, [k]: e.target.value })}>
                <option value="">—</option>
                {(facets.data?.[`${k === "department" ? "departments" : k === "stage" ? "stages" : "sections"}`] ?? []).map((v) => <option key={v} value={v}>{v}</option>)}
              </Select>
            </Field>
          ))}
          <Button className="w-full" disabled={!hasFilter} onClick={() => act(() => api.exams.enrol(exam.id, filter))}><UserPlus />{t("ex.enrolFilter")}</Button>
          <Button className="w-full" onClick={() => act(() => api.exams.enrol(exam.id, { all_students: true }))}><UserPlus />{t("ex.enrolAll")}</Button>
          <Button className="w-full" variant="ghost" onClick={() => setImporting(true)}>{t("st.import")}</Button>
        </div>
      </Card>
      <Card>
        <CardHeader title={`${t("ex.enrolledList")} (${list.data?.length ?? 0})`} />
        {!list.data?.length ? <p className="px-5 py-8 text-[13px] text-muted">{t("ex.noEnrolled")}</p> : (
          <ul className="max-h-[60vh] divide-y divide-border overflow-auto">
            {list.data.map((s) => (
              <li key={s.id} className="flex items-center gap-3 px-5 py-2 text-[13px]">
                <span className="tabular w-24 text-muted">{s.student_number}</span>
                <span className="flex-1 font-medium" dir="auto">{s.full_name}</span>
                <span className="text-muted" dir="auto">{s.department}</span>
                <Button size="sm" variant="ghost" onClick={() => act(() => api.exams.unenrol(exam.id, [s.id]))}>{t("ex.remove")}</Button>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {importing && <ImportDialog examId={exam.id} onClose={() => setImporting(false)} onDone={() => { onChanged(); void list.reload(); void facets.reload(); }} />}
    </div>
  );
}

function PrintPanel({ exam }: { exam: Exam }) {
  const { t } = useI18n();
  const toast = useToast();
  const [copies, setCopies] = useState(Math.max(1, exam.enrolled || 1));
  const [numbered, setNumbered] = useState(true);
  const [version, setVersion] = useState("");
  const [personal, setPersonal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string>();
  return (
    <Card className="max-w-2xl">
      <CardHeader title={t("ex.tab.print")} description={t("ex.printHint")} />
      <div className="space-y-4 p-5 text-[13px]">
        <div className="rounded-lg border border-border p-3">
          <Switch label={t("exp.personal")} checked={personal} onChange={setPersonal} />
          <p className="mt-1.5 text-[12px] text-muted">{personal
            ? (exam.enrolled ? t("exp.personalOn", { n: exam.enrolled }) : t("exp.personalNone"))
            : t("exp.personalHint")}</p>
        </div>
        {!personal && <Field label={t("exp.copies")}><NumberInput className="h-9 w-32" value={copies} min={1} max={5000} step={1} onChange={(v) => setCopies(Math.max(1, Math.min(5000, Math.round(v))))} /></Field>}
        <Switch label={t("exp.numbered")} checked={numbered} onChange={setNumbered} />
        <PrintVersionPicker letters={exam.sheet_versions ?? []} value={version} onChange={setVersion} />
        <p className="text-muted">{t("exp.printHint")}</p>
        <Button variant="primary" disabled={busy || (personal && !exam.enrolled)} onClick={async () => {
          setBusy(true);
          try {
            const r = await saveGenerated((o) => api.exams.exportSheets({ id: exam.id, copies, numbered, version, personal, ...o }), `${exam.name}.pdf`, "pdf", "application/pdf");
            if (r) setDone(r.path);
          } catch (e) { toast("error", e instanceof EngineError && e.code === "imported_sheet" ? t("imp.cannotPrint") : (e as Error).message); } finally { setBusy(false); }
        }}>{busy ? <Spinner /> : <FileDown />}{t("exp.go")}</Button>
        {done && <p className="break-all text-[12px] text-success" dir="ltr">{done}</p>}
      </div>
    </Card>
  );
}

function FolderMover({ exam, onMoved }: { exam: Exam; onMoved: (e: Exam) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const folders = useAsync(() => api.folders.list(), []);
  if (!folders.data?.length) return null;
  return (
    <Select compact className="w-44" aria-label={t("fd.folder")} title={t("fd.move")} value={exam.folder_id ?? 0}
      onChange={async (e) => {
        try { onMoved(await api.exams.update(exam.id, { folder_id: Number(e.target.value) || null })); toast("success", t("fd.moved")); }
        catch (err) { toast("error", (err as Error).message); }
      }}>
      <option value={0}>{t("fd.none")}</option>
      {folders.data.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
    </Select>
  );
}

/** "Unsaved changes" / "Saving…" / "Saved ✓" next to a Save button. */
function SaveState({ dirty, busy, savedAt }: { dirty: boolean; busy: boolean; savedAt: number | null }) {
  const { t } = useI18n();
  const [, tick] = useState(0);
  useEffect(() => { if (!savedAt) return; const h = window.setInterval(() => tick((x) => x + 1), 15000); return () => window.clearInterval(h); }, [savedAt]);
  if (busy) return <span className="flex items-center gap-1.5 text-[12px] text-muted"><Spinner className="size-3" />{t("save.saving")}</span>;
  if (dirty) return <span className="u-fade flex items-center gap-1.5 text-[12px] font-medium text-warning"><span className="size-2 animate-pulse rounded-full bg-warning" />{t("save.unsaved")}</span>;
  if (savedAt) {
    const s = Math.round((Date.now() - savedAt) / 1000);
    return <span key={savedAt} className="u-pop flex items-center gap-1 text-[12px] text-success"><CheckCircle2 className="size-3.5" />{s < 20 ? t("save.savedNow") : t("save.savedAgo", { m: Math.max(1, Math.round(s / 60)) })}</span>;
  }
  return null;
}

/** Ctrl+S runs whatever save the form puts in the returned ref. */
function useCtrlS() {
  const ref = useRef<(() => unknown) | null>(null);
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.code !== "KeyS") return;
      e.preventDefault();
      void ref.current?.();
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);
  return ref;
}
