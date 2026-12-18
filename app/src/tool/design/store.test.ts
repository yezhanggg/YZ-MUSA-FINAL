import { beforeEach, describe, expect, it } from 'vitest';
import { blankDoc, type DesignDoc, type Item } from './model';
import { DEFAULT_CUTAWAY, HISTORY_LIMIT, canRedo, canUndo, clampLevel, repairDoc, sameDoc, useDesign } from './store';

const S = () => useDesign.getState();
const item = (id: string, x = 1, y = 1): Item => ({ id, type: 'test.box', level: 0, pos: { x, y }, rot: 0, size: { w: 1, d: 1, h: 1 }, elev: 0 });
const addItem = (it: Item) => (d: DesignDoc): DesignDoc => ({ ...d, items: [...d.items, it] });
const moveTo = (id: string, x: number) => (d: DesignDoc): DesignDoc => ({ ...d, items: d.items.map((i) => (i.id === id ? { ...i, pos: { ...i.pos, x } } : i)) });
const remove = (id: string) => (d: DesignDoc): DesignDoc => ({ ...d, items: d.items.filter((i) => i.id !== id) });

beforeEach(() => {
  S().load(blankDoc({ w: 7.3, d: 6.1 }));
});

describe('edit + undo/redo', () => {
  it('a change makes one undo step; undo and redo walk it', () => {
    S().edit(addItem(item('a')));
    expect(S().past).toHaveLength(1);
    expect(S().doc.items).toHaveLength(1);
    S().undo();
    expect(S().doc.items).toHaveLength(0);
    expect(canRedo(S())).toBe(true);
    S().redo();
    expect(S().doc.items).toHaveLength(1);
    expect(canRedo(S())).toBe(false);
  });
  it('stamps updatedAt on change', () => {
    const before = S().doc;
    S().edit(addItem(item('a')));
    expect(S().doc.meta.updatedAt >= before.meta.updatedAt).toBe(true);
    expect(S().doc.meta.createdAt).toBe(before.meta.createdAt);
  });
  it('no-op edits (same object or equal content) make no step and keep the doc object', () => {
    const doc = S().doc;
    S().edit((d) => d);
    S().edit((d) => ({ ...d, items: [...d.items] }));
    S().edit((d) => ({ ...d, meta: { ...d.meta, updatedAt: 'later' } }));
    expect(S().past).toHaveLength(0);
    expect(S().doc).toBe(doc);
    expect(canUndo(S())).toBe(false);
  });
  it('a new edit clears redo', () => {
    S().edit(addItem(item('a')));
    S().undo();
    S().edit(addItem(item('b')));
    expect(S().future).toHaveLength(0);
    expect(S().doc.items.map((i) => i.id)).toEqual(['b']);
  });
  it('history is capped at HISTORY_LIMIT, oldest dropped', () => {
    for (let i = 0; i < HISTORY_LIMIT + 30; i++) S().edit(moveTo('a', i));
    S().edit(addItem(item('a')));
    for (let i = 0; i < HISTORY_LIMIT + 30; i++) S().edit(moveTo('a', i + 1));
    expect(S().past).toHaveLength(HISTORY_LIMIT);
    for (let i = 0; i < HISTORY_LIMIT + 5; i++) S().undo();
    expect(S().past).toHaveLength(0);
    expect(S().future).toHaveLength(HISTORY_LIMIT);
  });
  it('an edit function returning nothing is ignored', () => {
    S().edit(() => undefined as unknown as DesignDoc);
    expect(S().past).toHaveLength(0);
  });
});

