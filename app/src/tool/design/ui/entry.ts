// Opening the studio from a tested lot (Test Site's site view and the full-screen 3D view). Kept small: it is in
// the tool's main chunk. The studio itself (Studio.tsx and the views) loads only once opened.
// The design: the last one saved for this lot, else the rules lane's lotLink (sized to what fits, with the lot's
// limits), else a blank box the size of the tested unit.
import { blankDoc, mOf, type DesignDoc } from '../model';
import { useDesign } from '../store';
import type { LotRecord } from '../../../lib/lot/types';
import type { LotResult } from '../../test/useLotResult';
import { loadLane, pick } from './lanes';
import { latestForLot, soundDoc } from './saved';
import { useStudio } from './shell';
import { useTool } from '../../store';

/** Test Site can open the studio for a new detached cottage with a box on the lot. */
export const canDesign = (r: LotResult) => r.unit.type === 'detached_new' && !!r.site.unit;

/** "5459 BEACON ST" -> "5459 Beacon St" (the lot files keep county capitals); mixed case is left alone. */
const titled = (s: string) => (s === s.toUpperCase() ? s.toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase()) : s);
export const addressOf = (record: LotRecord) => (record.lot.address ? titled(record.lot.address) : record.lot.id);

/** A blank box the size of the tested unit (long side across the plan), tagged with the lot. */
export function blankForLot(record: LotRecord, r: LotResult): DesignDoc {
  const ok = (n: unknown, d: number) => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : d);
  const a = ok(r.unit.width, 20), b = ok(r.unit.depth, 30);
  const long = Math.max(a, b), short = Math.min(a, b);
  const doc = blankDoc({ w: mOf(long), d: mOf(short), stories: r.unit.stories === 2 ? 2 : 1 }, `${addressOf(record)} cottage`);
  return { ...doc, meta: { ...doc.meta, source: 'lot', lotId: record.lot.id, tract: record.lot.tract, place: record.lot.place } };
}

/** The design to open for this lot (see the file note). `fresh` skips the saved one. */
export async function docForLot(record: LotRecord, r: LotResult, fresh = false): Promise<DesignDoc> {
  if (!fresh) {
    const saved = latestForLot(record.lot.id);
    if (saved) return saved;
  }
  try {
    const mod = await loadLane('lotLink');
    // rules/lotLink.ts: docFromLot(record, unit, scenario, opts): the unit as the engine takes it (r.input carries
    // the tested sides, stories and height) under the scenario the lot was tested with.
    const make = pick<(...a: unknown[]) => unknown>(mod, ['docFromLot']);
    if (make) {
      // (catalog.ts pulls in three: loaded here, not in the tool's main chunk)
      const [{ itemsOf }, catMod] = await Promise.all([import('./catalog'), loadLane('catalog')]);
      const cat = itemsOf(catMod);
      const out = (await make(record, r.input ?? r.unit, r.scenario, cat ? { catalog: cat } : {})) as DesignDoc | { doc: DesignDoc } | null;
      const doc = out && 'doc' in out ? out.doc : (out as DesignDoc | null);
      if (doc && doc.version === 1 && doc.footprint && soundDoc(doc)) return { ...doc, meta: { ...doc.meta, source: 'lot', lotId: record.lot.id, tract: doc.meta.tract ?? record.lot.tract, place: doc.meta.place ?? record.lot.place } };
      if (doc) console.warn('[design] the lot design has sizes that are not numbers; using a blank box');
    }
  } catch (e) {
    console.warn('[design] lotLink failed, using a blank box', e);
  }
  return blankForLot(record, r);
}

/** Open the studio over the tool for this lot (closes the full-screen 3D view first). */
export async function openFromLot(record: LotRecord, r: LotResult) {
  let doc = await docForLot(record, r);
  // The store refuses a design it cannot repair: the blank box the size of the tested unit instead.
  if (useDesign.getState().load(doc) === false) {
    doc = blankForLot(record, r);
    if (useDesign.getState().load(doc) === false) return;
  }
  useTool.getState().setRenderOpen(false);
  useStudio.getState().openStudio({ origin: 'lot', lot: { record, r, address: addressOf(record) } });
}
