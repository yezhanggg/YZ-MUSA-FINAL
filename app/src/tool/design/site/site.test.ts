import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { fixture } from '../../../lib/lot/__fixtures__';
import { unitVerdict } from '../../../lib/lot/verdict';
import { blankDoc, type DesignDoc } from '../model';
import { geoAxes, mPerDeg, planFrame } from './frame';
import { siteFromLot, groundGrid, sampleGround, towardHouse } from './fromLot';
import { contours, groundAt, pathRing, pointInPoly, ringArea, unionArea, clipSegToRing } from './geom';
import { siteCost, siteMetrics } from './metrics';
import { emptySite, getSite, validateSite } from './model';
import { starterYard } from './starter';
import { addFence, addPath, addPlant, addSurface, alignSite, deckAtDoor, deckSteps, deleteSite, duplicateSite, moveSite, moveVertex, outsideDoors, patchSurface } from './ops';

const SQFT = 0.09290304;
const sq = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];

function docWithDoor(): DesignDoc {
  const doc = blankDoc({ w: 7.2, d: 6 });
  const front = doc.walls.find((w) => Math.abs(w.a.y - (6 - 0.075)) < 1e-6 && Math.abs(w.b.y - (6 - 0.075)) < 1e-6)!;
  doc.openings.push({ id: 'door1', wallId: front.id, kind: 'door', type: 'door.single', t: 2, width: 0.9, height: 2.03, sill: 0 });
  return doc;
}

describe('planFrame', () => {
  // a 10 x 6 m box at 40.44 N, long side east-west
  const lat = 40.44, lon = -79.99;
  const mx = 111320 * Math.cos((lat * Math.PI) / 180), my = 110540;
  const ring = [[lon - 5 / mx, lat - 3 / my], [lon + 5 / mx, lat - 3 / my], [lon + 5 / mx, lat + 3 / my], [lon - 5 / mx, lat + 3 / my], [lon - 5 / mx, lat - 3 / my]];

  it('puts the box centre at (w/2, d/2) and round-trips', () => {
    const f = planFrame(ring, 10, 6, [0, -1]);
    const c = f.toPlan([lon, lat]);
    expect(c.x).toBeCloseTo(5, 6);
    expect(c.y).toBeCloseTo(3, 6);
    for (const p of [{ x: 0, y: 0 }, { x: 10, y: 6 }, { x: -20, y: 31 }]) {
      const q = f.toPlan(f.toLonLat(p));
      expect(q.x).toBeCloseTo(p.x, 6);
      expect(q.y).toBeCloseTo(p.y, 6);
    }
  });

  it('turns the front (plan y = d) toward the facing and does not mirror', () => {
    const south = planFrame(ring, 10, 6, [0, -1]);
    // front faces south: a point south of the box is at y > d; east is +x
    expect(south.toPlan([lon, lat - 10 / my]).y).toBeGreaterThan(6);
    expect(south.toPlan([lon + 10 / mx, lat]).x).toBeGreaterThan(10);
    expect(south.bearingX).toBeCloseTo(90, 6);
    const north = planFrame(ring, 10, 6, [0, 1]);
    expect(north.toPlan([lon, lat + 10 / my]).y).toBeGreaterThan(6);
    // facing north, plan +x runs west (seen from outside, left to right)
    expect(north.toPlan([lon - 10 / mx, lat]).x).toBeGreaterThan(10);
  });

  it('keeps the front on a side as long as w', () => {
    const f = planFrame(ring, 6, 10, [0, -1]); // design 6 wide: the front must be a 6 m side (east or west)
    expect(Math.abs(f.u[1])).toBeCloseTo(1, 6);
  });
});