describe('transient runs (drags)', () => {
  it('many transient edits + commit = one undo step back to the start', () => {
    S().edit(addItem(item('a')));
    const start = S().doc;
    for (let x = 1; x <= 10; x++) S().edit(moveTo('a', x), { transient: true });
    expect(S().pending).toBe(start);
    expect(S().past).toHaveLength(1);
    S().commit();
    expect(S().pending).toBeNull();
    expect(S().past).toHaveLength(2);
    S().undo();
    expect(S().doc).toBe(start);
  });
  it('a drag that ends where it started makes no step', () => {
    S().edit(addItem(item('a', 1)));
    const start = S().doc;
    S().edit(moveTo('a', 3), { transient: true });
    S().edit(moveTo('a', 1), { transient: true });
    S().commit();
    expect(S().past).toHaveLength(1);
    expect(S().doc).toBe(start);
  });
  it('a final non-transient edit closes the run as one step', () => {
    S().edit(addItem(item('a')));
    S().edit(moveTo('a', 2), { transient: true });
    S().edit(moveTo('a', 3));
    expect(S().pending).toBeNull();
    expect(S().past).toHaveLength(2);
    S().undo();
    expect(S().doc.items[0].pos.x).toBe(1);
  });
  it('a final no-op edit still closes the run', () => {
    S().edit(addItem(item('a')));
    S().edit(moveTo('a', 2), { transient: true });
    S().edit((d) => d);
    expect(S().pending).toBeNull();
    expect(S().past).toHaveLength(2);
  });
  it('cancel restores the start and drops ids made during the run', () => {
    const start = S().doc;
    S().edit(addItem(item('tmp')), { transient: true });
    S().select(['tmp']);
    S().cancel();
    expect(S().doc).toBe(start);
    expect(S().selection).toEqual([]);
    expect(S().past).toHaveLength(0);
  });
  it('undo during a drag commits the drag first, then undoes it', () => {
    S().edit(addItem(item('a')));
    S().edit(moveTo('a', 5), { transient: true });
    S().undo();
    expect(S().pending).toBeNull();
    expect(S().doc.items[0].pos.x).toBe(1);
    S().redo();
    expect(S().doc.items[0].pos.x).toBe(5);
  });
  it('redo during a drag commits the drag (which clears redo)', () => {
    S().edit(addItem(item('a')));
    S().edit(moveTo('a', 2));
    S().undo();
    S().edit(moveTo('a', 7), { transient: true });
    S().redo();
    expect(S().pending).toBeNull();
    expect(S().doc.items[0].pos.x).toBe(7);
    expect(S().future).toHaveLength(0);
  });
  it('commit and cancel with nothing pending do nothing', () => {
    const s0 = S();
    S().commit();
    S().cancel();
    expect(S()).toBe(s0);
  });
});

describe('selection, hover and level stay valid', () => {
  it('deleting a selected id prunes it; other ids stay', () => {
    S().edit(addItem(item('a')));
    S().edit(addItem(item('b')));
    S().select(['a', 'b', 'not-in-doc']);
    S().setHover('a');
    S().edit(remove('a'));
    expect(S().selection).toEqual(['b', 'not-in-doc']);
    expect(S().hover).toBeNull();
  });
  it('undoing an add prunes the selection; redo does not bring it back', () => {
    S().edit(addItem(item('a')));
    S().select(['a']);
    S().undo();
    expect(S().selection).toEqual([]);
  });
  it('select dedupes; additive unions; toggle adds and removes', () => {
    S().select(['a', 'a', 'b']);
    expect(S().selection).toEqual(['a', 'b']);
    S().select(['c'], true);
    expect(S().selection).toEqual(['a', 'b', 'c']);
    S().toggleSelect('b');
    expect(S().selection).toEqual(['a', 'c']);
    S().toggleSelect('b');
    expect(S().selection).toEqual(['a', 'c', 'b']);
  });
  it('level is clamped to the doc and follows story changes', () => {
    S().setLevel(1);
    expect(S().level).toBe(0); // 1 story
    S().edit((d) => ({ ...d, footprint: { ...d.footprint, stories: 2 } }));
    S().setLevel(5);
    expect(S().level).toBe(1);
    S().setLevel(Number.NaN);
    expect(S().level).toBe(0);
    S().setLevel(1);
    S().undo(); // back to 1 story
    expect(S().level).toBe(0);
    expect(clampLevel(-3, S().doc)).toBe(0);
  });
  it('load resets history, selection and level', () => {
    S().edit(addItem(item('a')));
    S().select(['a']);
    S().load(blankDoc({ w: 5, d: 5 }));
    expect(S().past).toHaveLength(0);
    expect(S().selection).toEqual([]);
    expect(S().level).toBe(0);
  });
  it('cutaway is non-negative or null; tool and placing exclude each other', () => {
    S().setCutaway(-2);
    expect(S().cutaway).toBe(0);
    S().setCutaway(Number.NaN);
    expect(S().cutaway).toBeNull();
    S().setPlacing('bed.queen');
    expect(S().tool).toBe('select');
    S().setTool('wall');
    expect(S().placing).toBeNull();
  });
});

