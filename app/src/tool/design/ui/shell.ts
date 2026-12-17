// The studio shell's own state (not the design: that is design/store.ts). Whether the studio is open and from
// where, which side panels and menus are open, the split between plan and 3D, the autosave light and a toast.
import { create } from 'zustand';
import type { LotRecord } from '../../../lib/lot/types';
import type { LotResult } from '../../test/useLotResult';

export type Panel = 'templates' | 'ai' | 'import' | 'export' | 'help' | null;
/** A full-screen sheet over the studio (Export: the drawing set, the presentation board). */
export type Overlay = 'sheets' | 'board' | null;

/** The lot the design came from (opened from Test Site): the rules lane reads it for live "still fits" checks. */
export interface LotCtx {
  record: LotRecord;
  r: LotResult;
  address: string;
}

export interface SaveLight {
  state: 'idle' | 'saving' | 'saved' | 'error';
  at: number | null;
}

interface StudioState {
  open: boolean;
  origin: 'page' | 'lot';
  lot: LotCtx | null;
  panel: Panel;
  overlay: Overlay;
  catalogOpen: boolean;
  inspectorOpen: boolean;
  /** Plan's share of the centre in Split (0.25 to 0.75). */
  split: number;
  save: SaveLight;
  toast: string | null;
  /** Phone: the catalog sheet is up. */
  sheet: boolean;
  /** Run the accessible-unit checks too (on with the accessible layout, or by hand in the inspector). */
  accessible: boolean;
  /** Opened from a lot: the plan pane shows the yard (site plan) and the inspector the yard panel. */
  yard: boolean;
  set(p: Partial<Omit<StudioState, 'set' | 'say' | 'openStudio' | 'closeStudio'>>): void;
  say(msg: string): void;
  openStudio(o: { origin: 'page' | 'lot'; lot?: LotCtx | null }): void;
  closeStudio(): void;
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;

export const useStudio = create<StudioState>((set) => ({
  open: false,
  origin: 'page',
  lot: null,
  panel: null,
  overlay: null,
  catalogOpen: true,
  inspectorOpen: true,
  split: 0.5,
  save: { state: 'idle', at: null },
  toast: null,
  sheet: false,
  accessible: false,
  yard: false,
  set: (p) => set(p),
  say: (toast) => {
    clearTimeout(toastTimer);
    set({ toast });
    toastTimer = setTimeout(() => set({ toast: null }), 3200);
  },
  openStudio: ({ origin, lot = null }) => {
    rememberLotStudio(origin === 'lot' ? (lot?.record.lot.id ?? null) : null);
    set({ open: true, origin, lot, panel: null, overlay: null, sheet: false, yard: false });
  },
  closeStudio: () => {
    rememberLotStudio(null);
    set({ open: false, panel: null, overlay: null, sheet: false });
  },
}));

/** This tab's lot whose studio was open (sessionStorage), so a reload of the lot page opens it again. */
const LOT_OPEN_KEY = 'bh.design.lotStudioOpen';
function rememberLotStudio(lotId: string | null) {
  try {
    if (lotId) sessionStorage.setItem(LOT_OPEN_KEY, lotId);
    else sessionStorage.removeItem(LOT_OPEN_KEY);
  } catch {
    /* no storage: nothing to remember */
  }
}
/** The lot whose studio was open in this tab when the page was left (null if none). */
export function lotStudioWasOpen(): string | null {
  try {
    return sessionStorage.getItem(LOT_OPEN_KEY);
  } catch {
    return null;
  }
}