describe('siteFromLot', () => {
  const rec = fixture('easy_fit');
  const v = unitVerdict(rec, { type: 'detached_new', width_ft: 20, depth_ft: 24, position: 'best', scenario: 'today' });
  it('has a placed box on the fixture', () => expect(v.placed).toBeTruthy());
  const doc = blankDoc({ w: 24 * 0.3048, d: 20 * 0.3048 });
  const site = siteFromLot(rec, v.placed!, doc, { scenario: 'today' });

  it('draws the lot around the cottage at the right size', () => {
    expect(site.lot!.length).toBeGreaterThanOrEqual(3);
    expect(ringArea(site.lot!)).toBeGreaterThan(rec.lot.area_sqft * SQFT * 0.85);
    expect(ringArea(site.lot!)).toBeLessThan(rec.lot.area_sqft * SQFT * 1.15);
    for (const p of sq(0.2, 0.2, doc.footprint.w - 0.2, doc.footprint.d - 0.2)) expect(pointInPoly(p, site.lot!)).toBe(true);
  });

  it('has the main house off the cottage, the front on open yard', () => {
    expect(site.house).toBeTruthy();
    const overlap = unionArea([site.house!.ring], 0.1, sq(0, 0, doc.footprint.w, doc.footprint.d));
    expect(overlap).toBeLessThan(0.5);
    // a deck's depth of yard in front of the door side
    expect(pointInPoly({ x: doc.footprint.w / 2, y: doc.footprint.d + 1.5 }, site.lot!)).toBe(true);
    expect(towardHouse(rec, v.placed!.ring)).toBeTruthy();
  });

  it('keeps setback lines inside the lot and records limits', () => {
    expect(site.setbacks!.length).toBeGreaterThan(0);
    for (const s of site.setbacks!) {
      const mid = { x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 };
      expect(pointInPoly(mid, site.lot!)).toBe(true);
    }
    expect(site.limits!.lotAreaM2).toBeCloseTo(rec.lot.area_sqft * SQFT, 1);
    expect(site.geo!.w).toBe(doc.footprint.w);
  });

  it('keeps the doc design when the context is rebuilt', () => {
    const d2 = addSurface({ ...doc, site }, 'patio', sq(1, 7, 4, 9));
    const again = siteFromLot(rec, v.placed!, d2, { scenario: 'today' });
    expect(again.surfaces).toHaveLength(1);
  });

  it('reads allowed impervious share from the rules as a fraction', () => {
    const r2 = fixture('wch_detached');
    const v2 = unitVerdict(r2, { type: 'detached_new', width_ft: 20, depth_ft: 24, position: 'best', scenario: 'today' });
    if (!v2.placed) return;
    const s2 = siteFromLot(r2, v2.placed, doc);
    expect(s2.limits!.maxCoverage).toBeCloseTo(0.3, 6);
  });
});

describe('geometry', () => {
  it('outlines a path at its width', () => {
    const r = pathRing([{ x: 0, y: 0 }, { x: 10, y: 0 }], 1);
    expect(ringArea(r)).toBeCloseTo(10, 6);
    const bent = pathRing([{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 5 }], 1);
    expect(ringArea(bent)).toBeGreaterThan(9.4);
    expect(ringArea(bent)).toBeLessThan(10.6);
  });

  it('counts overlaps once', () => {
    expect(unionArea([sq(0, 0, 2, 2), sq(1, 1, 3, 3)], 0.05)).toBeCloseTo(7, 1);
    expect(unionArea([sq(0, 0, 2, 2)], 0.05, sq(1, 0, 5, 5))).toBeCloseTo(2, 1);
  });

  it('clips a segment to a ring', () => {
    const parts = clipSegToRing({ x: -1, y: 1 }, { x: 5, y: 1 }, sq(0, 0, 4, 4));
    expect(parts).toHaveLength(1);
    expect(parts[0][0].x).toBeCloseTo(0, 6);
    expect(parts[0][1].x).toBeCloseTo(4, 6);
  });

  it('samples ground and draws contours on a slope', () => {
    const lot = sq(0, 0, 20, 20);
    const g = sampleGround(lot, { x: 10, y: 10 }, (p) => 100 + p.y * 0.1)!;
    expect(g).toBeTruthy();
    expect(groundAt(g, 10, 10)).toBeCloseTo(0, 2);
    expect(groundAt(g, 10, 20)).toBeCloseTo(1, 2);
    const c = contours(g, 0.5);
    expect(new Set(c.map((x) => x.level)).size).toBeGreaterThanOrEqual(4);
    expect(groundGrid(lot).nx).toBeGreaterThan(20);
  });
});

