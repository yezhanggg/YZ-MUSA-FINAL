import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { blankDoc } from '../model';
import { lineTaps } from './blueprint';
import { autoLiftPicks, buildingTop, calloutText, clearRise, keepInside, layoutCallouts, lineHitsRect, nextTier, placeLabel, segHitsRect, outlineTop, type Box3Like } from './calloutLayout';
import { contentBox, frameFor } from './export';
import { nameFromId, guessFinish } from './finishLink';
import { cacheStats, hatchOfFinish, hatchSize, makeBuildCtx, styleForTag } from './materials';
import { FLAG, fillOf, fillOfPart, flagsOfFill, groupKey, idOf, tagOf } from './tags';

const box = (x0: number, z0: number, x1: number, z1: number, y0 = 0, y1 = 1): Box3Like => ({ min: [x0, y0, z0], max: [x1, y1, z1] });

describe('callout layout', () => {
  it('floats a copy above the building and at least minRise over its item', () => {
    const [p] = layoutCallouts([{ id: 'a', box: box(0, 0, 1, 1, 0, 0.8) }], { buildingTop: 2.74, clearance: 0.6 });
    expect(p.bottom).toBeCloseTo(3.34, 9);
    expect(p.top).toBeCloseTo(3.34 + 0.8, 9);
    expect(p.lift).toBeCloseTo(3.34, 9);
    // A tall item on a high shelf rises minRise over its own top instead.
    const [q] = layoutCallouts([{ id: 'b', box: box(0, 0, 1, 1, 2.2, 2.5) }], { buildingTop: 2.74, clearance: 0.6, minRise: 1.4 });
    expect(q.bottom).toBeCloseTo(3.9, 9);
  });

  it('stacks copies whose plans overlap (within the margin), keeps others side by side', () => {
    const places = layoutCallouts(
      [
        { id: 'a', box: box(0, 0, 1, 1) },
        { id: 'b', box: box(1.2, 0, 2, 1) }, // 0.2 m away: within a 0.45 margin
        { id: 'c', box: box(5, 5, 6, 6) },
      ],
      { buildingTop: 2, clearance: 0.5, gap: 0.3, margin: 0.45 },
    );
    const [a, b, c] = places;
    expect(b.bottom).toBeCloseTo(a.top + 0.3, 9);
    expect(c.bottom).toBeCloseTo(a.bottom, 9);
    // never overlapping in height where plans overlap
    expect(b.bottom).toBeGreaterThanOrEqual(a.top);
  });

  it('is stable: earlier items keep their place when a later one is added', () => {
    const one = layoutCallouts([{ id: 'a', box: box(0, 0, 1, 1) }], { buildingTop: 2 });
    const two = layoutCallouts([{ id: 'a', box: box(0, 0, 1, 1) }, { id: 'b', box: box(0, 0, 1, 1) }], { buildingTop: 2 });
    expect(two[0]).toEqual(one[0]);
  });

  it('a minimum bottom from the view lifts a copy further without disturbing the others', () => {
    const [a, b] = layoutCallouts(
      [
        { id: 'a', box: box(0, 0, 1, 1), minBottom: 4 },
        { id: 'b', box: box(0, 0, 1, 1) },
      ],
      { buildingTop: 2, clearance: 0.5, gap: 0.3 },
    );
    expect(a.bottom).toBe(4);
    // b fits under the raised copy without touching it, so it stays at the plain rule
    expect(b.bottom).toBeCloseTo(2.5, 9);
    expect(b.top + 0.3).toBeLessThanOrEqual(a.bottom);
  });

  it('screen clearance: the outline top over a range, and the rise that clears it', () => {
    // a diamond (a footprint seen in axon): top vertex at (50, 10)
    const poly: [number, number][] = [[0, 50], [50, 10], [100, 50], [50, 90]];
    expect(outlineTop(poly, 40, 60)).toBeCloseTo(10, 9);
    expect(outlineTop(poly, 0, 10)).toBeCloseTo(42, 9);
    expect(outlineTop(poly, 200, 300)).toBeNull();
    // lowest copy point at y 30, outline top 10, 14 px margin, 20 px per metre: (30 - (10 - 14)) / 20 = 1.7 m
    expect(clearRise(30, 10, 20)).toBeCloseTo(1.7, 9);
    expect(clearRise(-20, 10, 20)).toBe(0);
  });

  it('auto-lift picks up to three key pieces, one of each kind, on the level in view', () => {
    const it = (id: string, type: string, level = 0, accent = false) => ({ id, type, level, accent });
    const items = [it('a', 'sofa.3'), it('b', 'art.frame'), it('c', 'art.canvas'), it('d', 'light.lantern'), it('e', 'plant.tree'), it('f', 'chair.lounge'), it('g', 'art.grid', 1)];
    expect(autoLiftPicks(items, 0).map((i) => i.id)).toEqual(['b', 'd', 'e']);
    expect(autoLiftPicks([it('x', 'table.coffee')], 0)).toEqual([]);
    expect(autoLiftPicks(items, 1).map((i) => i.id)).toEqual(['g']);
  });

  it('labels are slid back inside the view', () => {
    expect(keepInside({ x0: -30, x1: 70, y0: 10, y1: 30 }, 400, 300)).toEqual([38, 0]);
    expect(keepInside({ x0: 350, x1: 450, y0: 290, y1: 310 }, 400, 300)).toEqual([-58, -18]);
    expect(keepInside({ x0: 50, x1: 150, y0: 50, y1: 70 }, 400, 300)).toEqual([0, 0]);
  });

  it('labels: own label else catalog name, in capitals', () => {
    expect(calloutText('Key visual artwork', 'Framed art')).toBe('KEY VISUAL ARTWORK');
    expect(calloutText('  ', 'Paper lantern')).toBe('PAPER LANTERN');
    expect(calloutText(undefined, 'Mini-split')).toBe('MINI-SPLIT');
  });

  it('building top: the ceiling when cut away, the ridge with full walls', () => {
    const doc = blankDoc({ w: 7.3, d: 6.1 });
    expect(buildingTop(doc, 1.2)).toBeCloseTo(2.74, 9);
    const rise = (6.1 / 2) * Math.tan((30 * Math.PI) / 180); // gable, ridge along x: span = depth
    expect(buildingTop(doc, null)).toBeCloseTo(2.74 + rise, 9);
  });
});

