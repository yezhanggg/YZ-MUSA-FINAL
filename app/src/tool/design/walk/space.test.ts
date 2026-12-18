import { describe, expect, it } from 'vitest';
import { blankDoc, levelZ } from '../model';
import { sampleCottage, sampleTwoStorey } from './sampleDoc';
import {
  BODY_R,
  closestOnSeg,
  dist,
  doorsOf,
  frontDoor,
  itemPolys,
  leafSegments,
  nearestDoorAhead,
  overlaps,
  pickDoor,
  resolveMove,
  spawnPose,
  stairsOf,
  walkStep,
  wallCapsules,
  worldFor,
  type WalkState,
  type World,
} from './space';

const allOpen = () => 1;
const allShut = () => 0;
const wallOnly = (x: number): World => ({ caps: [{ a: { x, y: -10 }, b: { x, y: 10 }, r: 0.05, kind: 'wall', id: 'w' }], polys: [] });

describe('collision resolution', () => {
  it('stops at the wall face', () => {
    const p = resolveMove({ x: 0, y: 0 }, { x: 3, y: 0 }, BODY_R, wallOnly(1));
    expect(p.x).toBeCloseTo(1 - 0.05 - BODY_R, 3);
    expect(p.y).toBeCloseTo(0, 6);
  });

  it('slides along a wall when walking into it at an angle', () => {
    const p = resolveMove({ x: 0.6, y: 0 }, { x: 1, y: 1 }, BODY_R, wallOnly(1));
    expect(p.x).toBeCloseTo(1 - 0.05 - BODY_R, 3);
    expect(p.y).toBeGreaterThan(0.9); // the along-wall part of the move survives
  });

  it('never tunnels through a thin wall, however big the step', () => {
    for (const step of [0.5, 2, 10, 50]) {
      const p = resolveMove({ x: 0, y: 0 }, { x: step, y: 0.3 }, BODY_R, wallOnly(1));
      expect(p.x).toBeLessThan(1);
    }
  });

  it('walks through an open doorway but not through a shut door', () => {
    const doc = sampleCottage();
    const door = doorsOf(doc, 0).find((d) => d.id === 'door-bed1')!;
    const start = { x: door.c.x, y: door.c.y + 1 }; // living side (front)
    const through = { x: 0, y: -2 };
    const open = resolveMove(start, through, BODY_R, worldFor(doc, 0, allOpen));
    expect(open.y).toBeLessThan(door.c.y - 0.5); // made it into the bedroom
    const shut = resolveMove(start, through, BODY_R, worldFor(doc, 0, allShut));
    expect(shut.y).toBeGreaterThan(door.c.y); // stopped by the leaf
  });

  it('bumps into tall furniture but walks over rugs', () => {
    const doc = sampleCottage();
    const polys = itemPolys(doc, 0).map((p) => p.id);
    expect(polys).toContain('sofa');
    expect(polys).toContain('island');
    expect(polys).not.toContain('rug');
    expect(polys).not.toContain('art'); // on the wall at 1.3 m
    const island = doc.items.find((i) => i.id === 'island')!;
    const p = resolveMove({ x: island.pos.x - 2, y: island.pos.y }, { x: 2, y: 0 }, BODY_R, worldFor(doc, 0, allOpen));
    expect(island.pos.x - p.x).toBeGreaterThanOrEqual(island.size.d / 2 + BODY_R - 1e-3);
  });

  it('pushes a person standing inside a box back out', () => {
    const world: World = { caps: [], polys: [{ id: 'b', pts: [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 1 }, { x: 0, y: 1 }] }] };
    const p = resolveMove({ x: 1, y: 0.2 }, { x: 0, y: 0 }, BODY_R, world);
    expect(overlaps(p, BODY_R - 0.01, world)).toBe(false);
  });
});

describe('walls and doors', () => {
  it('cuts gaps for doors, keeps windows solid', () => {
    const doc = sampleCottage();
    const caps = wallCapsules(doc, 0);
    const front = caps.filter((c) => c.id === 'ext-front');
    expect(front).toHaveLength(2); // one door → two pieces (windows do not cut)
    const door = doorsOf(doc, 0).find((d) => d.id === 'door-front')!;
    for (const c of caps) expect(dist(door.c, closestOnSeg(door.c, c.a, c.b).q) - c.r).toBeGreaterThan(door.width / 2 - 1e-6);
    expect(wallCapsules(doc, 0, { closeDoors: true }).filter((c) => c.id === 'ext-front')).toHaveLength(1);
  });

  it('lays a shut leaf across its gap and swings it to the chosen side', () => {
    const doc = sampleCottage();
    const d = doorsOf(doc, 0).find((x) => x.id === 'door-front')!;
    const [[h0, t0]] = leafSegments(d, 0);
    expect(dist(h0, t0)).toBeCloseTo(d.width, 6);
    expect(Math.abs(t0.y - d.c.y)).toBeLessThan(1e-9);
    const [[h1, t1]] = leafSegments(d, 1);
    expect(h1).toEqual(h0);
    expect(t1.y).toBeLessThan(d.c.y - d.width + 1e-6); // swings inward (front door: swingLeft false → -y)
  });

  it('finds the front door and spawns just inside it, facing in', () => {
    const doc = sampleCottage();
    expect(frontDoor(doc)?.id).toBe('door-front');
    const s = spawnPose(doc);
    expect(s.level).toBe(0);
    expect(s.pos.y).toBeLessThan(doc.footprint.d - 0.5);
    expect(s.pos.y).toBeGreaterThan(doc.footprint.d - 1.4);
    expect(Math.abs(s.pos.x - 3.2)).toBeLessThan(0.3);
    expect(s.dir.y).toBeCloseTo(-1, 6);
    expect(overlaps(s.pos, BODY_R - 0.01, worldFor(doc, 0, allShut))).toBe(false);
  });

  it('spawns in a doorless blank cottage without crashing', () => {
    const doc = blankDoc({ w: 7.3, d: 6.1 });
    const s = spawnPose(doc);
    expect(s.pos.x).toBeGreaterThan(0);
    expect(s.pos.x).toBeLessThan(7.3);
    expect(s.pos.y).toBeGreaterThan(0);
    expect(s.pos.y).toBeLessThan(6.1);
  });
});

