// Browser client for /api/design. furnish(): the brief -> repaired design options (offline: the rules lane's
// templates). importPlan(): a plan image/PDF -> a repaired DesignDoc in metres, with the trace for the preview.
// Nothing here touches the store; the panels apply a result with one store.edit() so one undo takes it back.
import type { FurnishRequest } from '../contracts';
import type { DesignDoc } from '../model';
import { applyFurnish, planToDoc, type CatalogLite, type ImportOpts, type PlanOutcome, type RepairReport } from './repair';
import { compactDoc, summarizeCatalog, VARIANTS, type DesignErrorCode, type DesignResponse, type DesignUsage, type FurnishMode, type FurnishOption, type ImportRaw } from './schema';
import { prepareImage, PrepareError, type Prepared } from './raster';
import { templateDoc, templatesPresent } from './sources';

export const ENDPOINT = '/api/design';

export interface ClientOpts {
  fetcher?: typeof fetch;
  endpoint?: string;
  signal?: AbortSignal;
  /**
   * furnishOptions: start the 2nd and later options this long after the first (ms), so they read the prompt cache the
   * first one writes (parallel requests cannot share a cache entry until one has started). Default 2500.
   */
  staggerMs?: number;
}

export type AiError = DesignErrorCode | 'offline' | 'aborted' | 'file';
export interface AiFailure {
  ok: false;
  error: AiError;
  message: string;
}

export interface FurnishResult {
  ok: true;
  /** Where it came from: the model, or the offline template. */
  source: 'ai' | 'template';
  option: FurnishOption;
  /** The repaired doc, built on the doc that was sent (re-run applyFurnish on the live doc when applying). */
  doc: DesignDoc;
  report: RepairReport;
  mode: FurnishMode;
  model?: string;
  /** Tokens and time of the model call, when the server reports them. */
  usage?: DesignUsage;
}

export interface FurnishArgs extends FurnishRequest {
  catalog: CatalogLite[];
  finishes?: string[];
  mode?: FurnishMode;
  level?: number;
  variant?: number;
}

const MESSAGES: Partial<Record<AiError, string>> = {
  not_configured: 'The design assistant is not set up on this server.',
  offline: 'The design assistant is not reachable from this page.',
  rate_limited: 'Too many requests. Try again in a few minutes.',
  aborted: 'Stopped.',
};

/** POST to the endpoint; network failures, 404s and non-JSON answers become 'offline'. */
async function post(body: unknown, opts: ClientOpts): Promise<DesignResponse | AiFailure> {
  const f = opts.fetcher ?? fetch;
  let res: Response;
  try {
    res = await f(opts.endpoint ?? ENDPOINT, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: opts.signal });
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') return { ok: false, error: 'aborted', message: MESSAGES.aborted! };
    return { ok: false, error: 'offline', message: MESSAGES.offline! };
  }
  let json: DesignResponse | null = null;
  try {
    json = (await res.json()) as DesignResponse;
  } catch {
    json = null;
  }
  if (!json || typeof json !== 'object' || !('type' in json)) return { ok: false, error: 'offline', message: res.status === 413 ? 'The file is too large to send.' : MESSAGES.offline! };
  return json;
}

const failure = (r: DesignResponse | AiFailure): AiFailure | null => {
  if ('ok' in r) return r;
  if (r.type === 'error') return { ok: false, error: r.error, message: r.message || MESSAGES[r.error] || 'Something went wrong.' };
  return null;
};

/** The server is not there or has no key: the offline path should take over. */
export const isOfflineError = (e: AiError) => e === 'offline' || e === 'not_configured';

/** One option from the model, repaired against the catalog and the doc. */
export async function furnish(req: FurnishArgs, opts: ClientOpts = {}): Promise<FurnishResult | AiFailure> {
  const mode = req.mode ?? 'layout';
  const level = req.level ?? 0;
  const body = {
    action: 'furnish' as const,
    doc: compactDoc(req.doc, level),
    brief: (req.rooms?.length ? `${req.brief.trim()}\nRooms wanted: ${req.rooms.join(', ')}.` : req.brief).slice(0, 1200),
    mode,
    variant: req.variant ?? 0,
    ...(req.budgetUsd ? { budgetUsd: req.budgetUsd } : {}),
    catalog: summarizeCatalog(req.catalog),
    finishes: req.finishes ?? [],
  };
  const r = await post(body, opts);
  const bad = failure(r);
  if (bad) return bad;
  if ('type' in r && r.type === 'furnish') {
    const { doc, report } = applyFurnish(req.doc, r.option, req.catalog, { mode, level });
    return { ok: true, source: 'ai', option: r.option, doc, report, mode, model: r.model, ...(r.usage ? { usage: r.usage } : {}) };
  }
  return { ok: false, error: 'upstream', message: 'Unexpected answer from the design assistant.' };
}