describe('ops', () => {
  it('adds, moves, reshapes, duplicates and deletes', () => {
    let d = blankDoc({ w: 6, d: 6 });
    const out: string[] = [];
    d = addSurface(d, 'patio', sq(0, 7, 3, 9), { out });
    expect(getSite(d).surfaces).toHaveLength(1);
    const id = out[0];
    d = moveSite(d, [id], { x: 1, y: 0 });
    expect(getSite(d).surfaces[0].ring[0].x).toBeCloseTo(1, 6);
    d = moveVertex(d, id, 2, { x: 6, y: 9 });
    expect(getSite(d).surfaces[0].ring[2].x).toBeCloseTo(6, 6);
    const o2: string[] = [];
    d = duplicateSite(d, [id], { out: o2 });
    expect(getSite(d).surfaces).toHaveLength(2);
    d = deleteSite(d, [id, o2[0]]);
    expect(getSite(d).surfaces).toHaveLength(0);
    // no change: same doc
    expect(deleteSite(d, ['nope'])).toBe(d);
    expect(addSurface(d, 'patio', [{ x: 0, y: 0 }, { x: 1, y: 1 }])).toBe(d);
  });

  it('keeps a path outline in step with its line and width', () => {
    const out: string[] = [];
    let d = addPath(blankDoc({ w: 6, d: 6 }), [{ x: 0, y: 8 }, { x: 10, y: 8 }], 1, { out });
    expect(ringArea(getSite(d).surfaces[0].ring)).toBeCloseTo(10, 4);
    d = patchSurface(d, out[0], { width: 2 });
    expect(ringArea(getSite(d).surfaces[0].ring)).toBeCloseTo(20, 4);
    d = moveVertex(d, out[0], 1, { x: 5, y: 8 });
    expect(ringArea(getSite(d).surfaces[0].ring)).toBeCloseTo(10, 4);
  });

  it('puts a deck with steps outside the front door', () => {
    const doc = docWithDoor();
    const doors = outsideDoors(doc);
    expect(doors).toHaveLength(1);
    expect(doors[0].out.y).toBeCloseTo(1, 6);
    const out: string[] = [];
    const d = deckAtDoor(doc, { out });
    const deck = getSite(d).surfaces[0];
    expect(deck.kind).toBe('deck');
    // all of it outside the cottage, in front
    for (const p of deck.ring) expect(p.y).toBeGreaterThanOrEqual(6 - 1e-6);
    // spans the door
    const xs = deck.ring.map((p) => p.x);
    const dx = doors[0].at.x;
    expect(Math.min(...xs)).toBeLessThan(dx - 0.45);
    expect(Math.max(...xs)).toBeGreaterThan(dx + 0.45);
    const run = deckSteps(deck, -0.05, () => -0.65)!;
    expect(run.count).toBe(Math.ceil(0.6 / 0.19));
    expect(run.rise).toBeLessThanOrEqual(0.19);
    expect(run.out.y).toBeCloseTo(1, 6);
    expect(deckSteps(deck, -0.05, () => -0.1)).toBeNull();
  });

  it('adds fences and plants', () => {
    let d = blankDoc({ w: 6, d: 6 });
    d = addFence(d, [{ x: 0, y: 10 }, { x: 10, y: 10 }, { x: 10, y: 0 }], 'picket');
    d = addPlant(d, 'site.shrub', { x: 8, y: 8 }, { w: 1, d: 1, h: 1 });
    expect(getSite(d).fences[0].height).toBeCloseTo(1.07, 2);
    expect(getSite(d).plants).toHaveLength(1);
    expect(addFence(d, [{ x: 0, y: 0 }])).toBe(d);
  });

  it('keeps the yard on the lot when the cottage is resized', () => {
    const doc = blankDoc({ w: 6, d: 6 });
    const site = { ...emptySite(), lot: sq(-10, -10, 20, 20), geo: { center: [0, 0] as [number, number], bearingX: 90, w: 6, d: 6 } };
    const d1 = addSurface({ ...doc, site }, 'patio', sq(0, 8, 2, 10));
    const d2 = alignSite({ ...d1, footprint: { ...d1.footprint, w: 8 } });
    expect(d2.site!.lot![0].x).toBeCloseTo(-9, 6);
    expect(d2.site!.surfaces[0].ring[0].x).toBeCloseTo(1, 6);
    expect(d2.site!.geo!.w).toBe(8);
    expect(alignSite(d2)).toBe(d2);
  });
});

describe('metrics', () => {
  it('counts roofs and paving once, decks as pervious, against the limit', () => {
    const doc = blankDoc({ w: 6, d: 5 });
    let d: DesignDoc = { ...doc, site: { ...emptySite(), lot: sq(-10, -20, 20, 20), house: { ring: sq(-5, 10, 10, 18), height: 8, role: 'main' }, limits: { lotAreaM2: 1200, maxImpervious: 0.2, maxCoverage: 0.3 } } };
    d = addSurface(d, 'patio', sq(0, 5, 6, 8)); // 18 m², touches the cottage
    d = addSurface(d, 'deck', sq(6, 0, 9, 5)); // pervious
    d = addSurface(d, 'patio', sq(0, 6, 3, 8)); // overlaps the first patio
    const m = siteMetrics(d);
    expect(m.coverM2).toBeCloseTo(30 + 120, 0);
    expect(m.imperviousM2).toBeCloseTo(30 + 120 + 18, 0);
    expect(m.imperviousShare!).toBeCloseTo(168 / 1200, 2);
    expect(m.imperviousOk).toBe(true);
    expect(m.coverOk).toBe(true);
    expect(m.byKind.deck).toBeCloseTo(15, 6);
    const c = siteCost(d);
    expect(c.total).toBeGreaterThan(0);
    expect(c.low).toBeLessThanOrEqual(c.total);
    expect(c.high).toBeGreaterThanOrEqual(c.total);
  });

  it('flags going over the impervious limit', () => {
    const doc = blankDoc({ w: 6, d: 5 });
    let d: DesignDoc = { ...doc, site: { ...emptySite(), lot: sq(-10, -10, 20, 20), limits: { lotAreaM2: 900, maxImpervious: 0.1, maxCoverage: null } } };
    d = addSurface(d, 'patio', sq(-10, 6, 20, 12));
    const m = siteMetrics(d);
    expect(m.imperviousOk).toBe(false);
    expect(m.imperviousLeftM2!).toBeLessThan(0);
  });
});

