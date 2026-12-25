// Studio keyboard shortcuts. Captured on window first so the page underneath never sees the studio's keys, but only
// the keys the shell handles are stopped (the views and the walkthrough keep the rest). Never while typing.
//   V select · W wall · D door · N window · M measure · R room · Del delete · Cmd-Z / Shift-Cmd-Z undo / redo
//   Cmd-D duplicate · Cmd-S save · arrows nudge 1" (Shift 1') · [ ] turn 15° (Shift 90°) · 1 2 3 Plan / 3D / Split
//   ? keys · Esc: close a menu, stop placing, cancel a drag, back to Select, clear the selection, then (pressed twice) close.
// The simple shell (opts.simple) keeps the edit keys (undo, redo, duplicate, delete, nudge, turn, Esc) and leaves out
// the keys for what it does not show: the drawing tools, Plan / 3D / Split, the side panels and the key list.
import { useEffect, useRef } from 'react';
import { useDesign, type Tool } from '../store';
import { deleteSelection, duplicateSelection, nudgeSelection, rotateSelection } from './actions';
import { saveNow } from './autosave';
import { useStudio } from './shell';
import { planTakesEscape } from '../plan/escape';

export const typing = (el: EventTarget | null) => el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName));

const TOOL_KEYS: Record<string, Tool> = { v: 'select', w: 'wall', d: 'door', n: 'window', m: 'measure', r: 'room' };
const INCH = 0.0254;
const FOOT = 0.3048;

export const SHORTCUT_GROUPS: { title: string; keys: [string, string][] }[] = [
  {
    title: 'Tools',
    keys: [
      ['V', 'Select'],
      ['W', 'Draw walls'],
      ['D', 'Doors'],
      ['N', 'Windows'],
      ['M', 'Measure'],
      ['R', 'Name rooms'],
    ],
  },
  {
    title: 'Edit',
    keys: [
      ['⌘ Z', 'Undo'],
      ['⇧ ⌘ Z', 'Redo'],
      ['⌘ D', 'Duplicate'],
      ['Del', 'Delete'],
      ['← ↑ → ↓', 'Nudge 1 in (⇧ 1 ft)'],
      ['[ ]', 'Turn 15° (⇧ 90°)'],
      ['X', 'Flip a door swing (⇧ hinge side)'],
      ['⌘ S', 'Save now'],
    ],
  },
  {
    title: 'Drawing',
    keys: [
      ['Enter', 'Finish a wall run'],
      ['Alt', 'Hold: no snapping'],
      ['⇧', 'Click: add to the selection'],
      ['Esc', 'Cancel, clear measurements, deselect; twice to close'],
    ],
  },
  {
    title: 'View',
    keys: [
      ['1 2 3', 'Plan, 3D, Split'],
      ['F', 'Fit the drawing (or the selection)'],
      ['Space', 'Hold and drag to pan'],
      ['⇧ C', 'Show or hide the catalog'],
      ['⇧ I', 'Show or hide the inspector'],
      ['?', 'These shortcuts'],
    ],
  },
];

/** Flat list (older callers). */
export const SHORTCUTS: [string, string][] = SHORTCUT_GROUPS.flatMap((g) => g.keys);

/** A second Esc within this long (ms) closes the studio. */
export const ESC_AGAIN_MS = 1800;

