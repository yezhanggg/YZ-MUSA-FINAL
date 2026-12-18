// Walkthrough + tour state shared by the in-canvas parts (WalkControls, Tour camera, door leaves) and the DOM
// overlay (hint, joystick, tour bar). Fast-changing numbers (door swing amounts, joystick, tour clock) live in plain
// module objects that the frame loop reads; the store only holds what the UI shows, updated a few times a second.
import { create } from 'zustand';
import type { Id, Vec2 } from '../model';
import type { LeafOverride } from './space';
import type { Tour } from './tourPath';

/** Door open amounts 0..1, eased every frame toward `doorTarget`. */
export const doorAmount = new Map<Id, number>();
/** Joystick vector from the overlay, x right, y down (screen), length ≤ 1. */
export const joy = { x: 0, y: 0 };
/** Door leaves as the 3D scene draws them (plan segments hinge → tip): where they are now, and fully open. */
export const sceneLeaves = { now: new Map<Id, [Vec2, Vec2][]>(), open: new Map<Id, [Vec2, Vec2][]>() };
/** Collisions and picking: the drawn leaf where there is one, the doc's otherwise. */
export const leavesNow: LeafOverride = (id) => sceneLeaves.now.get(id) ?? null;
/** Touring: every door fully open, as drawn. */
export const leavesOpen: LeafOverride = (id) => sceneLeaves.open.get(id) ?? null;
/** The tour clock: the frame loop advances it; the UI reads `useWalk().tourT` (throttled). */
export const tourClock = { t: 0, playing: false };

export type RecPhase = 'prep' | 'recording' | 'saving';
export interface RecState {
  phase: RecPhase;
  progress: number;
  mime: string;
  /** Set when the file is ready; the overlay offers it again in case the automatic download was blocked. */
  url?: string;
  fileName?: string;
}

export interface WalkUi {
  /** Doors' open targets (missing = shut). */
  doorTarget: Record<Id, number>;
  /** Walk mode: mouse captured (pointer lock) / touch controls showing / the person's level. */
  locked: boolean;
  touch: boolean;
  level: number;
  /** A door within reach under the crosshair (for the "E to open" hint). */
  aimDoor: Id | null;

  tourOn: boolean;
  tour: Tour | null;
  tourPlaying: boolean;
  tourT: number;
  rec: RecState | null;
  /** Last recording, kept so it can be downloaded again. */
  lastVideo: { url: string; fileName: string; mime: string; bytes: number } | null;
  error: string | null;

  setDoor(id: Id, open: number): void;
  toggleDoor(id: Id): void;
  setAllDoors(open: number, ids?: Id[]): void;
  set(p: Partial<WalkUi>): void;
}

export const useWalk = create<WalkUi>((set, get) => ({
  doorTarget: {},
  locked: false,
  touch: false,
  level: 0,
  aimDoor: null,
  tourOn: false,
  tour: null,
  tourPlaying: false,
  tourT: 0,
  rec: null,
  lastVideo: null,
  error: null,

  setDoor: (id, open) => set((s) => ({ doorTarget: { ...s.doorTarget, [id]: open } })),
  toggleDoor: (id) => {
    const cur = get().doorTarget[id] ?? 0;
    set((s) => ({ doorTarget: { ...s.doorTarget, [id]: cur > 0.5 ? 0 : 1 } }));
  },
  setAllDoors: (open, ids) =>
    set((s) => {
      const next: Record<Id, number> = { ...s.doorTarget };
      for (const id of ids ?? Object.keys(next)) next[id] = open;
      return { doorTarget: next };
    }),
  set: (p) => set(p),
}));

/** Current eased open amount of a door (what collisions and picking use). */
export const openOf = (id: Id) => doorAmount.get(id) ?? 0;

export function seekTour(t: number) {
  const tour = useWalk.getState().tour;
  if (!tour) return;
  tourClock.t = Math.max(0, Math.min(tour.duration, t));
  useWalk.setState({ tourT: tourClock.t });
}

export function playTour(on: boolean) {
  const s = useWalk.getState();
  if (!s.tour) return;
  if (on && tourClock.t >= s.tour.duration - 1e-3) tourClock.t = 0;
  tourClock.playing = on;
  useWalk.setState({ tourPlaying: on, tourT: tourClock.t });
}