describe('validateSite', () => {
  it('keeps what reads and drops the rest', () => {
    const s = validateSite({
      lot: sq(0, 0, 10, 10),
      surfaces: [{ id: 'a', kind: 'deck', ring: sq(0, 0, 1, 1), elev: -0.05, steps: { edge: 2, t: 0.5, width: 1 } }, { id: 'b', kind: 'pool', ring: [] }, { id: 'a', kind: 'lawn', ring: sq(0, 0, 1, 1) }],
      fences: [{ id: 'f', line: [{ x: 0, y: 0 }, { x: 1, y: 0 }], height: 9, style: 'privacy' }],
      plants: [{ id: 'p', type: 'site.shrub', pos: { x: 1, y: 1 }, size: { w: 1, d: 1, h: 1 } }, { id: 'q' }],
      ground: { x0: 0, y0: 0, step: 1, nx: 2, ny: 2, z: [0, 0, 0] },
    })!;
    expect(s.surfaces.map((x) => x.id)).toEqual(['a']);
    expect(s.surfaces[0].steps!.width).toBe(1);
    expect(s.fences[0].height).toBe(3);
    expect(s.plants).toHaveLength(1);
    expect(s.ground).toBeUndefined();
    expect(validateSite(null)).toBeNull();
    // a clean site round-trips
    const d = deckAtDoor(docWithDoor());
    expect(validateSite(JSON.parse(JSON.stringify(d.site)))).toEqual(d.site);
  });
});

describe('starterYard', () => {
  const rec = fixture('easy_fit');
  const v = unitVerdict(rec, { type: 'detached_new', width_ft: 20, depth_ft: 24, position: 'best', scenario: 'today' });
  it('puts every piece inside the lot and off the cottage and house', () => {
    const base = docWithDoor();
    const doc: DesignDoc = { ...base, site: siteFromLot(rec, v.placed!.ring, base) };
    const out = starterYard(doc);
    const site = getSite(out);
    const lot = site.lot!;
    expect(site.surfaces.some((s) => s.kind === 'deck')).toBe(true);
    expect(site.surfaces.length).toBeGreaterThanOrEqual(2);
    for (const s of site.surfaces) {
      if (s.kind === 'deck' || s.kind === 'garden') continue;
      for (const p of s.ring) expect(pointInPoly(p, lot)).toBe(true);
      for (const p of s.ring) expect(p.x > 0.01 && p.x < out.footprint.w - 0.01 && p.y > 0.01 && p.y < out.footprint.d - 0.01).toBe(false);
    }
    for (const f of site.fences) for (const p of f.line) expect(pointInPoly(p, lot)).toBe(true);
    for (const it of site.plants) expect(pointInPoly(it.pos, lot)).toBe(true);
    // the doc's own design is untouched; a second run keeps the one deck
    expect(out.walls).toBe(doc.walls);
    expect(getSite(starterYard(out)).surfaces.filter((s) => s.kind === 'deck').length).toBe(1);
  });
});

describe('geoAxes', () => {
  it('matches planFrame and keeps winding', () => {
    const lon = -79.95, lat = 40.44;
    const [mx, my] = mPerDeg(lat);
    const ring = [[lon, lat], [lon + 12 / mx, lat + 3 / my], [lon + 10 / mx, lat + 11 / my], [lon - 2 / mx, lat + 8 / my]];
    const f = planFrame(ring, 12, 8);
    const a = geoAxes({ center: f.center, bearingX: f.bearingX, w: 12, d: 8 });
    const q = [lon + 5 / mx, lat + 4 / my];
    const p1 = f.toPlan(q);
    const e = (q[0] - f.center[0]) * mx, n = (q[1] - f.center[1]) * my;
    const p2 = a.toPlan(e, n);
    expect(p2.x).toBeCloseTo(p1.x, 6);
    expect(p2.y).toBeCloseTo(p1.y, 6);
    const back = a.toEN(p2);
    expect(back[0]).toBeCloseTo(e, 6);
    expect(back[1]).toBeCloseTo(n, 6);
    const m = new THREE.Matrix4().fromArray(a.matrix);
    expect(m.determinant()).toBeCloseTo(1, 6);
    const t = new THREE.Vector3(e, n, 2).applyMatrix4(m);
    expect(t.x).toBeCloseTo(p1.x, 6);
    expect(t.y).toBeCloseTo(2, 6);
    expect(t.z).toBeCloseTo(p1.y, 6);
  });
});