describe('tags', () => {
  it('reads kind and part from the nearest tag and the id from the nearest tag that has one', () => {
    const root = new THREE.Group();
    root.userData.tag = { kind: 'item', id: 'i1' };
    const inner = new THREE.Group();
    const mesh = new THREE.Mesh(new THREE.BoxGeometry());
    mesh.userData.tag = { kind: 'item', part: 'wood' };
    root.add(inner);
    inner.add(mesh);
    const t = tagOf(mesh)!;
    expect(t.tag).toMatchObject({ kind: 'item', id: 'i1', part: 'wood' });
    expect(t.owner).toBe(root);
    expect(tagOf(new THREE.Object3D())).toBeNull();
    // flat userData tags work too
    const flat = new THREE.Object3D();
    flat.userData = { kind: 'wall', id: 'w1' };
    expect(tagOf(flat)!.tag.id).toBe('w1');
  });

  it('groups walls, floors and roofs into one outlined solid each; items outline every mesh', () => {
    const a = new THREE.Mesh(), b = new THREE.Mesh();
    expect(groupKey(a, { kind: 'wall', id: 'w1' })).toBe(groupKey(b, { kind: 'wall', id: 'w2' }));
    expect(groupKey(a, { kind: 'item', id: 'i' })).not.toBe(groupKey(b, { kind: 'item', id: 'i' }));
    const g = new THREE.Group();
    g.userData.inkGroup = 'slab:0';
    g.add(a);
    expect(groupKey(a, { kind: 'item' })).toBe('g:slab:0');
  });

  it('ids fit the buffer and flags follow the fill', () => {
    for (const k of ['a', 'b', 'k:wall', 'm:123']) {
      const id = idOf(k, 2047);
      expect(id).toBeGreaterThanOrEqual(1);
      expect(id).toBeLessThanOrEqual(2047);
    }
    expect(fillOfPart('accent')).toBe('ink');
    expect(fillOfPart('plant')).toBe('plant');
    expect(fillOfPart('glass')).toBe('glass');
    expect(fillOfPart('wood')).toBe('paper');
    expect(flagsOfFill('plant')).toBe(FLAG.INK | FLAG.PLANT);
    expect(flagsOfFill('none')).toBe(FLAG.NOLINES);
    expect(fillOf(null, { kind: 'ground' })).toBe('none');
  });
});

describe('line taps', () => {
  it('cover the line width with full weight near the centre and fade at its edge', () => {
    for (const w of [1.35, 2.7, 5.4]) {
      const taps = lineTaps(w);
      expect(taps.length).toBeGreaterThan(3);
      expect(taps.length).toBeLessThanOrEqual(64);
      expect(Math.max(...taps.map((t) => t.z))).toBeCloseTo(Math.min(1, w / 2), 9);
      for (const t of taps) expect(Math.hypot(t.x, t.y)).toBeLessThanOrEqual(w / 2 + 1);
      // symmetric: every tap has its mirror
      for (const t of taps) expect(taps.some((u) => u.x === -t.x && u.y === -t.y)).toBe(true);
    }
  });
});

