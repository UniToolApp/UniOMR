import { Check, UserPlus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/engine";
import { useI18n } from "@/lib/i18n";
import type { Student } from "@/lib/types";
import { cn } from "@/lib/utils";

/** Choose who this sheet belongs to: search the student list by name or
 *  number, or type a new number and add that student on the spot. */
export function StudentPicker({ initial, read, onPick, onNext, examId }: { initial: string; read?: string | null; onPick: (number: string) => Promise<void>; onNext?: () => void; examId?: number }) {
  const { t } = useI18n();
  const [q, setQ] = useState(initial);
  const [list, setList] = useState<Student[]>([]);
  const [sel, setSel] = useState(0);
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { setQ(initial); }, [initial]);
  useEffect(() => {
    // This exam's list first; everyone else only when nothing matches there.
    const h = setTimeout(async () => {
      try {
        let s = examId ? await api.students.list({ search: q.trim(), exam_id: examId }) : [];
        if (!s.length) s = await api.students.list({ search: q.trim() });
        setList(s.slice(0, 7));
        setSel(0);
      } catch { setList([]); }
    }, 150);
    return () => clearTimeout(h);
  }, [q, examId]);
  const exact = list.find((s) => s.student_number === q.trim());
  const isNumber = /^\d{1,20}$/.test(q.trim());
  const pick = async (number: string) => {
    setBusy(true);
    try { await onPick(number); } finally { setBusy(false); }
  };
  const addNew = async () => {
    if (!newName.trim()) return;
    setBusy(true);
    try {
      const st = await api.students.save({ student_number: q.trim(), full_name: newName.trim() });
      if (examId) await api.exams.enrol(examId, { student_ids: [st.id] });
      await onPick(q.trim());
      setNewName("");
    } finally { setBusy(false); }
  };
  return (
    <div className="flex w-full max-w-md flex-col gap-2">
      <div className="flex items-center gap-2">
        <Input ref={input} autoFocus dir="auto" placeholder={t("pick.placeholder")} value={q} onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => Math.min(list.length - 1, s + 1)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => Math.max(0, s - 1)); }
            // Enter on an untouched search = go on to the next problem.
            else if (e.key === "Enter" && onNext && (q === initial || e.shiftKey)) { e.preventDefault(); onNext(); }
            else if (e.key === "Enter" && list[sel]) { e.preventDefault(); void pick(list[sel].student_number); }
          }} />
        {read && <span className="shrink-0 text-[12px] text-muted">{t("rv.read")}: <span className="tabular" dir="ltr">{read}</span></span>}
      </div>
      {list.length > 0 && (
        <ul className="u-fade max-h-56 overflow-auto rounded-lg border border-border bg-surface p-1 shadow-sm">
          {list.map((s, i) => (
            <li key={s.id}>
              <button type="button" disabled={busy} onMouseMove={() => setSel(i)} onClick={() => pick(s.student_number)}
                className={cn("flex w-full items-center gap-3 rounded-md px-2.5 py-1.5 text-start text-[13px]", i === sel ? "bg-accent-soft text-accent-strong" : "")}>
                <span className="flex-1 truncate" dir="auto">{s.full_name}</span>
                <span className="tabular text-[12px] text-muted" dir="ltr">{s.student_number}</span>
                {i === sel && <Check className="size-3.5" />}
              </button>
            </li>
          ))}
        </ul>
      )}
      {isNumber && !exact && (
        <div className="u-fade flex flex-wrap items-center gap-2 rounded-lg border border-dashed border-border-strong p-2 text-[12.5px]">
          <span className="text-muted">{t("pick.notRegistered", { n: q.trim() })}</span>
          <Input className="h-8 w-48" dir="auto" placeholder={t("pick.newName")} value={newName} onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && void addNew()} />
          <Button size="sm" variant="primary" disabled={busy || !newName.trim()} onClick={addNew}><UserPlus />{t("pick.addAndUse")}</Button>
        </div>
      )}
    </div>
  );
}
