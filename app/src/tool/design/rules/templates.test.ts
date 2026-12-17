import { describe, expect, it } from 'vitest';
import { CATALOG } from '../catalog';
import { blankDoc, mOf, type DesignDoc, type Footprint } from '../model';
import { runChecks } from './checks';
import { TEMPLATES, TEMPLATE_IDS, applyTemplate, buildTemplate, pickTemplate, templateFits, templatesFor, type TemplateId } from './templates';

const fp = (wFt: number, dFt: number, stories: 1 | 2 = 1): Footprint => blankDoc({ w: mOf(wFt), d: mOf(dFt), stories }).footprint;
const accessible = (id: TemplateId) => !!TEMPLATES.find((t) => t.id === id)?.accessible;
const bad = (doc: DesignDoc, id: TemplateId, catalog?: typeof CATALOG) =>
  runChecks(doc, catalog, { accessible: accessible(id) }).filter((c) => c.severity !== 'info' || c.id.startsWith('R303.1'));

/** The sizes the studio must handle: the lot's usual cottages, both ways round, and two-story ones. */
const COMMON: [number, number, 1 | 2][] = [[20, 24, 1], [24, 20, 1], [16, 30, 1], [30, 16, 1], [24, 28, 1], [28, 24, 1], [20, 20, 2], [20, 30, 1], [30, 20, 1], [22, 32, 2]];

describe('every template on common cottage sizes', () => {
  for (const [a, b, st] of COMMON) {
    for (const t of TEMPLATES) {
      it(`${t.id} on ${a} x ${b} ft${st === 2 ? ', two stories' : ''}: lays out with no errors, warnings or daylight notes`, () => {
        const f = fp(a, b, st);
        expect(templateFits(t.id, f)).toEqual({ ok: true });
        const doc = buildTemplate(t.id, f)!;
        expect(doc).not.toBeNull();
        expect(bad(doc, t.id).map((c) => c.text)).toEqual([]);
        expect(doc.items.length).toBeGreaterThan(10);
        expect(doc.rooms.some((r) => r.kind === 'bath')).toBe(true);
      });
    }
  }
});

describe('a wider sweep', () => {
  it('any template that lays out passes the checks with no errors (16 to 34 ft by 16 to 40 ft, one and two stories)', () => {
    let built = 0;
    for (let a = 16; a <= 34; a += 3) {
      for (let b = 16; b <= 40; b += 4) {
        for (const st of [1, 2] as const) {
          if (st === 2 && (a > 28 || b > 32)) continue;
          for (const t of TEMPLATES) {
            const doc = buildTemplate(t.id, fp(a, b, st));
            if (!doc) continue;
            built++;
            const errs = runChecks(doc, null, { accessible: accessible(t.id) }).filter((c) => c.severity === 'error');
            expect(errs.map((c) => `${a}x${b}x${st} ${t.id}: ${c.text}`)).toEqual([]);
          }
        }
      }
    }
    expect(built).toBeGreaterThan(250);
  });
  it('a footprint under ~200 sq ft gets no template, with a reason', () => {
    const r = templateFits('studio', fp(12, 14));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.why).toMatch(/200 sq ft/);
    expect(buildTemplate('one-bed', { w: mOf(12), d: mOf(14) })).toBeNull();
    expect(templatesFor(fp(12, 14))).toEqual([]);
  });
});

