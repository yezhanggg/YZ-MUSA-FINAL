// Buildings of other lots that stand next to a lot. A lot record holds only its own buildings, but a backyard unit
// must also keep clear of the neighbors' walls: parcel lines and building outlines come from different surveys, so a
// neighbor's house or garage often reaches a few feet over the line into the yard the pipeline left open
// (1404 Belasco Ave, Pittsburgh: the house next door sits 3.8 ft into the lot). The loader links each lot of a tract to
// the other lots' buildings near it. Kept beside the record (not on it), so the record keeps its schema shape.
import type { AreaGeom, LotRecord } from './types.js';

/** How far past the lot outline a neighbor's building still counts, ft. More than any setback plus the gap kept. */
export const NEAR_REACH_FT = 40;

const NEAR = new WeakMap<LotRecord, AreaGeom[]>();

/** Other lots' building outlines near this lot (lon / lat), as linked by attachNearBuildings. Empty when not linked. */
export const nearBuildings = (lot: LotRecord): AreaGeom[] => NEAR.get(lot) ?? [];

/** Link a lot to buildings next to it by hand (tests, or a caller that has them from elsewhere). */
export function setNearBuildings(lot: LotRecord, geoms: AreaGeom[]): void {
  NEAR.set(lot, geoms);
}

type Box = [number, number, number, number];

function boxOf(g: AreaGeom | undefined): Box | null {
  const polys = !g?.coordinates ? [] : g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of polys) for (const c of p[0] ?? []) {
    x0 = Math.min(x0, c[0]); y0 = Math.min(y0, c[1]); x1 = Math.max(x1, c[0]); y1 = Math.max(y1, c[1]);
  }
  return x0 <= x1 ? [x0, y0, x1, y1] : null;
}

const CELL = 0.001; // degrees, about 100 m by 85 m in Pennsylvania

/**
 * Link every lot of a list (one tract) to the buildings of the other lots within NEAR_REACH_FT of its outline (by
 * bounding box, which is enough: the unit test measures the real distance). A lot at the edge of the tract does not
 * see the buildings of the tract next door. Left so on purpose (Dec 16, 2026): with every neighboring tract loaded
 * and linked, 2 of 1,081 lots in Pittsburgh 42003565200, 0 of 893 in 42003141300, 0 of 872 in Allentown 42077000101
 * and 47 of 1,350 in Philadelphia 42101030100 gained a building within reach, and no verdict changed (20 x 30 and
 * 16 x 24 ft, all three scenarios in Philadelphia). Tract lines mostly run down streets. Loading the 5 to 7 tracts
 * around took 1 to 11 s, and the app's tract outlines are too simplified to pick only the one a lot touches.
 */
export function attachNearBuildings(lots: LotRecord[]): void {
  const grid = new Map<string, { owner: LotRecord; geom: AreaGeom; box: Box }[]>();
  const key = (i: number, j: number) => `${i}:${j}`;
  for (const owner of lots) {
    for (const b of owner.buildings ?? []) {
      const box = boxOf(b.polygon);
      if (!box) continue;
      const item = { owner, geom: b.polygon, box };
      for (let i = Math.floor(box[0] / CELL); i <= Math.floor(box[2] / CELL); i++) {
        for (let j = Math.floor(box[1] / CELL); j <= Math.floor(box[3] / CELL); j++) {
          const k = key(i, j);
          const cell = grid.get(k);
          if (cell) cell.push(item);
          else grid.set(k, [item]);
        }
      }
    }
  }
  for (const lot of lots) {
    const lb = boxOf(lot.lot?.polygon);
    if (!lb) continue;
    const dy = (NEAR_REACH_FT * 0.3048) / 111_320;
    const dx = dy / Math.max(0.1, Math.cos((((lb[1] + lb[3]) / 2) * Math.PI) / 180));
    const q: Box = [lb[0] - dx, lb[1] - dy, lb[2] + dx, lb[3] + dy];
    const seen = new Set<AreaGeom>();
    const out: AreaGeom[] = [];
    for (let i = Math.floor(q[0] / CELL); i <= Math.floor(q[2] / CELL); i++) {
      for (let j = Math.floor(q[1] / CELL); j <= Math.floor(q[3] / CELL); j++) {
        for (const it of grid.get(key(i, j)) ?? []) {
          if (it.owner === lot || seen.has(it.geom)) continue;
          seen.add(it.geom);
          if (it.box[0] <= q[2] && it.box[2] >= q[0] && it.box[1] <= q[3] && it.box[3] >= q[1]) out.push(it.geom);
        }
      }
    }
    NEAR.set(lot, out);
  }
}