describe('materials', () => {
  it('blueprint: paper for most parts, ink for accent and plants, cached and shared', () => {
    const ctx = makeBuildCtx('blueprint');
    expect(ctx.mat('wood').userData.inkFill).toBe('paper');
    expect(ctx.mat('accent').userData.inkFill).toBe('ink');
    expect(ctx.mat('plant').userData.inkFill).toBe('plant');
    expect(ctx.mat('wood')).toBe(ctx.mat('fabric'));
    // item.accent: everything but glass in ink
    const acc = ctx.forItem({ accent: true });
    expect(acc.mat('wood').userData.inkFill).toBe('ink');
    expect(acc.mat('glass').userData.inkFill).toBe('glass');
    expect(ctx.tag({ kind: 'ground' }).userData.inkFill).toBe('none');
    ctx.dispose();
  });

  it('counts shares per context and frees materials when no context holds them', () => {
    const before = cacheStats().materials;
    const a = makeBuildCtx('photo', {}, 0);
    const b = makeBuildCtx('photo', {}, 0);
    const m1 = a.mat('leather');
    const m2 = b.mat('leather');
    expect(m1).toBe(m2);
    expect(m1.userData.inkPart).toBe('leather');
    a.dispose();
    expect(cacheStats().materials).toBeGreaterThan(before);
    b.dispose();
    expect(cacheStats().materials).toBe(before);
  });

  it('photo: glass is see-through, lamps glow, shell surfaces get materials', () => {
    const ctx = makeBuildCtx('photo', {}, 0);
    const glass = ctx.mat('glass') as THREE.MeshPhysicalMaterial;
    expect(glass.transparent).toBe(true);
    expect(glass.opacity).toBeLessThan(0.5);
    expect((ctx.mat('light') as THREE.MeshStandardMaterial).emissiveIntensity).toBeGreaterThan(1);
    for (const kind of ['wall', 'floor', 'roof', 'ceiling', 'opening', 'ground'] as const) expect(ctx.tag({ kind })).toBeInstanceOf(THREE.Material);
    ctx.dispose();
    expect(styleForTag({ kind: 'wall' }, 'blueprint').userData.inkFill).toBe('paper');
  });

  it('floor hatches follow the finish and its board size', () => {
    expect(hatchOfFinish(null)).toBe('none');
    expect(hatchOfFinish({ ...guessFinish('floor.oak'), hatch: undefined })).toBe('planks');
    expect(hatchOfFinish({ ...guessFinish('floor.tile'), hatch: undefined, pattern: 'tile' })).toBe('grid');
    const oak = { ...guessFinish('floor.oak'), tex: { t: 'plank', w: 0.19, l: 1.5 } };
    expect(hatchSize(oak, 'planks')).toEqual({ spacing: 0.19, length: 1.5 });
    expect(hatchSize(null, 'planks').spacing).toBeCloseTo(0.18, 9);
  });

  it('names from ids read naturally', () => {
    expect(nameFromId('bed.queen')).toBe('queen bed');
    expect(nameFromId('sofa')).toBe('sofa');
  });
});

describe('export framing', () => {
  it('finds the drawn content and frames it 3:2 with a margin', () => {
    const w = 20, h = 10;
    const data = new Uint8ClampedArray(w * h * 4).fill(255);
    for (const [x, y] of [[5, 2], [9, 6]]) data.set([43, 58, 158, 255], (y * w + x) * 4);
    const box = contentBox(data, w, h, false)!;
    expect(box).toEqual({ x0: 5, y0: 2, x1: 10, y1: 7 });
    const f = frameFor({ x0: 0, y0: 0, x1: 100, y1: 100 }, 1.5, 0.1);
    expect(f.w / f.h).toBeCloseTo(1.5, 2);
    expect(f.h).toBe(120);
    expect(f.x + f.w / 2).toBeCloseTo(50, 0);
    expect(contentBox(new Uint8ClampedArray(16), 2, 2, true)).toBeNull();
  });
});

describe('callout labels and leaders', () => {
  const r = { x0: 10, x1: 50, y0: 10, y1: 20 };
  it('finds segments through a rect', () => {
    expect(segHitsRect([0, 15], [100, 15], r)).toBe(true);
    expect(segHitsRect([30, 0], [30, 5], r)).toBe(false);
    expect(segHitsRect([0, 0], [5, 40], r)).toBe(false);
    expect(lineHitsRect([[30, 100], [30, 60], [30, 0]], r)).toBe(true);
  });
  it('keeps a label off a leader and off another label in a narrow view', () => {
    const want = { x0: 200, x1: 300, y0: 50, y1: 64 };
    const other = { x0: 200, x1: 300, y0: 50, y1: 64 };
    const got = placeLabel([{ rect: want, preferred: true }], [other], [[[250, 0], [250, 40]]], { w: 310, h: 400 });
    expect(got.clear).toBe(true);
    expect(got.rect.y0 >= 64 - 3 || got.rect.y1 <= 50 + 3).toBe(true);
    // a leader straight through the preferred spot: the other side
    const alt = { x0: 100, x1: 190, y0: 50, y1: 64 };
    const g2 = placeLabel([{ rect: want, preferred: true }, { rect: alt, preferred: false }], [], [[[250, 0], [250, 200]]], { w: 400, h: 400 });
    expect(g2.preferred).toBe(false);
    // slid inside the view before it is tested
    const g3 = placeLabel([{ rect: { x0: 350, x1: 450, y0: 50, y1: 64 }, preferred: true }], [], [], { w: 400, h: 400 });
    expect(g3.rect.x1).toBeLessThanOrEqual(392);
  });
  it('drops the second tier only with room to spare', () => {
    expect(nextTier(false, 3, 900, 800)).toBe(true);
    expect(nextTier(true, 3, 780, 800)).toBe(true);
    expect(nextTier(true, 3, 750, 800)).toBe(false);
    expect(nextTier(true, 2, 2000, 800)).toBe(false);
  });
});