describe('what each template holds', () => {
  const kinds = (doc: DesignDoc) => doc.rooms.map((r) => r.kind).sort();
  it('studio, 1-bed and 2-bed have the right rooms', () => {
    expect(kinds(buildTemplate('studio', fp(24, 20))!)).toEqual(['bath', 'studio']);
    expect(kinds(buildTemplate('one-bed', fp(24, 28))!)).toEqual(['bath', 'bedroom', 'living']);
    expect(kinds(buildTemplate('two-bed', fp(24, 28))!)).toEqual(['bath', 'bedroom', 'bedroom', 'living']);
  });
  it('two stories put the bedrooms up a stair, with a hall', () => {
    const doc = buildTemplate('two-bed', fp(20, 20, 2))!;
    expect(doc.footprint.stories).toBe(2);
    expect(doc.rooms.filter((r) => r.kind === 'bedroom').every((r) => r.level === 1)).toBe(true);
    expect(doc.rooms.some((r) => r.kind === 'hall' && r.level === 1)).toBe(true);
    const stair = doc.items.find((i) => i.type === TEMPLATE_IDS.stair[0])!;
    expect(stair.level).toBe(0);
    expect(Math.min(stair.size.w, stair.size.d)).toBeGreaterThanOrEqual(0.914);
  });
  it('the loft is 1.5 stories with a sleeping loft up a ship ladder, steep enough for its headroom', () => {
    const doc = buildTemplate('loft', fp(24, 20))!;
    expect(doc.footprint.stories).toBe(1.5);
    expect(doc.footprint.roof.pitchDeg).toBeGreaterThanOrEqual(40);
    expect(doc.rooms.find((r) => r.level === 1)?.kind).toBe('bedroom');
    expect(doc.items.some((i) => i.type === TEMPLATE_IDS.ladder[0] && i.level === 0)).toBe(true);
    // Knee walls under the eaves on the loft level.
    expect(doc.walls.filter((w) => w.level === 1 && w.kind === 'exterior' && w.height && w.height < 1.2)).toHaveLength(2);
  });
  it('the accessible one has 36 in doors, a roll-in shower and passes the accessible checks', () => {
    const doc = buildTemplate('accessible-one-bed', fp(24, 28))!;
    expect(doc.openings.filter((o) => o.kind === 'door').every((o) => o.width >= 0.914)).toBe(true);
    expect(doc.items.some((i) => i.type === TEMPLATE_IDS.showerRollIn[0])).toBe(true);
    expect(runChecks(doc, null, { accessible: true }).filter((c) => c.severity === 'error')).toEqual([]);
  });
  it('the front door is on the front wall (y = d), wide or narrow', () => {
    for (const [a, b] of [[30, 20], [16, 30]]) {
      const doc = buildTemplate('one-bed', fp(a, b))!;
      const front = doc.openings.find((o) => o.type === TEMPLATE_IDS.doorFront[0])!;
      const wall = doc.walls.find((w) => w.id === front.wallId)!;
      expect(wall.kind).toBe('exterior');
      expect(wall.a.y).toBeCloseTo(doc.footprint.d - 0.075, 3);
      expect(wall.b.y).toBeCloseTo(doc.footprint.d - 0.075, 3);
    }
  });
  it('blueprint callouts: lifted, labelled pieces like the reference drawing', () => {
    const doc = buildTemplate('one-bed', fp(28, 24))!;
    expect(doc.items.filter((i) => i.lift && i.label).map((i) => i.label)).toEqual(expect.arrayContaining(['KEY VISUAL ARTWORK', 'PAPER LANTERN']));
  });
});

describe('catalog ids', () => {
  it('with the catalog, every piece is a catalog id (the stair and ladder stay even before the catalog has them)', () => {
    const known = new Set(CATALOG.map((c) => c.id));
    for (const id of ['one-bed', 'two-bed', 'loft'] as TemplateId[]) {
      const doc = buildTemplate(id, fp(24, 28, id === 'two-bed' ? 2 : 1), { catalog: CATALOG })!;
      const unknown = doc.items.filter((i) => !known.has(i.type)).map((i) => i.type);
      expect(unknown.every((t) => /^stair\./.test(t))).toBe(true);
      expect(doc.openings.every((o) => known.has(o.type) || /^(door|window|opening)\./.test(o.type))).toBe(true);
      expect(bad(doc, id, CATALOG).map((c) => c.text)).toEqual([]);
    }
  });
  it('a piece none of whose ids is in the catalog is left out; doors and windows stay', () => {
    const tiny = [CATALOG.find((c) => c.id === 'bath.toilet')!];
    const doc = buildTemplate('one-bed', fp(24, 28), { catalog: tiny })!;
    expect(new Set(doc.items.map((i) => i.type))).toEqual(new Set(['bath.toilet']));
    expect(doc.openings.length).toBeGreaterThan(4);
  });
  it('every mapping lists at least one id', () => {
    for (const [k, list] of Object.entries(TEMPLATE_IDS)) expect(list.length, k).toBeGreaterThan(0);
  });
});

describe('determinism and the doc around it', () => {
  const shape = (doc: DesignDoc) => JSON.stringify({ ...doc, id: 0, meta: 0, walls: doc.walls.map((w) => ({ ...w, id: 0 })), openings: doc.openings.map((o) => ({ ...o, id: 0, wallId: doc.walls.findIndex((w) => w.id === o.wallId) })), items: doc.items.map((i) => ({ ...i, id: 0 })), rooms: doc.rooms.map((r) => ({ ...r, id: 0 })) });
  it('the same footprint gives the same layout', () => {
    expect(shape(buildTemplate('two-bed', fp(24, 28))!)).toBe(shape(buildTemplate('two-bed', fp(24, 28))!));
  });
  it('applyTemplate keeps the name, limits and lot meta', () => {
    const base = blankDoc({ w: mOf(30), d: mOf(20), limits: { maxAreaM2: 70 } }, 'Lot cottage');
    const doc = applyTemplate({ ...base, meta: { ...base.meta, source: 'lot', lotId: 'x-1' } }, 'one-bed')!;
    expect(doc.name).toBe('Lot cottage');
    expect(doc.meta.source).toBe('lot');
    expect(doc.meta.lotId).toBe('x-1');
    expect(doc.footprint.limits).toEqual({ maxAreaM2: 70 });
    expect(doc.id).toBe(base.id);
  });
  it('picks a starter by size', () => {
    expect(pickTemplate(fp(20, 16))).toBe('studio');
    expect(pickTemplate(fp(30, 20))).toBe('one-bed');
    expect(pickTemplate(fp(28, 24))).toBe('two-bed');
    expect(pickTemplate(fp(20, 20, 2))).toBe('two-bed');
  });
});
