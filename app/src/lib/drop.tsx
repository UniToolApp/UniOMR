import { useCallback, useEffect, useRef, useState } from "react";
import { fileToBase64, isTauri } from "./engine";

export type DroppedFile = { path: string } | { name: string; data_base64: string };
type Zone = { el: HTMLElement; accept: string[]; onFiles: (f: DroppedFile[]) => void; setOver: (v: boolean) => void };
const zones = new Map<number, Zone>();
let nextId = 1;
let tauriListening = false;
const ext = (n: string) => n.slice(n.lastIndexOf(".") + 1).toLowerCase();

/** In the desktop app the window receives dropped files with their paths
 *  (the browser's own drop events carry no path): find the zone under the
 *  cursor and hand the files to it. */
function listenTauri() {
  if (tauriListening || !isTauri()) return;
  tauriListening = true;
  void import("@tauri-apps/api/webview").then(({ getCurrentWebview }) => {
    let hovered: Zone | undefined;
    const zoneAt = (x: number, y: number) => {
      const r = window.devicePixelRatio || 1;
      const el = document.elementFromPoint(x / r, y / r);
      for (const z of zones.values()) if (el && z.el.contains(el)) return z;
      return undefined;
    };
    void getCurrentWebview().onDragDropEvent((e) => {
      const p = e.payload;
      if (p.type === "leave") { hovered?.setOver(false); hovered = undefined; return; }
      const z = zoneAt(p.position.x, p.position.y);
      if (z !== hovered) { hovered?.setOver(false); z?.setOver(true); hovered = z; }
      if (p.type === "drop") {
        z?.setOver(false);
        hovered = undefined;
        if (!z) return;
        const files = p.paths.filter((f) => z.accept.includes(ext(f))).map((path) => ({ path }));
        if (files.length) z.onFiles(files);
      }
    });
  });
}

/** Make an element a drop target for files of the given extensions.
 *  Returns a ref for the element and whether files are being dragged over it. */
export function useDropZone<T extends HTMLElement>(accept: string[], onFiles: (files: DroppedFile[]) => void) {
  // A callback ref, so cards that appear later still become drop targets.
  const [el, setEl] = useState<T | null>(null);
  const ref = useCallback((node: T | null) => setEl(node), []);
  const [over, setOver] = useState(false);
  const cb = useRef(onFiles);
  cb.current = onFiles;
  useEffect(() => {
    if (!el) return;
    const id = nextId++;
    zones.set(id, { el, accept, onFiles: (f) => cb.current(f), setOver });
    listenTauri();
    // Browser (development / web mode): ordinary HTML drag and drop.
    const prevent = (e: DragEvent) => { if (e.dataTransfer?.types.includes("Files")) { e.preventDefault(); setOver(true); } };
    const leave = (e: DragEvent) => { if (!el.contains(e.relatedTarget as Node)) setOver(false); };
    const drop = async (e: DragEvent) => {
      e.preventDefault();
      setOver(false);
      if (isTauri()) return; // handled by the window event (with paths)
      const fs = [...(e.dataTransfer?.files ?? [])].filter((f) => accept.includes(ext(f.name)));
      if (fs.length) cb.current(await Promise.all(fs.map(async (f) => ({ name: f.name, data_base64: await fileToBase64(f) }))));
    };
    el.addEventListener("dragover", prevent);
    el.addEventListener("dragenter", prevent);
    el.addEventListener("dragleave", leave);
    el.addEventListener("drop", drop);
    return () => {
      zones.delete(id);
      el.removeEventListener("dragover", prevent);
      el.removeEventListener("dragenter", prevent);
      el.removeEventListener("dragleave", leave);
      el.removeEventListener("drop", drop);
    };
  }, [el, accept.join(",")]);
  return { ref, over };
}

/** Overlay shown on a card while files are dragged over it. */
export function DropHint({ over, label }: { over: boolean; label: string }) {
  if (!over) return null;
  return (
    <div className="u-fade pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-[inherit] border-2 border-dashed border-accent bg-accent-soft/85 text-[14px] font-semibold text-accent-strong backdrop-blur-[1px]">
      {label}
    </div>
  );
}
