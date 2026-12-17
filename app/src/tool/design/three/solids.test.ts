import { describe, expect, it } from 'vitest';
import { blankDoc } from '../model';
import { rectMinus, slabGeometry, stairGeometry, stairItemHoles, stairPlan } from './solids';

describe('rectMinus', () => {
  it('a hole in the middle leaves four strips with the right area', () => {
    const out = rectMinus({ x0: 0, y0: 0, x1: 4, y1: 4 }, { x0: 1, y0: 1, x1: 2, y1: 3 });
    expect(out).toHaveLength(4);
    expect(out.reduce((s, r) => s + (r.x1 - r.x0) * (r.y1 - r.y0), 0)).toBeCloseTo(16 - 2, 9);
  });
  it('a hole at the edge leaves fewer pieces; no hole leaves the rect', () => {
    expect(rectMinus({ x0: 0, y0: 0, x1: 4, y1: 4 }, { x0: 3, y0: 0, x1: 4, y1: 4 })).toHaveLength(1);
    expect(rectMinus({ x0: 0, y0: 0, x1: 4, y1: 4 }, null)).toHaveLength(1);
  });
});

describe('stairPlan', () => {
  it('only for two storeys', () => {
    expect(stairPlan(blankDoc({ w: 7.3, d: 6.1 }))).toBeNull();
  });
  it('climbs a full storey in even risers and leaves headroom', () => {
    const doc = blankDoc({ w: 7.3, d: 6.1, stories: 2 });
    const sp = stairPlan(doc)!;
    const H = doc.footprint.ceiling + doc.footprint.floorDepth;
    const rise = sp.steps[0].top;
    expect(rise).toBeLessThanOrEqual(0.19 + 1e-9);
    expect(sp.steps[sp.steps.length - 1].top + rise).toBeCloseTo(H, 9);
    expect(sp.rect.y0).toBeGreaterThan(0.15);
    // Every step under the slab (outside the hole) has 2 m under the slab's underside.
    for (const s of sp.steps) if (s.r.y1 > sp.hole.y1 + 1e-9) expect(H - doc.footprint.floorDepth - s.top).toBeGreaterThanOrEqual(2 - 1e-9);
    expect(stairGeometry(sp)).not.toBeNull();
  });
  it('steps aside when the doc has its own stair', () => {
    const doc = blankDoc({ w: 7.3, d: 6.1, stories: 2 });
    doc.items.push({ id: 's', type: 'stair.straight', level: 0, pos: { x: 1, y: 1 }, rot: 0, size: { w: 1, d: 3, h: 3 }, elev: 0 });
    expect(stairPlan(doc)).toBeNull();
  });
  it('slab geometry exists with and without a hole', () => {
    expect(slabGeometry({ x0: 0, y0: 0, x1: 4, y1: 4 }, -0.3, 0, { x0: 1, y0: 1, x1: 2, y1: 2 })).not.toBeNull();
  });
});

describe('placed stairs and open areas (D7 templates)', () => {
  it('a placed stair item replaces the stand-in and cuts its footprint out of the floor above', () => {
    const d = blankDoc({ w: 8, d: 6, stories: 2 });
    const it = { id: 's', type: 'stair.straight', level: 0, pos: { x: 2, y: 3 }, rot: Math.PI / 2, size: { w: 0.914, d: 3.6, h: 3.04 }, elev: 0 };
    const doc = { ...d, items: [it] };
    expect(stairPlan(doc)).toBeNull();
    const [h] = stairItemHoles(doc, 0);
    expect(h.x1 - h.x0).toBeCloseTo(3.6, 6);
    expect(h.y1 - h.y0).toBeCloseTo(0.914, 6);
    expect(stairItemHoles(doc, 1)).toEqual([]);
  });
  it('a slab takes several holes', () => {
    const area = (g: ReturnType<typeof slabGeometry>) => {
      g!.computeBoundingBox();
      const p = g!.getAttribute('position');
      let top = 0;
      const idx = g!.index;
      const n = idx ? idx.count : p.count;
      for (let i = 0; i < n; i += 3) {
        const [a, b, c] = [0, 1, 2].map((k) => (idx ? idx.getX(i + k) : i + k));
        if (p.getY(a) !== 0 || p.getY(b) !== 0 || p.getY(c) !== 0) continue;
        top += Math.abs((p.getX(b) - p.getX(a)) * (p.getZ(c) - p.getZ(a)) - (p.getX(c) - p.getX(a)) * (p.getZ(b) - p.getZ(a))) / 2;
      }
      return top;
    };
    const g = slabGeometry({ x0: 0, y0: 0, x1: 10, y1: 10 }, -0.3, 0, [{ x0: 1, y0: 1, x1: 3, y1: 3 }, { x0: 6, y0: 6, x1: 9, y1: 8 }]);
    expect(area(g)).toBeCloseTo(100 - 4 - 6, 6);
  });
});
