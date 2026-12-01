import { useCallback, useRef, useState } from "react";

/** Undo/redo history for an immutable document. */
export function useHistory<T>(initial: T, limit = 100) {
  const [state, setState] = useState({ past: [] as T[], present: initial, future: [] as T[] });
  const ref = useRef(state);
  ref.current = state;

  const set = useCallback(
    (next: T | ((prev: T) => T)) => {
      setState((s) => {
        const value = typeof next === "function" ? (next as (p: T) => T)(s.present) : next;
        if (value === s.present) return s;
        return { past: [...s.past, s.present].slice(-limit), present: value, future: [] };
      });
    },
    [limit],
  );
  /** Replace the current value without an undo step (server-side enrichment). */
  const replace = useCallback((fn: (prev: T) => T) => setState((s) => ({ ...s, present: fn(s.present) })), []);
  const reset = useCallback((value: T) => setState({ past: [], present: value, future: [] }), []);
  const undo = useCallback(() => {
    setState((s) => (s.past.length ? { past: s.past.slice(0, -1), present: s.past[s.past.length - 1], future: [s.present, ...s.future] } : s));
  }, []);
  const redo = useCallback(() => {
    setState((s) => (s.future.length ? { past: [...s.past, s.present], present: s.future[0], future: s.future.slice(1) } : s));
  }, []);
  return {
    value: state.present, set, replace, reset, undo, redo,
    canUndo: state.past.length > 0, canRedo: state.future.length > 0,
  };
}
