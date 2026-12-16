// Transport to the local UniOMR engine.
//  * Inside the Tauri desktop shell: the Rust side forwards calls to the
//    engine sidecar over stdio (no network involved).
//  * In a plain browser during development: POST to the engine's localhost
//    HTTP bridge (proxied by Vite at /rpc).
import type {
  AnswerGridData, GridRow, KeyRead,
  Calibration, Exam, FileOut, ImportSummary, KeyData, KeyPolicy, OmrParams, PaperDetail, PaperRow, QuestionStat,
  ResultRow, ResultSummary, Curve, CurvePreview, KeySuspect, Student, StudentFacets, StudentResult,
  BackupFile, DashboardStats, Design, ExportResult, Issue, Layout, LogEntry, Profile,
  SelfTestResult, SystemInfo, Template, TemplateSummary, SimilarityResult, GroupsResult, ExamFolder, RemarkComparison,
} from "./types";

export class EngineError extends Error {
  code: string;
  data: unknown;
  constructor(code: string, message: string, data?: unknown) {
    super(message);
    this.code = code;
    this.data = data;
  }
}

type RpcResponse<T> = { result?: T; error?: { code: string; message: string; data?: unknown } };

export const isTauri = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

let seq = 0;
export async function call<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
  let resp: RpcResponse<T>;
  try {
    if (isTauri()) {
      const { invoke } = await import("@tauri-apps/api/core");
      resp = await invoke<RpcResponse<T>>("engine_call", { method, params });
    } else {
      const r = await fetch("/rpc", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: ++seq, method, params }),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      resp = await r.json();
    }
  } catch (e) {
    throw new EngineError("engine_unreachable", e instanceof Error ? e.message : String(e));
  }
  if (resp.error) throw new EngineError(resp.error.code, resp.error.message, resp.error.data);
  return resp.result as T;
}

/** Desktop only: stop and relaunch the engine sidecar. */
export async function restartEngine(): Promise<void> {
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("engine_restart");
}

