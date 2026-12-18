// Autosave: every settled change is written to the browser (saved.ts, a thin adapter over core's persist.ts),
// and the status bar's light says so. Nothing is saved until the first change, so opening and closing a blank
// design leaves no clutter on the start screen.
import { useEffect, useRef } from 'react';
import type { DesignDoc } from '../model';
import { useDesign } from '../store';
import { saveDoc } from './saved';
import { useStudio } from './shell';

/** Write now (Cmd-S, close). Returns false when the browser refused. */
export async function saveNow(doc = useDesign.getState().doc): Promise<boolean> {
  const set = useStudio.getState().set;
  // At once (the start screen reads it as soon as the studio closes). One write: saved.ts goes through persist.ts
  // (its slots, its refusal of a broken footprint), so there is no second, core-only copy to drift.
  const ok = saveDoc(doc);
  set({ save: ok ? { state: 'saved', at: Date.now() } : { state: 'error', at: useStudio.getState().save.at } });
  return ok;
}

export function useAutosave(ms = 700) {
  const first = useRef<DesignDoc | null>(null);
  useEffect(() => {
    first.current = useDesign.getState().doc;
    useStudio.getState().set({ save: { state: 'idle', at: null } });
    let t: ReturnType<typeof setTimeout> | undefined;
    const unsub = useDesign.subscribe((s, prev) => {
      // A change, or the end of a drag (commit leaves the doc as it was during the drag).
      if (s.doc === prev.doc && !(prev.pending && !s.pending)) return;
      // A freshly loaded design (open, import) is "as saved" until it changes. (Undoing back to it is a change
      // from what was saved, so that is written: future is not empty then.)
      if (s.past.length === 0 && s.future.length === 0) {
        first.current = s.doc;
        return;
      }
      if (s.pending) return;
      clearTimeout(t);
      useStudio.getState().set({ save: { state: 'saving', at: useStudio.getState().save.at } });
      t = setTimeout(() => void saveNow(useDesign.getState().doc), ms);
    });
    return () => {
      unsub();
      clearTimeout(t);
      // Closing with a change still waiting: write it now.
      const s = useDesign.getState();
      if (s.past.length || s.future.length) void saveNow(s.doc);
    };
  }, [ms]);
}
