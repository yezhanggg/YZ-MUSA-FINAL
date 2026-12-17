import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { blankDoc, type DesignDoc } from './model';
import { addItem, addOpening, addWall, setRoom } from './ops';
import {
  DOC_VERSION, FORMAT, INDEX_KEY, KEY_PREFIX, compactDoc, decodeShare, deleteDesign, docFromHash, encodeShare, exportFilename,
  exportJSON, importFile, importJSON, listDesigns, loadDesign, memoryStorage, saveDesign, shareCodeFromHash, shareURL, slotOf,
  startAutosave, validateDoc,
} from './persist';
import { useDesign } from './store';

/** A furnished doc: partition, door, window, two items, two rooms, finishes, a lot link. */
function sample(lotId?: string): DesignDoc {
  let d = blankDoc({ w: 7.3, d: 6.1 }, 'Garden cottage');
  d = addWall(d, { x: 3, y: 0.075 }, { x: 3, y: 6.025 }, { id: 'part' });
  d = addOpening(d, d.walls[2].id, 'door.single', 2, { kind: 'door', width: 0.9, height: 2.03 }, { id: 'door' });
  d = addOpening(d, d.walls[0].id, 'window.casement', 5, { kind: 'window', width: 1.2, height: 1.2, sill: 0.9 }, { id: 'win' });
  d = addItem(d, 'bed.queen', { x: 5.2, y: 1.2 }, { size: { w: 1.6, d: 2.1, h: 0.6 } }, { id: 'bed', label: 'KEY VISUAL ARTWORK' });
  d = addItem(d, 'chair', { x: 1.5, y: 3 }, { size: { w: 0.6, d: 0.6, h: 0.9 } }, { id: 'chair', rot: 0.7854 });
  d = setRoom(d, { seed: { x: 1.5, y: 3 }, kind: 'living' });
  d = { ...d, finishes: { exterior: 'siding.lap.white', defaultFloor: 'floor.oak' }, meta: { ...d.meta, ...(lotId ? { lotId, source: 'lot' as const } : {}) } };
  return d;
}