export const api = {
  systemInfo: () => call<SystemInfo>("system.info"),
  dashboard: () => call<DashboardStats>("dashboard.stats"),
  navBadges: () => call<{ review: number; failed: number; pending: number }>("nav.badges"),
  demo: () => call<{ exam_id: number; folder: string; key_file: string; files: string[]; students: number; questions: number }>("demo.create"),
  profile: {
    get: () => call<Profile>("profile.get"),
    save: (profile: Partial<Profile>) => call<Profile>("profile.save", { profile }),
    setLogo: (data_base64: string, filename: string) => call<Profile>("profile.set_logo", { data_base64, filename }),
    clearLogo: () => call<Profile>("profile.clear_logo"),
  },
  templates: {
    list: () => call<TemplateSummary[]>("templates.list"),
    get: (id: number) => call<Template>("templates.get", { id }),
    create: (p: { name: string; description?: string; question_count?: number; options?: number; orientation?: string; language?: string; design?: Design }) =>
      call<Template>("templates.create", p),
    update: (id: number, p: { name?: string; description?: string; design?: Design }) => call<Template>("templates.update", { id, ...p }),
    duplicate: (id: number) => call<Template>("templates.duplicate", { id }),
    remove: (id: number) => call<{ archived: boolean }>("templates.delete", { id }),
    importSheet: (name: string, file: { path: string } | { name: string; data_base64: string }) => call<Template>("templates.import_sheet", { name, file }),
    sheetImage: (id: number) => call<{ png_base64: string; img_w: number; img_h: number; page_w: number; page_h: number }>("templates.sheet_image", { id }),
  },
  designer: {
    compile: (design: Design) => call<{ layout: Layout; issues: Issue[]; design: Design }>("designer.compile", { design }),
    preview: (design: Design, dpi: number) => call<{ png_base64: string; dpi: number; layout: Layout; issues: Issue[] }>("designer.preview", { design, dpi }),
    arrange: (design: Design, position: string) => call<{ design: Design; notes: string[] }>("designer.arrange", { design, position }),
    addBlock: (design: Design, block_type: string, attrs: Record<string, unknown> = {}) => call<Design>("designer.add_block", { design, block_type, attrs }),
    selfTest: (design: Design) => call<SelfTestResult>("designer.self_test", { design }),
    previewFilled: (design: Design, seed = 7) => call<{ png_base64: string; answered: number; questions: number }>("designer.preview_filled", { design, seed, dpi: 130 }),
    detectRegion: (design: unknown, region_id: string) =>
      call<{ detected: { rows: number; cols: number; radius: number } | null; patch: Record<string, unknown> }>("designer.detect_region", { design, region_id }),
  },
  sheets: {
    export: (p: { template_id: number; copies: number; numbered: boolean; out_path?: string; return_data?: boolean; version?: string }) =>
      call<ExportResult>("sheets.export", p),
  },
  backup: {
    create: (dest_path?: string) => call<{ path: string; bytes: number }>("backup.create", dest_path ? { dest_path } : {}),
    list: () => call<BackupFile[]>("backup.list"),
    restore: (path: string) => call<{ restored: boolean }>("backup.restore", { path }),
  },
  logs: (limit = 50) => call<LogEntry[]>("logs.recent", { limit }),
  compare: {
    remark: (exam_id: number, file: { path: string } | { name: string; data_base64: string }, id_col?: number, score_col?: number) =>
      call<RemarkComparison>("compare.remark", { exam_id, file, id_col, score_col }),
  },
  folders: {
    list: () => call<ExamFolder[]>("folders.list"),
    save: (name: string, id?: number) => call<ExamFolder>("folders.save", { name, id }),
    remove: (id: number) => call<{ deleted: boolean; exams_moved_out: number }>("folders.delete", { id }),
  },
  students: {
    list: (p: { search?: string; department?: string; exam_id?: number } = {}) => call<Student[]>("students.list", p),
    facets: () => call<StudentFacets>("students.facets"),
    idLength: () => call<{ digits: number | null; students: number; lengths: { digits: number; count: number }[] }>("students.id_length"),
    save: (student: Partial<Student>) => call<Student>("students.save", { student }),
    remove: (ids: number[]) => call<{ deleted: number }>("students.delete", { ids }),
    import: (p: { filename?: string; data_base64?: string; path?: string; mode: "preview" | "commit"; update_existing?: boolean; enrol_exam_id?: number }) =>
      call<ImportSummary>("students.import", p),
  },
  exams: {
    grade: (id: number, include_review = true) => call<{ graded: number; papers: number; review_left: number; failed: number; mean: number | null; pass_rate: number | null; highest: number | null; seconds: number }>("exams.grade", { id, include_review }),
    clearStudents: (id: number) => call<Exam & { removed: number; deleted: number }>("exams.clear_students", { id }),
    list: () => call<Exam[]>("exams.list"),
    get: (id: number) => call<Exam>("exams.get", { id }),
    create: (p: Record<string, unknown>) => call<Exam>("exams.create", p),
    update: (id: number, p: Record<string, unknown>) => call<Exam>("exams.update", { id, ...p }),
    remove: (id: number) => call<{ deleted: boolean }>("exams.delete", { id }),
    duplicate: (id: number) => call<Exam>("exams.duplicate", { id }),
    getKey: (id: number, version = "A") => call<KeyData>("exams.get_key", { id, version }),
    setKey: (id: number, answers: Record<string, string | { correct?: string; marks?: number | null; policy?: KeyPolicy }>, version = "A") =>
      call<KeyData>("exams.set_key", { id, answers, version }),
    keyFromPaper: (id: number, paper_id: number, version?: string) => call<KeyData>("exams.key_from_paper", { id, paper_id, version }),
    enrol: (id: number, p: Record<string, unknown>) => call<Exam & { added: number }>("exams.enrol", { id, ...p }),
    unenrol: (id: number, student_ids: number[]) => call<Exam>("exams.unenrol", { id, student_ids }),
    exportSheets: (p: { id: number; copies: number; numbered: boolean; out_path?: string; return_data?: boolean; version?: string; personal?: boolean; student_ids?: number[] }) =>
      call<ExportResult>("exams.export_sheets", p),
  },
  scan: {
    import: (exam_id: number, files: ({ path: string } | { name: string; data_base64: string })[], group?: string) =>
      call<{ added: number[]; duplicates: { file: string; page: number; paper_id: number }[]; errors: { file: string; error: string }[] }>("scan.import", { exam_id, files, group }),
    process: (paper_id: number) => call<PaperDetail>("scan.process", { paper_id }),
    processMany: (paper_ids: number[]) => call<PaperRow[]>("scan.process_many", { paper_ids }),
    warmUp: () => call<{ workers: number }>("scan.warm_up"),
    list: (exam_id: number, status = "") => call<PaperRow[]>("scan.list", { exam_id, status }),
    jobImport: (exam_id: number, files: ({ path: string } | { name: string; data_base64: string })[], group?: string) =>
      call<import("./job").JobStatus>("scan.job_import", { exam_id, files, group }),
    jobStart: (exam_id: number, paper_ids?: number[]) => call<import("./job").JobStatus>("scan.job_start", { exam_id, paper_ids }),
    jobStatus: () => call<import("./job").JobStatus>("scan.job_status"),
    jobCancel: () => call<import("./job").JobStatus>("scan.job_cancel"),
    rematch: (exam_id: number) => call<{ matched: number }>("scan.rematch", { exam_id }),
    applyUnclear: (exam_id: number) => call<{ papers_changed: number; policy: "ask" | "wrong" }>("scan.apply_unclear", { exam_id }),
    paper: (paper_id: number, include_image = true) => call<PaperDetail>("scan.paper", { paper_id, include_image }),
    review: (paper_id: number, p: { answers?: Record<string, string>; student_number?: string; approve?: boolean; version?: string }) =>
      call<PaperDetail>("scan.review", { paper_id, ...p }),
    remove: (paper_ids: number[]) => call<{ deleted: number }>("scan.delete", { paper_ids }),
    grid: (exam_id: number) => call<AnswerGridData>("scan.grid", { exam_id }),
    setCells: (paper_id: number, p: { answers?: Record<string, string>; student_number?: string; version?: string }) => call<GridRow>("scan.set_cells", { paper_id, ...p }),
    approve: (exam_id: number, paper_ids?: number[]) => call<{ approved: number[]; skipped: { id: number; reason: string }[] }>("scan.approve", paper_ids ? { exam_id, paper_ids } : { exam_id }),
    readKey: (exam_id: number, file: { path: string } | { name: string; data_base64: string }) => call<KeyRead>("scan.read_key", { exam_id, file }),
    acceptSuggestions: (exam_id: number, paper_ids?: number[]) => call<{ accepted: number }>("scan.accept_suggestions", paper_ids ? { exam_id, paper_ids } : { exam_id }),
    debug: (paper_id: number) => call<{ image: string; rotation: number; alignment_error_mm: number; block_offsets_mm: Record<string, number[]> }>("scan.debug_overlay", { paper_id }),
  },
  omr: {
    params: () => call<{ params: OmrParams; defaults: OmrParams }>("omr.params_get"),
    setParams: (params: Partial<OmrParams>) => call<{ params: OmrParams; defaults: OmrParams }>("omr.params_set", { params }),
    calibrate: (exam_id: number) => call<Calibration>("omr.calibrate", { exam_id }),
    learned: (exam_id: number) => call<import("./types").Learned>("omr.learned", { exam_id }),
    setLearned: (exam_id: number, active: boolean) => call<import("./types").Learned>("omr.learned_set", { exam_id, active }),
  },
  mobile: {
    start: (exam_id: number) => call<import("./types").MobileStatus>("mobile.start", { exam_id }),
    status: () => call<import("./types").MobileStatus>("mobile.status"),
    stop: () => call<{ active: false }>("mobile.stop"),
  },
  results: {
    list: (exam_id: number, search = "", department = "") => call<ResultRow[]>("results.list", { exam_id, search, department }),
    summary: (exam_id: number) => call<ResultSummary>("results.summary", { exam_id }),
    questions: (exam_id: number, version?: string) => call<QuestionStat[]>("results.questions", { exam_id, version }),
    student: (paper_id: number) => call<StudentResult>("results.student", { paper_id }),
    similarity: (exam_id: number) => call<SimilarityResult>("results.similarity", { exam_id }),
    groups: (exam_id: number, by: string) => call<GroupsResult>("results.groups", { exam_id, by }),
    curvePreview: (exam_id: number, curve: Curve | null) => call<CurvePreview>("results.curve_preview", { exam_id, curve }),
    curveSet: (exam_id: number, curve: Curve | null) => call<ResultSummary>("results.curve_set", { exam_id, curve }),
    keySuspects: (exam_id: number) => call<KeySuspect[]>("results.key_suspects", { exam_id }),
  },
  reports: {
    excel: (p: { exam_id: number; lang: string; out_path?: string; return_data?: boolean }) => call<FileOut>("reports.excel", p),
    pdf: (p: { exam_id: number; kind: string; lang: string; paper_ids?: number[]; out_path?: string; return_data?: boolean }) =>
      call<FileOut>("reports.pdf", p),
    studentsZip: (p: { exam_id: number; lang: string; paper_ids?: number[]; out_path?: string; return_data?: boolean }) =>
      call<FileOut>("reports.students_zip", p),
    exportColumns: () => call<{ columns: { key: string; en: string; ar: string }[]; default: string[] }>("reports.export_columns"),
    export: (p: { exam_id: number; columns: string[]; fmt: "xlsx" | "csv"; lang: string; include_absent: boolean; header: boolean; out_path?: string; return_data?: boolean }) =>
      call<FileOut>("reports.export", p),
  },
};

