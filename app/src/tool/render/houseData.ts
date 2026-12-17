// What the house generator (houseGen.ts) is given for a set of footprints: the assessor look and LiDAR roof by
// building key, each lot's street side, and the aerial photo's roof colour. Free of React (the Blender spec export,
// tools/blender/house_specs.mts, uses it in node).
import * as THREE from 'three';
import type { LotRecord } from '../../lib/lot/types';
import { roofColour, type Footprint } from './buildings';
import type { Frame, P2 } from './ground';
import type { HouseInput, LotContext } from './houseGen';
import { lookOfKey, lotOfKey, type Look } from './look';
import { roofOfKey, type Roof } from './roofs';

export interface HouseData {
  looks: ReadonlyMap<string, Look>;
  roofs: ReadonlyMap<string, Roof>;
  lots: ReadonlyMap<string, LotContext>;
}

export const NO_HOUSE_DATA: HouseData = { looks: new Map(), roofs: new Map(), lots: new Map() };

/** A lot's street side and middle in plan metres (front lot lines from its edges). */
export function lotContext(l: LotRecord, f: Frame): LotContext | null {
  const g = l.lot.polygon;
  const ring = (g?.type === 'Polygon' ? g.coordinates[0] : g?.coordinates?.[0]?.[0]) as number[][] | undefined;
  if (!ring?.length) return null;
  const pts = ring.map((p) => f.toLocal(p));
  const inside: P2 = [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];
  const front: [P2, P2][] = [];
  for (const e of l.lot.edges ?? []) {
    if (e.role !== 'front' || !e.line?.coordinates?.length) continue;
    const c = e.line.coordinates.map((p) => f.toLocal(p as number[]));
    for (let i = 0; i + 1 < c.length; i++) front.push([c[i], c[i + 1]]);
  }
  return { front, inside, alley: !!l.lot.alley };
}

export function lotContexts(lots: LotRecord[], f: Frame, ids: Set<string>): Map<string, LotContext> {
  const out = new Map<string, LotContext>();
  for (const l of lots) {
    if (!ids.has(l.lot.id) || out.has(l.lot.id)) continue;
    const c = lotContext(l, f);
    if (c) out.set(l.lot.id, c);
  }
  return out;
}

/** House inputs for footprints. `sample` reads the aerial photo (sRGB 0..1) for the roof tint. */
export function houseInputs(fps: Footprint[], data: HouseData, sample?: ((x: number, y: number) => [number, number, number] | null) | null): HouseInput[] {
  const c = new THREE.Color();
  return fps.map((fp) => {
    const lot = lotOfKey(fp.key);
    let photo: [number, number, number] | null = null;
    if (sample) {
      const [r, g, b] = roofColour(fp.rings[0], sample);
      c.setRGB(r, g, b);
      const s = { r: 0, g: 0, b: 0 };
      c.getRGB(s, THREE.SRGBColorSpace);
      photo = [s.r, s.g, s.b];
    }
    // A look record describes the lot's main dwelling; garages and sheds take only its walls.
    const look = lookOfKey(data.looks, fp.key);
    const isMain = !fp.role || fp.role === 'main';
    return {
      fp,
      look: look ? (isMain ? look : { wall: look.wall === 'masonry_frame' ? 'frame' : look.wall, year: look.year }) : undefined,
      roof: roofOfKey(data.roofs, fp.key),
      lot: lot ? data.lots.get(lot) : undefined,
      photo,
    };
  });
}

