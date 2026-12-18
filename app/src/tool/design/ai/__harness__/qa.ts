// Dev-only QA for the AI lane (not part of the app build). Loaded into the running studio page with
//   await import('/src/tool/design/ai/__harness__/qa.ts')
// so it shares the page's store and catalog. Calls the real /api/design, repairs the answer exactly as the panels do,
// runs the rules lane's checks and scores the result: rooms, furniture backed to walls, overlaps, doors, checks.
import { blankDoc, type DesignDoc, type Footprint, type Item, type Wall } from '../../model';
import type { CatalogItem } from '../../contracts';
import { useDesign } from '../../store';
import { useStudio } from '../../ui/shell';
import { runChecks } from '../../rules/checks';
import { lookupOf, roleOf, type Role } from '../../rules/roles';
import { loadCatalog, loadFinishIds } from '../sources';
import { compactDoc, summarizeCatalog, type DesignResponse, type DesignUsage, type FurnishMode } from '../schema';
import { applyFurnish, planToDoc, type RepairReport } from '../repair';

const FT = 0.3048;
let CAT: CatalogItem[] = [];
let FIN: string[] = [];

export async function setup() {
  CAT = await loadCatalog();
  FIN = await loadFinishIds();
  return { catalog: CAT.length, finishes: FIN.length, openings: CAT.filter((c) => c.opening || c.category === 'door' || c.category === 'window').length };
}

/** Pieces whose back belongs on a wall. */
const BACKED: ReadonlySet<Role> = new Set(['bed', 'sofa', 'storage', 'counter', 'fridge', 'range', 'dishwasher', 'sink', 'toilet', 'lav', 'tub', 'desk', 'media', 'laundry', 'wallcab', 'hood', 'ac', 'art']);

function segDist(p: { x: number; y: number }, w: Wall) {
  const dx = w.b.x - w.a.x;
  const dy = w.b.y - w.a.y;
  const L2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((p.x - w.a.x) * dx + (p.y - w.a.y) * dy) / L2));
  return Math.hypot(p.x - (w.a.x + dx * t), p.y - (w.a.y + dy * t));
}

/** Distance from the middle of the item's back edge to the nearest wall face (metres). */
export function backGap(it: Item, walls: Wall[]) {
  const fx = -Math.sin(it.rot);
  const fy = Math.cos(it.rot); // front direction (rot 0 faces +y)
  const back = { x: it.pos.x - (fx * it.size.d) / 2, y: it.pos.y - (fy * it.size.d) / 2 };
  let best = Infinity;
  for (const w of walls) best = Math.min(best, segDist(back, w) - w.thickness / 2);
  return best;
}

export interface Score {
  score: number;
  rooms: { name: string; kind: string }[];
  items: number;
  backed: number;
  shouldBack: number;
  unbacked: string[];
  checks: { error: number; warn: number; info: number };
  errors: string[];
  warns: string[];
  report?: Pick<RepairReport, 'droppedItems' | 'droppedOpenings' | 'droppedWalls' | 'movedItems' | 'overlaps' | 'crossing'>;
  program: string[];
}

/** Brief expectations: room kinds that must be there. */
export type Need = Partial<Record<'bedroom' | 'bath' | 'kitchen' | 'office' | 'living', number>>;

export function scoreDoc(doc: DesignDoc, level: number, opts: { accessible?: boolean; need?: Need; report?: RepairReport } = {}): Score {
  const look = lookupOf(CAT);
  const walls = doc.walls.filter((w) => w.level === level);
  const items = doc.items.filter((i) => i.level === level);
  const checks = runChecks(doc, CAT, { accessible: opts.accessible }).filter((c) => !c.id.startsWith('lot.'));
  const errs = checks.filter((c) => c.severity === 'error');
  const warns = checks.filter((c) => c.severity === 'warn');
  const shouldBack = items.filter((i) => {
    const c = look(i.type);
    return BACKED.has(roleOf(i.type, c)) && c?.mount !== 'ceiling';
  });
  const unbacked = shouldBack.filter((i) => backGap(i, walls) > 0.1);
  const rooms = doc.rooms.filter((r) => r.level === level);
  const program: string[] = [];
  for (const [k, n] of Object.entries(opts.need ?? {})) {
    const have = rooms.filter((r) => r.kind === k || (k === 'living' && r.kind === 'studio') || (k === 'kitchen' && /kitchen/i.test(r.name))).length;
    if (have < (n ?? 0)) program.push(`missing ${k} (${have}/${n})`);
  }
  const r = opts.report;
  const backedFrac = shouldBack.length ? 1 - unbacked.length / shouldBack.length : 1;
  let score = 100 - 8 * errs.length - 2 * Math.min(10, warns.length) - 25 * (1 - backedFrac) - 10 * program.length;
  if (r) score -= 4 * r.overlaps + 4 * r.crossing + 1 * Math.min(10, r.movedItems) + 2 * Math.min(5, r.droppedOpenings) + 1 * Math.min(5, r.droppedItems);
  return {
    score: Math.max(0, Math.round(score)),
    rooms: rooms.map((x) => ({ name: x.name, kind: x.kind })),
    items: items.length,
    backed: shouldBack.length - unbacked.length,
    shouldBack: shouldBack.length,
    unbacked: unbacked.map((i) => `${i.type}@${i.pos.x.toFixed(2)},${i.pos.y.toFixed(2)} r${Math.round((i.rot * 180) / Math.PI)} gap ${backGap(i, walls).toFixed(2)}`),
    checks: { error: errs.length, warn: warns.length, info: checks.length - errs.length - warns.length },
    errors: errs.map((c) => `${c.id}: ${c.text}`),
    warns: warns.map((c) => `${c.id}: ${c.text}`),
    report: r && { droppedItems: r.droppedItems, droppedOpenings: r.droppedOpenings, droppedWalls: r.droppedWalls, movedItems: r.movedItems, overlaps: r.overlaps, crossing: r.crossing },
    program,
  };
}

