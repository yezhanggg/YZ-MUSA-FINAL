// The cottage shell in numbers: how tall its walls and ridge are, how much floor it has, and how much headroom a point
// on a level has under the roof. Shared by the lot link (height and floor area against the lot rules), the checks
// (ceiling height, loft headroom) and the templates (what fits in a loft). Pure, no THREE.
//
// Levels: stories 1 has level 0; stories 2 has levels 0 and 1 with flat ceilings; stories 1.5 has level 0 and a loft
// (level 1) under the roof, with knee walls KNEE_M tall on the eave sides.
// Roof (the same as three/roofMesh.ts draws it): ridgeAxis 'x' runs the ridge along plan x, so the slopes fall toward
// y = 0 and y = d (span = d). A shed roof is HIGH at span coordinate 0 (y = 0 for 'x', x = 0 for 'y', the back) and
// falls to the other side. A hip roof ignores ridgeAxis: its ridge runs along the long side (span = min(w, d)). Heights are from the level-0
// floor; the lot rules measure from grade, and the cottage's floor sits a plinth above grade (render/cottageMesh
// PLINTH_FT). lotLink adds that plinth when it compares a height with the lot.
import type { Footprint, Vec2 } from '../model';

/** Loft knee wall height above the loft floor, metres (3.5 ft). */
export const KNEE_M = 1.07;
/** IRC R305.1: a habitable room's ceiling, metres (7 ft). */
export const CEILING_MIN_M = 7 * 0.3048;
/** IRC R304.3 / R305.1 exception: floor under a sloped ceiling lower than this does not count, metres (5 ft). */
export const COUNTS_ABOVE_M = 5 * 0.3048;

const rad = (deg: number) => (deg * Math.PI) / 180;

/** Number of levels with a floor (1, or 2 for a loft or a second story). */
export const levelCount = (fp: Pick<Footprint, 'stories'>): number => (fp.stories === 1 ? 1 : 2);

/** Floor of a level above the level-0 floor, metres. */
export const levelFloorM = (fp: Pick<Footprint, 'ceiling' | 'floorDepth'>, level: number): number => level * (fp.ceiling + fp.floorDepth);

/** Top of the exterior walls (eave) above the level-0 floor, metres. */
export function wallTopM(fp: Pick<Footprint, 'stories' | 'ceiling' | 'floorDepth'>): number {
  if (fp.stories === 2) return 2 * fp.ceiling + fp.floorDepth;
  if (fp.stories === 1.5) return fp.ceiling + fp.floorDepth + KNEE_M;
  return fp.ceiling;
}

/** Does the ridge run along plan x? (Hip: along the long side, like three/roofMesh.ts.) */
const alongX = (fp: Pick<Footprint, 'w' | 'd' | 'roof'>) => (fp.roof.form === 'hip' ? fp.w >= fp.d : fp.roof.ridgeAxis === 'x');
/** The roof's run across the slopes, metres. */
const spanOf = (fp: Pick<Footprint, 'w' | 'd' | 'roof'>) => (alongX(fp) ? fp.d : fp.w);

/** Rise of the roof from the eave to the ridge (or the high side of a shed), metres. */
export function roofRiseM(fp: Pick<Footprint, 'w' | 'd' | 'roof'>): number {
  const t = Math.tan(rad(Math.min(75, Math.max(0, fp.roof.pitchDeg))));
  switch (fp.roof.form) {
    case 'flat':
      return 0;
    case 'shed':
      return spanOf(fp) * t;
    default:
      return (spanOf(fp) / 2) * t;
  }
}

/** Ridge (highest point of the roof) above the level-0 floor, metres. */
export const ridgeM = (fp: Footprint): number => wallTopM(fp) + roofRiseM(fp);

/** The pitch that puts the ridge `rise` metres above the eave, degrees. */
export function pitchForRise(fp: Pick<Footprint, 'w' | 'd' | 'roof'>, rise: number): number {
  const run = fp.roof.form === 'shed' ? spanOf(fp) : spanOf(fp) / 2;
  if (fp.roof.form === 'flat' || run <= 0) return 0;
  return (Math.atan(Math.max(0, rise) / run) * 180) / Math.PI;
}

/** True when the level sits under the roof slopes (a loft), not under a flat ceiling. */
export const isLoft = (fp: Pick<Footprint, 'stories'>, level: number) => fp.stories === 1.5 && level === 1;

/**
 * Headroom over a plan point on a level, metres: the flat ceiling on a full level; on a loft, the knee wall plus the
 * roof's rise from the nearest eave side (a hip roof also falls toward its ends), capped at the ridge.
 */
export function headroomAt(fp: Footprint, level: number, p: Vec2): number {
  if (!isLoft(fp, level)) return fp.ceiling;
  const t = Math.tan(rad(Math.min(75, Math.max(0, fp.roof.pitchDeg))));
  const ax = alongX(fp);
  const along = ax ? p.y : p.x;
  const span = spanOf(fp);
  let s: number;
  switch (fp.roof.form) {
    case 'flat':
      return KNEE_M;
    case 'shed':
      // Low eave at the far side (span), high at 0.
      s = Math.min(span, Math.max(0, span - along));
      break;
    case 'hip': {
      const ends = ax ? Math.min(p.x, fp.w - p.x) : Math.min(p.y, fp.d - p.y);
      s = Math.max(0, Math.min(along, span - along, ends));
      break;
    }
    default:
      s = Math.max(0, Math.min(along, span - along));
  }
  return KNEE_M + s * t;
}

/** Floor area of each level, metres²: gross (outer faces); a loft counts only where the headroom is 5 ft or more. */
export function floorAreasM2(fp: Footprint): number[] {
  const full = fp.w * fp.d;
  if (fp.stories === 1) return [full];
  if (fp.stories === 2) return [full, full];
  const span = spanOf(fp);
  const along = alongX(fp) ? fp.w : fp.d;
  const tan = Math.tan(rad(Math.min(75, Math.max(0, fp.roof.pitchDeg))));
  const s5 = tan > 0 ? Math.max(0, (COUNTS_ABOVE_M - KNEE_M) / tan) : Infinity;
  switch (fp.roof.form) {
    case 'flat':
      return [full, KNEE_M >= COUNTS_ABOVE_M ? full : 0];
    case 'shed':
      return [full, along * Math.max(0, span - s5)];
    case 'gable':
      return [full, along * Math.max(0, span - 2 * s5)];
    default: {
      // Hip: sample the plan finely.
      const n = 160;
      let count = 0;
      for (let i = 0; i < n; i++) {
        for (let j = 0; j < n; j++) {
          if (headroomAt(fp, 1, { x: ((i + 0.5) / n) * fp.w, y: ((j + 0.5) / n) * fp.d }) >= COUNTS_ABOVE_M) count++;
        }
      }
      return [full, (full * count) / (n * n)];
    }
  }
}

export const floorAreaM2 = (fp: Footprint): number => floorAreasM2(fp).reduce((s, a) => s + a, 0);
