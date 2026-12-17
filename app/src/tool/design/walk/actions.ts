// Entering and leaving the walkthrough / tour. While either is on, walls are full height (no cut-away), blueprint
// callouts sit on the floor (no explode) and the scene shows the walker's level; all three come back afterwards.
import { useDesign, type CameraMode } from '../store';
import type { Id } from '../model';
import { doorsOf } from './space';
import { buildTour } from './tourPath';
import { leavesOpen, tourClock, useWalk } from './walkStore';

let depth = 0;
let saved: { cutaway: number | null; explode: boolean; level: number } | null = null;

/** Call on mount of anything immersive (walk controls, tour camera); returns the matching leave(). */
export function enterImmersive(): () => void {
  const d = useDesign.getState();
  if (depth++ === 0) {
    saved = { cutaway: d.cutaway, explode: d.explode, level: d.level };
    if (d.cutaway !== null) d.setCutaway(null);
    if (d.explode) d.setExplode(false);
  }
  let left = false;
  return () => {
    if (left) return;
    left = true;
    if (--depth === 0 && saved) {
      const s = useDesign.getState();
      if (s.cutaway !== saved.cutaway) s.setCutaway(saved.cutaway);
      if (s.explode !== saved.explode) s.setExplode(saved.explode);
      if (s.level !== saved.level) s.setLevel(saved.level);
      saved = null;
    }
  };
}

/** Where the walker was, so coming back from a tour started in walk mode carries on from there. */
export const walkerMemo: { docId: string | null; x: number; y: number; level: number; yaw: number; pitch: number; stairId: Id | null } = {
  docId: null,
  x: 0,
  y: 0,
  level: 0,
  yaw: 0,
  pitch: 0,
  stairId: null,
};

let before: { camera: CameraMode; doors: Record<Id, number> } | null = null;

/** Build the fly-through for the current doc/level and start playing it. Returns false if there is nothing to tour. */
export function startTour(): boolean {
  const d = useDesign.getState();
  const tour = buildTour(d.doc, { level: d.camera === 'walk' ? useWalk.getState().level : d.level, leaves: leavesOpen });
  if (!tour) {
    useWalk.setState({ error: 'Add a room or a door first: there is nowhere to tour yet.' });
    return false;
  }
  const w = useWalk.getState();
  if (!(w.tourOn && before)) before = { camera: d.camera, doors: { ...w.doorTarget } };
  // every door on the route open, so the camera never passes through a shut leaf
  const open: Record<Id, number> = { ...w.doorTarget };
  for (const door of doorsOf(d.doc, tour.level)) open[door.id] = 1;
  tourClock.t = 0;
  tourClock.playing = true;
  useWalk.setState({ tourOn: true, tour, tourT: 0, tourPlaying: true, doorTarget: open, error: null });
  if (d.camera !== 'walk') d.setCamera('walk');
  return true;
}

/** Build the route again with the door leaves as the 3D view draws them (once they are known), keeping the time. */
export function refreshTour() {
  const w = useWalk.getState();
  if (!w.tour) return;
  const t = buildTour(useDesign.getState().doc, { level: w.tour.level, leaves: leavesOpen });
  if (t) useWalk.setState({ tour: t });
}

/** Leave the tour. `keepCamera`: the camera mode already changed (Esc), do not put it back. */
export function stopTour(opts: { keepCamera?: boolean } = {}) {
  const w = useWalk.getState();
  if (!w.tourOn) return;
  tourClock.playing = false;
  const back = before;
  before = null;
  useWalk.setState({ tourOn: false, tourPlaying: false, rec: null, doorTarget: back?.doors ?? w.doorTarget });
  if (!opts.keepCamera && back) {
    const d = useDesign.getState();
    if (d.camera !== back.camera) d.setCamera(back.camera);
  }
}

/** Leave walk mode for the axon view. */
export function exitWalk() {
  stopTour({ keepCamera: true });
  walkerMemo.docId = null;
  const d = useDesign.getState();
  if (d.camera === 'walk') d.setCamera('axon');
}