/** Read files chosen in the browser as base64 (fallback for non-Tauri). */
export function fileToBase64(file: File): Promise<string> {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).split(",")[1] ?? "");
    r.onerror = () => rej(r.error);
    r.readAsDataURL(file);
  });
}

export async function pickOpenPaths(ext: string[], label: string): Promise<string[] | null> {
  const { open } = await import("@tauri-apps/plugin-dialog");
  const r = await open({ multiple: true, filters: [{ name: label, extensions: ext }] });
  if (!r) return null;
  return Array.isArray(r) ? r : [r];
}

/** Save a generated file: native dialog (Tauri) or browser download. */
export async function saveGenerated(
  make: (opts: { out_path?: string; return_data?: boolean }) => Promise<FileOut | ExportResult>,
  defaultName: string, ext: string, mime: string,
): Promise<FileOut | ExportResult | null> {
  if (isTauri()) {
    const p = await pickSavePath(defaultName, ext, ext.toUpperCase());
    if (!p) return null;
    return make({ out_path: p });
  }
  const r = await make({ return_data: true });
  const data = "data_base64" in r ? r.data_base64 : "pdf_base64" in r ? r.pdf_base64 : undefined;
  if (data) downloadBase64(data, r.file_name, mime);
  return r;
}

/** Save bytes to disk: native save dialog in Tauri, download in a browser. */
export async function pickSavePath(defaultName: string, ext: string, label: string): Promise<string | null | undefined> {
  if (!isTauri()) return undefined; // caller falls back to browser download
  const { save } = await import("@tauri-apps/plugin-dialog");
  return save({ defaultPath: defaultName, filters: [{ name: label, extensions: [ext] }] });
}

export async function pickOpenPath(ext: string[], label: string): Promise<string | null | undefined> {
  if (!isTauri()) return undefined;
  const { open } = await import("@tauri-apps/plugin-dialog");
  const r = await open({ multiple: false, filters: [{ name: label, extensions: ext }] });
  return typeof r === "string" ? r : null;
}

export function downloadBase64(b64: string, filename: string, mime: string) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
