// In-app updates (GitHub Releases), see engine/uniomr/services/updates.py.
import { useEffect, useState } from "react";
import { call, isTauri } from "./engine";
import changelog from "../../../CHANGELOG.md?raw";

/** Notes for a version from the CHANGELOG.md bundled with the app (used for
 * releases published before their notes were attached on GitHub). */
export function bundledNotes(version: string): string {
  const lines = changelog.split("\n");
  const start = lines.findIndex((l) => l.trim() === `## v${version}`);
  if (start < 0) return "";
  const end = lines.findIndex((l, i) => i > start && l.startsWith("## "));
  return lines.slice(start + 1, end < 0 ? undefined : end).join("\n").trim();
}

export interface ReleaseInfo {
  version: string; name: string; date: string | null; notes: string; url: string; newer: boolean; current: boolean;
  installer: { name: string; size: number | null; url: string; sha_url: string | null } | null;
}
export interface UpdateCheck { current: string; latest: string | null; update_available: boolean; releases: ReleaseInfo[]; source?: "api" | "feed"; releases_page?: string }
export const RELEASES_PAGE = "https://github.com/iraqi-man1/UniOMR-releases/releases";

/** Open one of UniOMR's GitHub pages in the system browser. */
export async function openProjectPage(url: string) {
  if (isTauri()) {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("open_project_page", { url });
  } else {
    window.open(url, "_blank", "noopener");
  }
}
export interface DownloadState { state: "idle" | "downloading" | "verifying" | "ready" | "failed"; version?: string; received?: number; total?: number; path?: string | null; error?: string | null }

export const updatesApi = {
  check: (force = false) => call<UpdateCheck>("updates.check", { force }),
  download: (version: string) => call<DownloadState>("updates.download", { version }),
  status: () => call<DownloadState>("updates.status"),
  /** Desktop app only: run the verified installer and close UniOMR. */
  install: async (fileName: string) => {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("install_update", { fileName });
  },
  canInstall: isTauri,
};

const AUTO_KEY = "uniomr.updates.auto";
const LAST_KEY = "uniomr.updates.last";
const FOUND_KEY = "uniomr.updates.found";

function read(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function write(key: string, v: string | null) {
  try { if (v === null) localStorage.removeItem(key); else localStorage.setItem(key, v); } catch { /* storage unavailable */ }
}

export const autoCheckEnabled = () => read(AUTO_KEY) !== "0";
export const setAutoCheck = (on: boolean) => write(AUTO_KEY, on ? "1" : "0");
export function rememberCheck(r: UpdateCheck) {
  write(LAST_KEY, String(Date.now()));
  write(FOUND_KEY, r.update_available ? r.latest : null);
  window.dispatchEvent(new Event("uniomr-updates"));
}

/** Newer version found by the background check (checked at most every 6 hours). */
export function useAvailableUpdate(): string | null {
  const [found, setFound] = useState<string | null>(() => read(FOUND_KEY));
  useEffect(() => {
    const sync = () => setFound(read(FOUND_KEY));
    window.addEventListener("uniomr-updates", sync);
    const last = Number(read(LAST_KEY) || 0);
    if (autoCheckEnabled() && Date.now() - last > 6 * 3600 * 1000) {
      const h = setTimeout(() => updatesApi.check().then(rememberCheck).catch(() => {}), 4000);
      return () => { clearTimeout(h); window.removeEventListener("uniomr-updates", sync); };
    }
    return () => window.removeEventListener("uniomr-updates", sync);
  }, []);
  // A stale "found" entry for the version now installed is not an update.
  return found && found !== __APP_VERSION__ ? found : null;
}