describe('validateDoc', () => {
  it('accepts a good doc unchanged in content', () => {
    const d = sample('L1');
    const r = validateDoc(JSON.parse(JSON.stringify(d)));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.warnings).toEqual([]);
    expect(r.doc).toEqual(d);
  });
  it('rejects malformed input with a plain message', () => {
    for (const bad of [null, 3, 'x', [], {}, { version: 2, footprint: { w: 5, d: 5 }, walls: [], items: [] }]) {
      const r = validateDoc(bad);
      expect(r.ok).toBe(false);
    }
    const v2 = validateDoc({ version: 2 });
    expect(!v2.ok && v2.error).toMatch(/newer version/);
    const nofp = validateDoc({ version: 1, walls: [], items: [] });
    expect(!nofp.ok && nofp.error).toMatch(/footprint/);
    const walls = validateDoc({ version: 1, footprint: { w: 5, d: 5 }, walls: 'no', items: [] });
    expect(!walls.ok && walls.error).toMatch(/walls/);
    const huge = validateDoc({ version: 1, footprint: { w: 500, d: 5 }, walls: [], items: [] });
    expect(huge.ok).toBe(false);
  });
  it('repairs: drops broken entries and dangling openings, renames duplicate ids, clamps numbers, strips unknown fields', () => {
    const d = sample() as unknown as Record<string, unknown> & DesignDoc;
    const raw = JSON.parse(JSON.stringify(d));
    raw.walls.push({ id: 'bad', a: { x: 'nope', y: 0 }, b: { x: 1, y: 1 } });
    raw.openings.push({ id: 'o-x', wallId: 'missing', kind: 'door', t: 1, width: 0.9, height: 2 });
    raw.items.push({ ...raw.items[0] }); // duplicate id
    raw.items.push({ id: 'neg', type: 'x', pos: { x: 1, y: 1 }, size: { w: -1, d: 1, h: 1 } });
    raw.items[0].evil = '<script>';
    raw.footprint.ceiling = 99;
    raw.rooms[0].kind = 'dungeon';
    const r = validateDoc(raw);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.doc.walls).toHaveLength(d.walls.length);
    expect(r.doc.openings).toHaveLength(d.openings.length);
    expect(r.doc.items).toHaveLength(d.items.length + 1);
    const ids = r.doc.items.map((i) => i.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect((r.doc.items[0] as unknown as Record<string, unknown>).evil).toBeUndefined();
    expect(r.doc.footprint.ceiling).toBe(6);
    expect(r.doc.rooms[0].kind).toBe('other');
    expect(r.warnings.join(' ')).toMatch(/Dropped 1 unreadable wall/);
    expect(r.warnings.join(' ')).toMatch(/Dropped 2 unreadable openings|Dropped 1 unreadable opening/);
    expect(r.warnings.join(' ')).toMatch(/Renamed 1 duplicate id/);
  });
  it('fills defaults for optional fields (old or hand-written files)', () => {
    const r = validateDoc({ version: 1, footprint: { w: 6, d: 5 }, walls: [{ a: { x: 0, y: 0 }, b: { x: 6, y: 0 } }], items: [] });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.doc.footprint).toMatchObject({ stories: 1, ceiling: 2.74, roof: { form: 'gable', ridgeAxis: 'x' } });
    expect(r.doc.walls[0]).toMatchObject({ kind: 'interior', thickness: 0.1, level: 0 });
    expect(r.doc.walls[0].id).toBeTruthy();
    expect(r.doc.openings).toEqual([]);
    expect(r.doc.rooms).toEqual([]);
    expect(r.doc.name).toBe('Imported design');
    expect(r.doc.meta.source).toBe('import');
  });
  it('keeps lot limits (any positive number) and finish picks (any string)', () => {
    const d = sample();
    const raw = JSON.parse(JSON.stringify({ ...d, footprint: { ...d.footprint, limits: { maxW: 8, maxFootprintM2: 60, bad: -1 } }, finishes: { ...d.finishes, counters: 'counter.quartz', n: 3 } }));
    const r = validateDoc(raw);
    expect(r.ok && r.doc.footprint.limits).toEqual({ maxW: 8, maxFootprintM2: 60 });
    expect(r.ok && r.doc.finishes).toEqual({ exterior: 'siding.lap.white', defaultFloor: 'floor.oak', counters: 'counter.quartz' });
  });
});

describe('JSON export / import', () => {
  it('round trips through the envelope', () => {
    const d = sample('L9');
    const text = exportJSON(d);
    const env = JSON.parse(text);
    expect(env).toMatchObject({ format: FORMAT, version: DOC_VERSION });
    const r = importJSON(text);
    expect(r.ok && r.doc).toEqual(d);
  });
  it('accepts a bare doc; rejects junk, other formats, newer versions, empty and oversized files', () => {
    const d = sample();
    expect(importJSON(JSON.stringify(d)).ok).toBe(true);
    expect(importJSON('{oops').ok).toBe(false);
    expect(importJSON('').ok).toBe(false);
    const other = importJSON(JSON.stringify({ format: 'something-else', version: 1, doc: d }));
    expect(!other.ok && other.error).toMatch(/not a cottage design/);
    const newer = importJSON(JSON.stringify({ format: FORMAT, version: 3, doc: d }));
    expect(!newer.ok && newer.error).toMatch(/newer version/);
    expect(importJSON('x'.repeat(5_000_001)).ok).toBe(false);
  });
  it('imports from a File/Blob', async () => {
    const r = await importFile(new Blob([exportJSON(sample())]));
    expect(r.ok).toBe(true);
  });
  it('names export files from the design name', () => {
    expect(exportFilename(sample())).toMatch(/^garden-cottage-\d{4}-\d{2}-\d{2}\.design\.json$/);
  });
});