describe('door picking', () => {
  it('picks the door under the crosshair, within reach', () => {
    const doc = sampleCottage();
    const doors = doorsOf(doc, 0);
    const d = doors.find((x) => x.id === 'door-bath')!;
    const ray = { o: { x: d.c.x, y: d.c.y + 1.5, z: 1.6 }, d: { x: 0, y: -1, z: -0.2 } };
    expect(pickDoor(ray, doors, allShut)?.id).toBe('door-bath');
    expect(pickDoor(ray, doors, allShut, 1.0)).toBeNull(); // too far
    const away = { o: ray.o, d: { x: 0, y: 1, z: 0 } };
    expect(pickDoor(away, doors, allShut)?.id).not.toBe('door-bath');
    expect(nearestDoorAhead({ x: d.c.x + 0.2, y: d.c.y + 0.8 }, { x: 0, y: -1 }, doors)?.id).toBe('door-bath');
  });
});

describe('stairs', () => {
  it('climbs a stair to the upper level and comes back down', () => {
    const doc = sampleTwoStorey();
    const stairs = stairsOf(doc);
    expect(stairs).toHaveLength(1);
    const st = stairs[0];
    let s: WalkState = { pos: { x: st.front.x, y: st.front.y + 0.25 }, level: 0, stairId: null, floorY: 0 };
    for (let k = 0; k < 80; k++) s = walkStep(doc, s, { x: 0, y: -0.06 }, allOpen, stairs);
    expect(s.level).toBe(1);
    expect(s.floorY).toBeCloseTo(levelZ(doc, 1), 6);
    for (let k = 0; k < 90; k++) s = walkStep(doc, s, { x: 0, y: 0.06 }, allOpen, stairs);
    expect(s.level).toBe(0);
    expect(s.floorY).toBeCloseTo(0, 6);
  });

  it('climbs the stand-in flight the 3D view draws for a two-storey doc with no stair', () => {
    const doc = blankDoc({ w: 7.3, d: 6.1, stories: 2 });
    const stairs = stairsOf(doc);
    expect(stairs).toHaveLength(1);
    const st = stairs[0];
    expect(st.corners[1].x).toBeCloseTo(7.3 - 0.15, 6); // against the right-hand exterior wall
    let s: WalkState = { pos: { x: st.front.x, y: st.front.y + 0.15 }, level: 0, stairId: null, floorY: 0 };
    for (let k = 0; k < 90; k++) s = walkStep(doc, s, { x: 0, y: -0.06 }, allOpen, stairs);
    expect(s.level).toBe(1);
    expect(s.floorY).toBeCloseTo(levelZ(doc, 1), 6);
  });

  it('cannot step onto a stair from its side', () => {
    const doc = sampleTwoStorey();
    const st = stairsOf(doc)[0];
    let s: WalkState = { pos: { x: st.front.x - 1.2, y: st.front.y - 1.5 }, level: 0, stairId: null, floorY: 0 };
    for (let k = 0; k < 40; k++) s = walkStep(doc, s, { x: 0.06, y: 0 }, allOpen);
    expect(s.stairId).toBeNull();
    expect(s.floorY).toBe(0);
  });
});

describe('door picking through walls', () => {
  it('does not pick a door hidden behind a wall', () => {
    const doc = sampleCottage();
    const doors = doorsOf(doc, 0);
    const bath = doors.find((x) => x.id === 'door-bath')!;
    // stand in bedroom 1 and aim through the bedroom/bath wall at the bath door
    const o = { x: 3.2, y: 2.9, z: 1.5 };
    const ray = { o, d: { x: bath.c.x - o.x, y: bath.c.y - o.y, z: 0 } };
    const walls = { caps: wallCapsules(doc, 0), height: doc.footprint.ceiling };
    expect(pickDoor(ray, doors, () => 0, 3)?.id).toBe('door-bath');
    expect(pickDoor(ray, doors, () => 0, 3, walls)).toBeNull();
  });
});