async function post(body: unknown): Promise<{ res: DesignResponse; ms: number }> {
  const t0 = performance.now();
  const r = await fetch('/api/design', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const res = (await r.json()) as DesignResponse;
  return { res, ms: Math.round(performance.now() - t0) };
}

export interface FurnishCase {
  wFt: number;
  dFt: number;
  stories?: Footprint['stories'];
  brief: string;
  variant: number;
  level?: number;
  accessible?: boolean;
  need?: Need;
  mode?: FurnishMode;
  /** Start from this doc (e.g. level 0 already designed) instead of a blank shell. */
  base?: DesignDoc;
}

export async function furnishCase(c: FurnishCase) {
  const level = c.level ?? 0;
  const mode = c.mode ?? 'layout';
  const doc = c.base ?? blankDoc({ w: c.wFt * FT, d: c.dFt * FT, stories: c.stories ?? 1 }, c.brief.slice(0, 40));
  const body = { action: 'furnish', doc: compactDoc(doc, level), brief: c.brief, mode, variant: c.variant, catalog: summarizeCatalog(CAT), finishes: FIN };
  const { res, ms } = await post(body);
  if (res.type !== 'furnish') return { ok: false as const, res, ms };
  const { doc: out, report } = applyFurnish(doc, res.option, CAT, { mode, level });
  const score = scoreDoc(out, level, { accessible: c.accessible, need: c.need, report });
  // The same answer through the repair as it was before D10b: the repair-side before/after on identical input.
  const orig = (await import('./repair_orig')).applyFurnish(doc, res.option, CAT, { mode, level });
  const scoreOrig = scoreDoc(orig.doc, level, { accessible: c.accessible, need: c.need, report: orig.report });
  return { ok: true as const, ms, usage: res.usage as DesignUsage | undefined, model: res.model, option: res.option, doc: out, report, score, scoreOrig, docOrig: orig.doc };
}

export interface ImportCase {
  b64: string;
  width: number;
  height: number;
  truth: { w_ft: number; d_ft: number; interior: number; doors: number; windows: number; rooms: number };
  knownWidthM?: number;
}

export async function importCase(c: ImportCase) {
  const { res, ms } = await post({ action: 'import', data: c.b64, mediaType: 'image/png', width: c.width, height: c.height, ...(c.knownWidthM ? { knownWidthM: c.knownWidthM } : {}) });
  if (res.type !== 'import') return { ok: false as const, res, ms };
  const out = planToDoc(res.plan, { catalog: CAT });
  const orig = (await import('./repair_orig')).planToDoc(res.plan, { catalog: CAT });
  const origSize = { wFt: +(orig.doc.footprint.w / FT).toFixed(2), dFt: +(orig.doc.footprint.d / FT).toFixed(2), source: orig.scale.source };
  const d = out.doc;
  const wFt = d.footprint.w / FT;
  const dFt = d.footprint.d / FT;
  const doors = d.openings.filter((o) => o.kind !== 'window').length;
  const windows = d.openings.filter((o) => o.kind === 'window').length;
  const interior = d.walls.filter((w) => w.kind === 'interior').length;
  const sizeErr = Math.max(Math.abs(wFt - c.truth.w_ft) / c.truth.w_ft, Math.abs(dFt - c.truth.d_ft) / c.truth.d_ft);
  const checks = runChecks(d, CAT).filter((x) => !x.id.startsWith('lot.'));
  let score = 100 - Math.min(40, sizeErr * 200) - 6 * Math.abs(doors - c.truth.doors) - 4 * Math.abs(windows - c.truth.windows) - 8 * Math.abs(d.rooms.length - c.truth.rooms) - 3 * Math.min(5, Math.abs(interior - c.truth.interior));
  score -= 2 * checks.filter((x) => x.severity === 'error' && /wall|opening|room\.seed/.test(x.id)).length;
  return {
    ok: true as const,
    ms,
    usage: res.usage,
    raw: res.plan,
    doc: d,
    scale: out.scale,
    confidence: out.confidence,
    notes: out.notes,
    measured: { wFt: +wFt.toFixed(2), dFt: +dFt.toFixed(2), doors, windows, interior, rooms: d.rooms.map((r) => r.name) },
    sizeErrPct: +(sizeErr * 100).toFixed(1),
    origSize,
    checks: checks.map((x) => `${x.severity} ${x.id}: ${x.text}`),
    score: Math.max(0, Math.round(score)),
  };
}

/** Put a doc in the studio, full screen, in a view. */
export function show(doc: DesignDoc, view: 'plan' | '3d' | 'split' = 'split', level = 0) {
  const s = useDesign.getState();
  s.load(doc);
  s.setLevel(level);
  s.setView(view);
  s.setCamera('axon');
  useStudio.getState().openStudio({ origin: 'page' });
}

// ------------------------------------------------------------------ offline bench (no API): perturbed templates
// A rules-lane template is turned into the answer a model would give (walls by ref, openings by t, rooms by seed,
// items by centre) and then messed up the way model answers usually are: centres off by up to ~0.3 m, some pieces
// turned the wrong way. Repair must bring it back. `against` (when the schema has it) is filled for pieces the
// template backs onto a wall, as the tuned prompt asks the model to do.
function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

export async function benchCase(tplId: string, wFt: number, dFt: number, seed: number, opts: { against?: boolean; accessible?: boolean; need?: Need; jitter?: number; orig?: boolean } = {}) {
  const tm = await import('../../rules/templates');
  const tpl = tm.buildTemplate(tplId as never, { w: wFt * FT, d: dFt * FT }, { catalog: CAT });
  if (!tpl) return { ok: false as const, why: 'template does not fit' };
  const level = 0;
  const ext = tpl.walls.filter((w) => w.level === level && w.kind === 'exterior');
  const extIds = new Set(ext.map((w) => w.id));
  const base: DesignDoc = { ...tpl, walls: tpl.walls.filter((w) => w.kind === 'exterior'), openings: tpl.openings.filter((o) => extIds.has(o.wallId)), items: [], rooms: [] };
  const R = rng(seed);
  const J = opts.jitter ?? 0.3;
  const lvlWalls = tpl.walls.filter((w) => w.level === level);
  const items = tpl.items
    .filter((i) => i.level === level)
    .map((i) => {
      let rot = (i.rot * 180) / Math.PI;
      const r = R();
      if (r < 0.15) rot += 180;
      else if (r < 0.22) rot += 90;
      const near = lvlWalls.map((w) => ({ w, g: segDist({ x: i.pos.x - (-Math.sin(i.rot) * i.size.d) / 2, y: i.pos.y - (Math.cos(i.rot) * i.size.d) / 2 }, w) - w.thickness / 2 })).sort((a, b) => a.g - b.g)[0];
      return {
        type: i.type,
        x: i.pos.x + (R() * 2 - 1) * J,
        y: i.pos.y + (R() * 2 - 1) * J,
        rot: ((rot % 360) + 360) % 360,
        w: i.size.w,
        d: i.size.d,
        h: i.size.h,
        elev: i.elev > 0.05 ? i.elev : -1,
        finish: '',
        label: i.label ?? '',
        lift: !!i.lift,
        accent: !!i.accent,
        ...(opts.against ? { against: near && near.g < 0.06 ? near.w.id : '' } : {}),
      };
    });
  const option = {
    title: tplId,
    summary: '',
    walls: tpl.walls.filter((w) => w.level === level && w.kind === 'interior').map((w) => ({ ref: w.id, x1: w.a.x, y1: w.a.y, x2: w.b.x, y2: w.b.y })),
    openings: tpl.openings.filter((o) => !extIds.has(o.wallId) && lvlWalls.some((w) => w.id === o.wallId)).map((o) => ({ wall: o.wallId, kind: o.kind, type: o.type, t: o.t, width: o.width, swingLeft: !!o.swingLeft, hinge: (o.hinge ?? 'a') as 'a' | 'b' })),
    rooms: tpl.rooms.filter((r) => r.level === level).map((r) => ({ name: r.name, kind: r.kind, x: r.seed.x, y: r.seed.y, floor: '' })),
    items,
    finishes: { exterior: '', roof: '', trim: '', defaultFloor: '', defaultWall: '', cabinets: '', counters: '', backsplash: '', bathTile: '' },
    notes: [],
  };
  const apply = opts.orig ? (await import('./repair_orig')).applyFurnish : applyFurnish;
  const { doc, report } = apply(base, option as never, CAT, { mode: 'layout', level });
  const ref = scoreDoc(tpl, level, { accessible: opts.accessible, need: opts.need });
  return { ok: true as const, score: scoreDoc(doc, level, { accessible: opts.accessible, need: opts.need, report }), template: ref.score, doc };
}