describe('browser saves', () => {
  it('slots by lot id or standalone', () => {
    expect(slotOf(sample('42-001'))).toBe('lot:42-001');
    expect(slotOf(sample())).toBe('standalone');
    expect(slotOf('7')).toBe('lot:7');
    expect(slotOf(null)).toBe('standalone');
  });
  it('save, list (newest first), load, delete', () => {
    const st = memoryStorage();
    const a = { ...sample('A'), meta: { ...sample('A').meta, updatedAt: '2026-12-01T00:00:00.000Z' } };
    const b = { ...sample(), meta: { ...sample().meta, updatedAt: '2026-12-02T00:00:00.000Z' } };
    expect(saveDesign(a, { storage: st })).toBe(true);
    expect(saveDesign(b, { storage: st })).toBe(true);
    expect(listDesigns(st).map((m) => m.slot)).toEqual(['standalone', 'lot:A']);
    expect(listDesigns(st)[1]).toMatchObject({ lotId: 'A', name: 'Garden cottage', items: 2 });
    expect(loadDesign('lot:A', st)).toEqual(a);
    saveDesign(b, { storage: st }); // re-save does not duplicate
    expect(listDesigns(st)).toHaveLength(2);
    deleteDesign('lot:A', st);
    expect(loadDesign('lot:A', st)).toBeNull();
    expect(listDesigns(st).map((m) => m.slot)).toEqual(['standalone']);
  });
  it('heals the index when a slot vanished and ignores corrupt slots', () => {
    const st = memoryStorage();
    saveDesign(sample('A'), { storage: st });
    st.removeItem(KEY_PREFIX + 'lot:A');
    expect(listDesigns(st)).toEqual([]);
    expect(JSON.parse(st.getItem(INDEX_KEY)!)).toEqual([]);
    st.setItem(KEY_PREFIX + 'standalone', '{not json');
    expect(loadDesign('standalone', st)).toBeNull();
    st.setItem(INDEX_KEY, 'garbage');
    expect(listDesigns(st)).toEqual([]);
  });
  it('returns false when storage refuses (quota)', () => {
    const st = { getItem: () => null, setItem: () => { throw new Error('QuotaExceededError'); }, removeItem: () => {} };
    expect(saveDesign(sample(), { storage: st })).toBe(false);
  });
});

describe('autosave', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useDesign.getState().load(sample('auto'));
  });
  afterEach(() => vi.useRealTimers());

  it('debounces edits into one save, waits for drags to end, skips load()', () => {
    const st = memoryStorage();
    const saves: DesignDoc[] = [];
    const stop = startAutosave({ storage: st, delayMs: 500, onSave: (ok, d) => ok && saves.push(d) });
    const S = useDesign.getState;
    S().edit((d) => ({ ...d, name: 'One' }));
    S().edit((d) => ({ ...d, name: 'Two' }));
    vi.advanceTimersByTime(499);
    expect(saves).toHaveLength(0);
    vi.advanceTimersByTime(1);
    expect(saves.map((d) => d.name)).toEqual(['Two']);
    // Drag: nothing while moving, one save after release.
    S().edit((d) => ({ ...d, name: 'drag 1' }), { transient: true });
    S().edit((d) => ({ ...d, name: 'drag 2' }), { transient: true });
    vi.advanceTimersByTime(2000);
    expect(saves).toHaveLength(1);
    S().commit();
    vi.advanceTimersByTime(500);
    expect(saves.map((d) => d.name)).toEqual(['Two', 'drag 2']);
    // Loading another design is not a change.
    S().load(sample('other'));
    vi.advanceTimersByTime(2000);
    expect(saves).toHaveLength(2);
    expect(loadDesign('lot:auto', st)!.name).toBe('drag 2');
    stop();
  });
  it('stop() flushes a pending save', () => {
    const st = memoryStorage();
    const stop = startAutosave({ storage: st, delayMs: 10_000 });
    useDesign.getState().edit((d) => ({ ...d, name: 'Flushed' }));
    stop();
    expect(loadDesign('lot:auto', st)!.name).toBe('Flushed');
  });
});

