// The yard's own UI state (not the design: that is doc.site in the design store). Whether the yard is shown, whether
// the views frame the whole lot, the yard tool, what is selected, and the lot the studio was opened from.
import { create } from 'zustand';
import type { Id } from '../model';
import type { FenceStyle, SurfaceKind } from './model';

export type SiteTool = 'select' | SurfaceKind | 'fence' | 'plant' | 'deckDoor';

export interface SiteUiState {
  /** Draw the yard in 3D and plan (the "Site" toggle). */
  show: boolean;
  /** Frame the whole lot (true) or the cottage (false). */
  whole: boolean;
  tool: SiteTool;
  /** Catalog id the plant tool drops. */
  plant: string;
  fence: FenceStyle;
  selection: Id | null;
  hover: Id | null;
  /** Bumped to ask the 3D layer to frame again (the Site button pressed twice frames again). */
  frameTick: number;
  set(p: Partial<Omit<SiteUiState, 'set' | 'select' | 'setTool' | 'toggleWhole'>>): void;
  select(id: Id | null): void;
  setTool(t: SiteTool): void;
  toggleWhole(on?: boolean): void;
}

export const useSiteUi = create<SiteUiState>((set) => ({
  show: true,
  whole: false,
  tool: 'select',
  plant: 'site.shrub',
  fence: 'privacy',
  selection: null,
  hover: null,
  frameTick: 0,
  set: (p) => set(p),
  select: (selection) => set({ selection }),
  setTool: (tool) => set({ tool }),
  toggleWhole: (on) => set((s) => ({ whole: on ?? !s.whole, show: true, frameTick: s.frameTick + 1 })),
}));