/** Offline furnish: the rules lane's template for this footprint, if that lane is there. */
export async function furnishOffline(req: FurnishArgs): Promise<FurnishResult | AiFailure> {
  const t = await templateDoc(req.doc, req.brief, req.catalog).catch(() => null);
  if (!t)
    return {
      ok: false,
      error: 'offline',
      message: templatesPresent()
        ? 'The design assistant is not available here, and none of the offline room templates fit this size.'
        : 'The design assistant is not available here, and the offline room templates are not installed yet.',
    };
  const cur = req.doc;
  const doc: DesignDoc = {
    ...t.doc,
    id: cur.id,
    name: cur.name,
    footprint: { ...t.doc.footprint, limits: cur.footprint.limits },
    meta: { ...cur.meta, source: 'template', updatedAt: new Date().toISOString() },
  };
  const empty = { exterior: '', roof: '', trim: '', defaultFloor: '', defaultWall: '', cabinets: '', counters: '', backsplash: '', bathTile: '' };
  return {
    ok: true,
    source: 'template',
    option: { title: t.name, summary: 'Built offline from a standard room template for this size.', walls: [], openings: [], rooms: [], items: [], finishes: empty, notes: [] },
    doc,
    report: { notes: [], droppedItems: 0, droppedOpenings: 0, droppedWalls: 0, movedItems: 0, overlaps: 0, crossing: 0 },
    mode: 'layout',
  };
}

/**
 * Up to `count` options in parallel (one design emphasis each). If the server is missing or has no key, the
 * offline template stands in. Options that fail for other reasons are left out; if all fail, the first failure.
 */
export async function furnishOptions(req: FurnishArgs, count = 3, opts: ClientOpts = {}): Promise<{ options: FurnishResult[]; failure: AiFailure | null }> {
  const n = Math.max(1, Math.min(VARIANTS.length, count));
  const first = furnish({ ...req, variant: 0 }, opts);
  const wait = opts.staggerMs ?? 2500;
  const gate = n > 1 && wait > 0 ? Promise.race([first.then(() => undefined), new Promise<void>((r) => setTimeout(r, wait))]) : Promise.resolve();
  const rest = Array.from({ length: n - 1 }, (_, k) => gate.then(() => (opts.signal?.aborted ? ({ ok: false, error: 'aborted', message: MESSAGES.aborted! } as AiFailure) : furnish({ ...req, variant: k + 1 }, opts))));
  const all = await Promise.all([first, ...rest]);
  const options = all.filter((r): r is FurnishResult => r.ok);
  const fails = all.filter((r): r is AiFailure => !r.ok);
  if (options.length) return { options, failure: null };
  if (fails.some((f) => f.error === 'aborted')) return { options: [], failure: fails.find((f) => f.error === 'aborted')! };
  if (fails.every((f) => isOfflineError(f.error))) {
    const off = await furnishOffline(req);
    return off.ok ? { options: [off], failure: { ...fails[0], message: `${fails[0].message} Showing an offline template instead.` } } : { options: [], failure: off };
  }
  return { options: [], failure: fails[0] };
}

/** Rebuild an AI option on the doc as it is NOW (the user may have edited while waiting). */
export function rebase(result: FurnishResult, liveDoc: DesignDoc, catalog: CatalogLite[], level = 0): DesignDoc {
  if (result.source === 'template') return { ...result.doc, id: liveDoc.id, name: liveDoc.name, meta: { ...liveDoc.meta, source: 'template', updatedAt: new Date().toISOString() } };
  return applyFurnish(liveDoc, result.option, catalog, { mode: result.mode, level }).doc;
}

// ------------------------------------------------------------------ import
export interface ImportOk {
  ok: true;
  raw: ImportRaw;
  image: Prepared;
  outcome: PlanOutcome;
  model?: string;
  usage?: DesignUsage;
}

export async function importPlan(file: Blob & { name?: string }, opts: ClientOpts & ImportOpts & { hint?: string; prepared?: Prepared } = {}): Promise<ImportOk | AiFailure> {
  let image: Prepared;
  try {
    image = opts.prepared ?? (await prepareImage(file));
  } catch (e) {
    return { ok: false, error: 'file', message: e instanceof PrepareError ? e.message : 'That file could not be read as an image.' };
  }
  const body = {
    action: 'import' as const,
    data: image.data,
    mediaType: image.mediaType,
    width: image.width,
    height: image.height,
    ...(opts.knownWidthM ? { knownWidthM: opts.knownWidthM } : {}),
    ...(opts.hint ? { hint: opts.hint } : {}),
  };
  const r = await post(body, opts);
  const bad = failure(r);
  if (bad) {
    if (isOfflineError(bad.error)) return { ...bad, message: 'Reading a plan image needs the design assistant on the server, which is not set up here. You can still draw the walls by hand with the wall tool.' };
    return bad;
  }
  if ('type' in r && r.type === 'import') {
    const outcome = planToDoc(r.plan, { knownWidthM: opts.knownWidthM, metresPerPixel: opts.metresPerPixel, catalog: opts.catalog, name: opts.name });
    return { ok: true, raw: r.plan, image, outcome, model: r.model, ...(r.usage ? { usage: r.usage } : {}) };
  }
  return { ok: false, error: 'upstream', message: 'Unexpected answer from the design assistant.' };
}

/** Put an imported plan in place of the current doc, keeping what ties the doc to its lot and its saved slot. */
export function adoptImport(imported: DesignDoc, cur: DesignDoc): DesignDoc {
  return {
    ...imported,
    id: cur.id,
    name: cur.name,
    footprint: { ...imported.footprint, ...(cur.footprint.limits ? { limits: cur.footprint.limits } : {}) },
    finishes: { ...cur.finishes, ...imported.finishes },
    meta: { ...imported.meta, lotId: cur.meta.lotId, place: cur.meta.place, tract: cur.meta.tract, createdAt: cur.meta.createdAt },
  };
}