export function useStudioKeys(root: React.RefObject<HTMLElement | null>, close: () => void, opts: { phone: boolean; simple?: boolean }) {
  const live = useRef({ close, phone: opts.phone, simple: !!opts.simple });
  const escAt = useRef(0);
  live.current = { close, phone: opts.phone, simple: !!opts.simple };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const studio = useStudio.getState();
      const d = useDesign.getState();
      const stop = () => {
        e.preventDefault();
        e.stopPropagation();
      };

      if (e.key === 'Escape') {
        // A field takes its own Esc (puts the old value back and lets go of the focus).
        if (typing(e.target)) return;
        stop();
        if (studio.overlay) return studio.set({ overlay: null });
        if (studio.panel) return studio.set({ panel: null });
        if (studio.sheet) return studio.set({ sheet: false });
        if (d.placing) return d.setPlacing(null);
        if (d.pending) return d.cancel();
        if (d.camera === 'walk') return d.setCamera(live.current.simple ? 'orbit' : 'axon');
        if (planTakesEscape()) return;
        if (d.tool !== 'select') return d.setTool('select');
        if (d.selection.length) return d.select([]);
        // (the simple shell has nothing more to step back from either)
        // Nothing left to step back from: a second Esc soon after closes (the X always does). One stray Esc only says so.
        const now = performance.now();
        if (now - escAt.current < ESC_AGAIN_MS) {
          escAt.current = 0;
          return live.current.close();
        }
        escAt.current = now;
        return studio.say('Press Esc again to close the studio');
      }

      // Tab stays inside the studio.
      if (e.key === 'Tab' && root.current) {
        const els = [...root.current.querySelectorAll<HTMLElement>('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea, [tabindex]:not([tabindex="-1"])')].filter(
          (el) => el.offsetParent !== null || el === document.activeElement,
        );
        if (!els.length) return;
        const first = els[0], last = els[els.length - 1];
        const inside = root.current.contains(document.activeElement);
        if (e.shiftKey && (document.activeElement === first || !inside)) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && (document.activeElement === last || !inside)) {
          e.preventDefault();
          first.focus();
        }
        return;
      }

      if (typing(e.target)) return;
      // A full-screen sheet (drawing set, board) keeps its own keys.
      if (studio.overlay) return;
      const mod = e.metaKey || e.ctrlKey;
      const k = e.key.toLowerCase();

      if (mod && !e.altKey) {
        if (k === 'z') return stop(), e.shiftKey ? d.redo() : d.undo();
        if (k === 'y') return stop(), d.redo();
        if (k === 'd') return stop(), duplicateSelection();
        if (k === 's') return stop(), void saveNow().then((ok) => studio.say(ok ? 'Saved in this browser' : 'This browser would not save it'));
        return;
      }
      if (e.altKey || mod) return;

      // Walking: the walkthrough owns letters and arrows.
      if (d.camera === 'walk' && d.view !== 'plan') return;

      if (k === 'delete' || k === 'backspace') {
        if (!d.selection.length) return;
        return stop(), deleteSelection();
      }
      if (k.startsWith('arrow')) {
        if (!d.selection.length) return;
        const s = e.shiftKey ? FOOT : INCH;
        const [dx, dy] = k === 'arrowleft' ? [-s, 0] : k === 'arrowright' ? [s, 0] : k === 'arrowup' ? [0, -s] : [0, s];
        return stop(), nudgeSelection(dx, dy);
      }
      if (k === '[' || k === ']' || k === '{' || k === '}') {
        if (!d.selection.length) return;
        const step = ((e.shiftKey ? 90 : 15) * Math.PI) / 180;
        return stop(), rotateSelection(k === '[' || k === '{' ? -step : step);
      }
      if (live.current.simple) return;
      if (e.key === '?') return stop(), studio.set({ panel: studio.panel === 'help' ? null : 'help' });
      if (e.shiftKey && !live.current.phone && k === 'c') return stop(), studio.set({ catalogOpen: !studio.catalogOpen });
      if (e.shiftKey && !live.current.phone && k === 'i') return stop(), studio.set({ inspectorOpen: !studio.inspectorOpen });
      if (!live.current.phone && (k === '1' || k === '2' || k === '3')) return stop(), d.setView(k === '1' ? 'plan' : k === '2' ? '3d' : 'split');
      const tool = TOOL_KEYS[k];
      if (tool && !e.shiftKey) return stop(), d.setTool(tool);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [root]);
}
