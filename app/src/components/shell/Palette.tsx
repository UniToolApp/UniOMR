import { BarChart3, ClipboardList, Compass, CornerDownLeft, Keyboard, LayoutTemplate, Lightbulb, MoonStar, Presentation, Calculator, ScanLine, Search, SlidersHorizontal, User } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api } from "@/lib/engine";
import { useI18n } from "@/lib/i18n";
import { navigate, useRoute } from "@/lib/router";
import { useToast } from "@/components/ui/toast";
import { resetHints } from "@/components/ui/hint";
import { startTour } from "./Tour";
import type { Exam, Student, TemplateSummary } from "@/lib/types";
import { cn } from "@/lib/utils";
import { NAV } from "./Sidebar";

type Item = { id: string; group: string; label: string; hint?: string; icon: ReactNode; go: () => void };

const norm = (s: string) => s.toLowerCase().replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").trim();

/** Ctrl+K: jump to any page, exam, sheet template or student. */
export function CommandPalette() {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const [exams, setExams] = useState<Exam[]>([]);
  const [templates, setTemplates] = useState<TemplateSummary[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const route = useRoute();
  const toast = useToast();
  // The exam the user is looking at, if any: commands act on it.
  const here = ["results", "scan", "exams", "reports"].includes(route[0]) && route[1] ? Number(route[1]) : null;
  const hereExam = exams.find((e) => e.id === here);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === "k" || e.key === "K" || e.code === "KeyK")) {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    const ext = () => setOpen(true);
    window.addEventListener("keydown", key);
    window.addEventListener("uniomr:palette", ext);
    return () => { window.removeEventListener("keydown", key); window.removeEventListener("uniomr:palette", ext); };
  }, []);
  // Escape closes the palette wherever the focus is (the input, the list,
  // its scrollbar), not only while the text field has focus.
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setOpen(false); } };
    window.addEventListener("keydown", esc, true);
    return () => window.removeEventListener("keydown", esc, true);
  }, [open]);
  useEffect(() => {
    if (!open) return;
    setQ(""); setSel(0);
    setTimeout(() => input.current?.focus(), 0);
    api.exams.list().then(setExams).catch(() => {});
    api.templates.list().then(setTemplates).catch(() => {});
  }, [open]);
  useEffect(() => {
    if (!open || q.trim().length < 2) return setStudents([]);
    const h = setTimeout(() => api.students.list({ search: q.trim() }).then((s) => setStudents(s.slice(0, 6))).catch(() => {}), 160);
    return () => clearTimeout(h);
  }, [q, open]);

  const items = useMemo(() => {
    const n = norm(q);
    const hit = (s: string) => !n || norm(s).includes(n);
    const close = (fn: () => void) => () => { setOpen(false); fn(); };
    const out: Item[] = [];
    // Commands: things to do, not places to go.
    const cmd = (id: string, label: string, icon: ReactNode, go: () => void, hint?: string) => {
      if (hit(label)) out.push({ id: `c${id}`, group: t("pal.commands"), label, icon, hint, go: close(go) });
    };
    // Open a page, then press one of its buttons (by its shortcut id).
    const press = (path: string, action: string) => () => {
      navigate(path);
      let n = 0;
      const h = window.setInterval(() => {
        const el = document.querySelector<HTMLElement>(`[data-shortcut="${action}"]`);
        if (el || ++n > 40) { window.clearInterval(h); el?.click(); }
      }, 75);
    };
    if (hereExam) {
      const id = hereExam.id;
      cmd("grade", t("pal.c.grade", { name: hereExam.name }), <Calculator />, () => {
        api.exams.grade(id).then((r) => toast("success", t("cm.graded", { n: r.graded }))).catch((e) => toast("error", (e as Error).message));
      });
      cmd("curve", t("pal.c.curve"), <SlidersHorizontal />, press(`/results/${id}`, "results.curve"));
      cmd("present", t("pal.c.present"), <Presentation />, press(`/results/${id}`, "results.present"));
      cmd("import", t("pal.c.import"), <ScanLine />, press(`/scan/${id}`, "scan.import"));
      cmd("results", t("pal.c.results"), <BarChart3 />, () => navigate(`/results/${id}`));
    }
    cmd("theme", t("pal.c.theme"), <MoonStar />, () => window.dispatchEvent(new Event("uniomr:toggle-theme")), "Shift D");
    cmd("keys", t("pal.c.keys"), <Keyboard />, () => window.dispatchEvent(new Event("uniomr:shortcuts")), "?");
    cmd("tour", t("pal.c.tour"), <Compass />, () => startTour());
    cmd("hints", t("pal.c.hints"), <Lightbulb />, () => { resetHints(); toast("info", t("pal.c.hintsDone")); });
    for (const g of NAV) for (const it of g.items) {
      const label = t(it.label);
      if (hit(label) || hit(it.key)) out.push({ id: `p${it.key}`, group: t("pal.pages"), label, icon: <it.icon />, go: close(() => navigate(`/${it.key}`)) });
    }
    for (const e of exams.filter((e) => hit(e.name)).slice(0, n ? 6 : 4))
      out.push({ id: `e${e.id}`, group: t("nav.exams"), label: e.name, hint: e.exam_date ?? undefined, icon: <ClipboardList />, go: close(() => navigate(`/exams/${e.id}`)) });
    for (const tp of templates.filter((x) => hit(x.name)).slice(0, n ? 5 : 3))
      out.push({ id: `t${tp.id}`, group: t("nav.templates"), label: tp.name, icon: <LayoutTemplate />, go: close(() => navigate(`/designer/${tp.id}`)) });
    for (const s of students)
      out.push({ id: `s${s.id}`, group: t("nav.students"), label: s.full_name, hint: s.student_number, icon: <User />, go: close(() => navigate(`/students?q=${encodeURIComponent(s.student_number)}`)) });
    return out;
  }, [q, exams, templates, students, t, hereExam, toast]);

  useEffect(() => { setSel((s) => Math.min(s, Math.max(0, items.length - 1))); }, [items.length]);
  useEffect(() => { listRef.current?.querySelector<HTMLElement>(`[data-i="${sel}"]`)?.scrollIntoView({ block: "nearest" }); }, [sel]);

  if (!open) return null;
  let lastGroup = "";
  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center px-4 pt-[12vh]" onMouseDown={(e) => { if (e.target === e.currentTarget) setOpen(false); }}>
      <div className="u-fade absolute inset-0 bg-[rgb(10_14_20/0.42)] backdrop-blur-[4px]" aria-hidden />
      <div role="dialog" aria-modal aria-label={t("pal.title")} className="u-scale-in relative w-[min(640px,100%)] overflow-hidden rounded-xl border border-border bg-surface shadow-2xl">
        <div className="flex items-center gap-3 border-b border-border px-4">
          <Search className="size-4.5 shrink-0 text-muted" />
          <input ref={input} value={q} placeholder={t("pal.placeholder")} dir="auto"
            onChange={(e) => { setQ(e.target.value); setSel(0); }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => Math.min(items.length - 1, s + 1)); }
              else if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => Math.max(0, s - 1)); }
              else if (e.key === "Enter") { e.preventDefault(); items[sel]?.go(); }
              else if (e.key === "Escape") { e.preventDefault(); setOpen(false); }
            }}
            className="h-13 flex-1 bg-transparent text-[15px] outline-none placeholder:text-muted" />
          <kbd className="rounded border border-border bg-surface-2 px-1.5 py-0.5 text-[10.5px] text-muted">Esc</kbd>
        </div>
        <ul ref={listRef} className="max-h-[52vh] overflow-y-auto p-2" role="listbox">
          {items.length === 0 && <li className="px-3 py-8 text-center text-[13px] text-muted">{t("pal.none")}</li>}
          {items.map((it, i) => {
            const head = it.group !== lastGroup;
            lastGroup = it.group;
            return (
              <li key={it.id} className="u-fade" style={{ animationDelay: `${Math.min(i, 10) * 18}ms` }}>
                {head && <div className="px-3 pb-1 pt-2.5 text-[11px] font-semibold tracking-wide text-muted">{it.group}</div>}
                <button type="button" data-i={i} role="option" aria-selected={i === sel} onMouseMove={() => setSel(i)} onClick={it.go}
                  className={cn("flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-start text-[13.5px] transition-colors",
                    i === sel ? "bg-accent-soft text-accent-strong" : "text-fg")}>
                  <span className={cn("flex size-7 shrink-0 items-center justify-center rounded-md border [&_svg]:size-4", i === sel ? "border-accent/30 bg-surface" : "border-border bg-surface-2 text-muted")}>{it.icon}</span>
                  <span className="flex-1 truncate" dir="auto">{it.label}</span>
                  {it.hint && <span className="tabular text-[12px] text-muted" dir="ltr">{it.hint}</span>}
                  {i === sel && <CornerDownLeft className="size-3.5 opacity-70" />}
                </button>
              </li>
            );
          })}
        </ul>
        <div className="flex items-center gap-4 border-t border-border bg-surface-2/60 px-4 py-2 text-[11.5px] text-muted">
          <span><kbd className="font-sans">↑↓</kbd> {t("pal.move")}</span>
          <span><kbd className="font-sans">Enter</kbd> {t("pal.open")}</span>
          <span className="ms-auto" dir="ltr">Ctrl K</span>
        </div>
      </div>
    </div>
  );
}