describe('sameDoc', () => {
  it('ignores updatedAt only', () => {
    const a = blankDoc({ w: 5, d: 5 });
    expect(sameDoc(a, { ...a, meta: { ...a.meta, updatedAt: 'x' } })).toBe(true);
    expect(sameDoc(a, { ...a, name: 'other' })).toBe(false);
    expect(sameDoc(a, { ...a, meta: { ...a.meta, lotId: 'L1' } })).toBe(false);
    expect(sameDoc(a, { ...a, items: [item('a')] })).toBe(false);
  });
});

describe('load repairs or refuses broken docs (QA #2)', () => {
  const nanDoc = (): DesignDoc => {
    const d = blankDoc({ w: 6, d: 5 });
    return { ...d, footprint: { ...d.footprint, w: NaN, d: NaN, ceiling: NaN } };
  };
  it('cut-away starts at 1.2 m', () => {
    expect(DEFAULT_CUTAWAY).toBe(1.2);
    expect(useDesign.getInitialState().cutaway).toBe(1.2);
  });
  it('returns the same object for a sound doc', () => {
    const d = blankDoc({ w: 6, d: 5 });
    expect(repairDoc(d)).toBe(d);
  });
  it('rebuilds a NaN footprint from the exterior walls', () => {
    const r = repairDoc(nanDoc())!;
    expect(r.footprint.w).toBeCloseTo(6, 6);
    expect(r.footprint.d).toBeCloseTo(5, 6);
    expect(r.footprint.ceiling).toBe(2.74);
  });
  it('refuses a NaN footprint with no walls to rebuild from, and load keeps the current doc', () => {
    const bad = { ...nanDoc(), walls: [] };
    expect(repairDoc(bad)).toBeNull();
    const zero = blankDoc({ w: 6, d: 5 });
    expect(repairDoc({ ...zero, walls: [], footprint: { ...zero.footprint, w: 0 } })).toBeNull();
    const before = S().doc;
    expect(S().load(bad)).toBe(false);
    expect(S().doc).toBe(before);
    expect(S().load(null as unknown as DesignDoc)).toBe(false);
  });
  it('scrubs NaN from walls, openings, items and rooms', () => {
    const d = blankDoc({ w: 6, d: 5 });
    const broken: DesignDoc = {
      ...d,
      walls: [...d.walls, { id: 'wbad', level: 0, a: { x: NaN, y: 1 }, b: { x: 2, y: 1 }, thickness: 0.1, kind: 'interior' }],
      openings: [
        { id: 'o1', wallId: d.walls[0].id, kind: 'window', type: 'window.casement', t: 1, width: 0.9, height: NaN, sill: NaN },
        { id: 'o2', wallId: 'wbad', kind: 'door', type: 'door.single', t: 1, width: 0.9, height: 2, sill: 0 },
        { id: 'o3', wallId: d.walls[1].id, kind: 'door', type: 'door.single', t: NaN, width: 0.9, height: 2, sill: 0 },
      ],
      items: [
        item('ok', 2, 2),
        { ...item('pos'), pos: { x: NaN, y: 3 }, rot: NaN, elev: NaN },
        { ...item('size'), size: { w: NaN, d: 1, h: 1 } },
      ],
      rooms: [...d.rooms, { id: 'rbad', level: 0, name: 'X', kind: 'other', seed: { x: 1, y: Infinity } }],
    };
    expect(S().load(broken)).toBe(true);
    const r = S().doc;
    expect(r.walls.map((w) => w.id)).not.toContain('wbad');
    expect(r.openings.map((o) => o.id)).toEqual(['o1']);
    expect(r.openings[0].height).toBe(1.2);
    expect(r.openings[0].sill).toBe(0.9);
    expect(r.items.map((i) => i.id)).toEqual(['ok', 'pos']);
    expect(r.items[1]).toMatchObject({ pos: { x: 3, y: 2.5 }, rot: 0, elev: 0 });
    expect(r.rooms.map((x) => x.id)).not.toContain('rbad');
    expect(JSON.stringify(r)).not.toContain('null');
  });
});
