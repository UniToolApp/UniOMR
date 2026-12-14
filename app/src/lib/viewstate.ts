import { useCallback, useEffect, useRef, useState } from "react";

const PREFIX = "uniomr.view.";

/** useState that remembers its value per key (e.g. per exam) across visits. */
export function useViewState<T>(key: string, init: T): [T, (v: T | ((p: T) => T)) => void] {
  const read = () => {
    try { const s = localStorage.getItem(PREFIX + key); return s == null ? init : (JSON.parse(s) as T); } catch { return init; }
  };
  const [v, setV] = useState<T>(read);
  const k = useRef(key);
  useEffect(() => { if (k.current !== key) { k.current = key; setV(read()); } }, [key]);
  const set = useCallback((x: T | ((p: T) => T)) => {
    setV((p) => {
      const n = typeof x === "function" ? (x as (p: T) => T)(p) : x;
      try { localStorage.setItem(PREFIX + k.current, JSON.stringify(n)); } catch { /* full */ }
      return n;
    });
  }, []);
  return [v, set];
}
