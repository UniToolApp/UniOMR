// Transport to the local UniOMR engine.
//  * Inside the Tauri desktop shell: the Rust side forwards calls to the
//    engine sidecar over stdio (no network involved).
//  * In a plain browser during development: POST to the engine's localhost
//    HTTP bridge (proxied by Vite at /rpc).
import type {
  BackupFile, DashboardStats, Design, ExportResult, Issue, Layout, LogEntry, Profile,
  SelfTestResult, SystemInfo, Template, TemplateSummary,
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
    throw new EngineError("engine_unreachable", `Engine not reachable: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (resp.error) throw new EngineError(resp.error.code, resp.error.message, resp.error.data);
  return resp.result as T;
}

export const api = {
  systemInfo: () => call<SystemInfo>("system.info"),
  dashboard: () => call<DashboardStats>("dashboard.stats"),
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
  },
  designer: {
    compile: (design: Design) => call<{ layout: Layout; issues: Issue[]; design: Design }>("designer.compile", { design }),
    preview: (design: Design, dpi: number) => call<{ png_base64: string; dpi: number; layout: Layout; issues: Issue[] }>("designer.preview", { design, dpi }),
    arrange: (design: Design, position: string) => call<{ design: Design; notes: string[] }>("designer.arrange", { design, position }),
    addBlock: (design: Design, block_type: string, attrs: Record<string, unknown> = {}) => call<Design>("designer.add_block", { design, block_type, attrs }),
    selfTest: (design: Design) => call<SelfTestResult>("designer.self_test", { design }),
  },
  sheets: {
    export: (p: { template_id: number; copies: number; numbered: boolean; out_path?: string; return_data?: boolean }) =>
      call<ExportResult>("sheets.export", p),
  },
  backup: {
    create: (dest_path?: string) => call<{ path: string; bytes: number }>("backup.create", dest_path ? { dest_path } : {}),
    list: () => call<BackupFile[]>("backup.list"),
    restore: (path: string) => call<{ restored: boolean }>("backup.restore", { path }),
  },
  logs: (limit = 50) => call<LogEntry[]>("logs.recent", { limit }),
};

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
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