describe('share links', () => {
  it('compacts ids and numbers', () => {
    const c = compactDoc(sample()) as DesignDoc;
    expect(c.walls[0].id).toBe('w1');
    expect(c.openings[0].wallId).toMatch(/^w\d+$/);
    expect(c.items[1].rot).toBe(0.7854);
    expect((c.meta as Partial<DesignDoc['meta']>).createdAt).toBeUndefined();
  });
  it('round trips with compression (z) and is short', async () => {
    const d = sample('L5');
    const code = await encodeShare(d);
    expect(code[0]).toBe('z');
    expect(code.length).toBeLessThan(JSON.stringify(d).length / 2);
    const r = await decodeShare(code);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.doc.items.map((i) => i.type)).toEqual(d.items.map((i) => i.type));
    expect(r.doc.items[0].pos).toEqual({ x: 5.2, y: 1.2 });
    expect(r.doc.openings).toHaveLength(2);
    expect(r.doc.openings.every((o) => r.doc.walls.some((w) => w.id === o.wallId))).toBe(true);
    expect(r.doc.meta.lotId).toBe('L5');
    expect(r.doc.finishes).toEqual(d.finishes);
  });
  it('falls back to plain base64url JSON (j) without CompressionStream', async () => {
    const saved = globalThis.CompressionStream;
    // @ts-expect-error simulate an old browser
    delete globalThis.CompressionStream;
    try {
      const code = await encodeShare(sample());
      expect(code[0]).toBe('j');
      const r = await decodeShare(code);
      expect(r.ok).toBe(true);
    } finally {
      globalThis.CompressionStream = saved;
    }
  });
  it('rejects broken codes', async () => {
    for (const bad of ['', 'z', 'q123', 'z!!!', 'zAAAA', 'j' + btoa('{"version":1}')]) {
      const r = await decodeShare(bad);
      expect(r.ok).toBe(false);
    }
  });
  it('builds and reads #/design?d= hashes', async () => {
    const url = await shareURL(sample(), 'https://pa-adu.vercel.app/');
    expect(url).toMatch(/^https:\/\/pa-adu\.vercel\.app\/#\/design\?d=z[A-Za-z0-9_-]+$/);
    const hash = url.slice(url.indexOf('#'));
    expect(shareCodeFromHash(hash)).toBe(hash.split('d=')[1]);
    expect(shareCodeFromHash('#/design?lot=1&d=jAB')).toBe('jAB');
    expect(shareCodeFromHash('#/tool?d=zAB')).toBeNull();
    expect(shareCodeFromHash('#/design')).toBeNull();
    const r = await docFromHash(hash);
    expect(r?.ok).toBe(true);
    expect(await docFromHash('#/slides')).toBeNull();
  });
});

describe('broken footprints never load or save (QA #2)', () => {
  const nanDoc = (): DesignDoc => {
    const d = blankDoc({ w: 6, d: 5 });
    return { ...d, meta: { ...d.meta, lotId: 'LNAN' }, footprint: { ...d.footprint, w: NaN, d: NaN } };
  };
  it('validateDoc rejects non-finite or non-positive w/d, raw or after JSON (NaN -> null)', () => {
    expect(validateDoc(nanDoc()).ok).toBe(false);
    expect(importJSON(JSON.stringify(nanDoc())).ok).toBe(false);
    const d = blankDoc({ w: 6, d: 5 });
    for (const w of [0, -3, Infinity, undefined, '6']) expect(validateDoc({ ...d, footprint: { ...d.footprint, w } }).ok).toBe(false);
  });
  it('repairs a NaN ceiling and drops NaN walls/items', () => {
    const d = blankDoc({ w: 6, d: 5 });
    const x = JSON.parse(JSON.stringify({
      ...d,
      footprint: { ...d.footprint, ceiling: NaN },
      walls: [...d.walls, { id: 'wn', level: 0, a: { x: NaN, y: 0 }, b: { x: 1, y: 1 }, thickness: 0.1, kind: 'interior' }],
      items: [{ id: 'in', type: 'sofa', level: 0, pos: { x: NaN, y: 1 }, rot: 0, size: { w: 1, d: 1, h: 1 }, elev: 0 }],
    }));
    const r = validateDoc(x);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.doc.footprint.ceiling).toBe(2.74);
    expect(r.doc.walls).toHaveLength(4);
    expect(r.doc.items).toHaveLength(0);
  });
  it('a NaN doc in storage does not load, and saveDesign refuses to write one', () => {
    const st = memoryStorage();
    expect(saveDesign(nanDoc(), { storage: st })).toBe(false);
    expect(st.keys()).toHaveLength(0);
    st.setItem(KEY_PREFIX + 'lot:LNAN', JSON.stringify(nanDoc()));
    expect(loadDesign('lot:LNAN', st)).toBeNull();
  });
});
