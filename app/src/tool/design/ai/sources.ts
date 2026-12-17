// Small local adapters to other lanes' modules (catalog D5, finishes D8, templates D7), found by file name at build
// time. A missing file gives an empty glob, so the AI panels work (with less) before those lanes land.
import type { CatalogItem } from '../contracts';
import type { DesignDoc, Footprint } from '../model';

type Mod = Record<string, unknown>;
type Glob = Record<string, () => Promise<unknown>>;

const CATALOG: Glob[] = [import.meta.glob('../catalog/index.ts'), import.meta.glob('../catalog/catalog.ts')];
const FINISHES: Glob[] = [import.meta.glob('../finishes/index.ts'), import.meta.glob('../finishes/finishes.ts')];
const TEMPLATES: Glob[] = [import.meta.glob('../rules/templates.ts'), import.meta.glob('../rules/index.ts')];

/** Whether the rules lane's template file is in the build at all. */
export const templatesPresent = () => TEMPLATES.some((g) => Object.keys(g).length > 0);

async function load(globs: Glob[]): Promise<Mod | null> {
  for (const g of globs) {
    const f = Object.values(g)[0];
    if (!f) continue;
    try {
      return (await f()) as Mod;
    } catch (e) {
      console.warn('[design ai] lane module did not load', e);
    }
  }
  return null;
}

const isCatalogItem = (v: unknown): v is CatalogItem => {
  const c = v as CatalogItem;
  return !!c && typeof c.id === 'string' && typeof c.name === 'string' && !!c.size && typeof c.size.w === 'number' && typeof c.mount === 'string';
};

/** Every value of `mod` that is (or returns) a list or map of `ok` things; the longest wins. */
function listIn<T>(mod: Mod | null, ok: (v: unknown) => v is T): T[] {
  if (!mod) return [];
  let best: T[] = [];
  for (const v0 of Object.values(mod)) {
    let v = v0;
    if (typeof v === 'function' && v.length === 0 && !ok(v)) {
      try {
        v = (v as () => unknown)();
      } catch {
        continue;
      }
    }
    const xs = Array.isArray(v) ? v.filter(ok) : v instanceof Map ? [...v.values()].filter(ok) : v && typeof v === 'object' ? Object.values(v).filter(ok) : [];
    if (xs.length > best.length) best = xs;
  }
  return best;
}

let catalogP: Promise<CatalogItem[]> | null = null;
/** The catalog lane's pieces, or [] before it lands. */
export function loadCatalog(): Promise<CatalogItem[]> {
  return (catalogP ??= load(CATALOG).then((m) => listIn(m, isCatalogItem)));
}

let finishesP: Promise<string[]> | null = null;
/** Finish ids from the finishes lane, or [] before it lands. */
export function loadFinishIds(): Promise<string[]> {
  return (finishesP ??= load(FINISHES).then((m) =>
    listIn(m, (v): v is { id: string; kind: string } => !!v && typeof (v as { id?: unknown }).id === 'string' && typeof (v as { kind?: unknown }).kind === 'string').map((f) => f.id),
  ));
}

// ------------------------------------------------------------------ templates (offline furnish)
const looksLikeDoc = (v: unknown): v is DesignDoc => {
  const d = v as DesignDoc;
  return !!d && typeof d === 'object' && Array.isArray(d.walls) && Array.isArray(d.items) && Array.isArray(d.rooms) && !!d.footprint;
};

/** Which template a brief asks for, as words to look for in template ids/names. */
export function templateWords(brief: string): string[] {
  const b = brief.toLowerCase();
  if (/access|wheelchair|grandparent|aging|ageing|elder|senior|mobility/.test(b)) return ['access', '1bed', '1-bed', 'one'];
  if (/\b(2|two)[ -]?(bed|br|bedroom)|family|kids|roommate/.test(b)) return ['2bed', '2-bed', 'two'];
  if (/studio|single room|open plan|efficiency/.test(b)) return ['studio'];
  return ['1bed', '1-bed', 'one', 'bed'];
}

/**
 * A doc built by the rules lane's templates for this footprint, or null when that lane is not there (or its API is
 * not one this adapter knows). Same shapes the studio shell accepts: a list (TEMPLATES / templates / listTemplates())
 * of { id, name, build|make|apply|create(footprint, doc) }, or applyTemplate/fromTemplate/buildTemplate/
 * makeTemplate(id, doc); the result may be a doc or { doc }.
 */
export async function templateDoc(doc: DesignDoc, brief: string, catalog?: unknown[]): Promise<{ doc: DesignDoc; name: string } | null> {
  const mod = await load(TEMPLATES);
  return mod ? templateFromModule(mod, doc, brief, catalog?.length ? { catalog } : {}) : null;
}

/** The template pick + build, on an already loaded module (pure; unit tested). */
export function templateFromModule(mod: Mod, doc: DesignDoc, brief: string, opts: Record<string, unknown> = {}): { doc: DesignDoc; name: string } | null {
  const words = templateWords(brief);
  const fp: Footprint = doc.footprint;
  const unwrap = (out: unknown) => {
    const d = out && typeof out === 'object' && 'doc' in (out as object) ? (out as { doc: unknown }).doc : out;
    return looksLikeDoc(d) ? d : null;
  };
  const call = (f: unknown, ...args: unknown[]) => {
    if (typeof f !== 'function') return null;
    try {
      return unwrap((f as (...a: unknown[]) => unknown)(...args));
    } catch {
      return null;
    }
  };
  type T = { id: string; name?: string; label?: string } & Partial<Record<'build' | 'make' | 'apply' | 'create', unknown>>;
  let list: unknown = mod.TEMPLATES ?? mod.templates;
  for (const k of ['listTemplates', 'allTemplates']) if (!list && typeof mod[k] === 'function') list = call0(mod[k]);
  if (typeof list === 'function') list = call0(list);
  const arr = (Array.isArray(list) ? list : list && typeof list === 'object' ? Object.values(list) : []).filter((t): t is T => !!t && typeof (t as T).id === 'string');
  if (!arr.length) return null;
  const hay = (t: T) => `${t.id} ${t.name ?? t.label ?? ''}`.toLowerCase().replace(/[\s_]+/g, '');
  const ranked = [...words.map((w) => arr.find((t) => hay(t).includes(w))).filter((t): t is T => !!t), ...arr];
  const apply = ['applyTemplate', 'fromTemplate', 'buildTemplate', 'makeTemplate'].map((k) => mod[k]).find((f) => typeof f === 'function');
  for (const t of ranked) {
    const fn = (['build', 'make', 'apply', 'create'] as const).map((k) => t[k]).find((f) => typeof f === 'function');
    // Argument orders differ between lanes' drafts: try (doc, id, opts) and (id, doc, opts), then build(id, fp).
    const out =
      (fn && (call(fn, fp, doc) ?? call(fn, doc))) ||
      (apply && (call(apply, doc, t.id, opts) ?? call(apply, t.id, doc, opts))) ||
      (typeof mod.buildTemplate === 'function' && apply !== mod.buildTemplate ? call(mod.buildTemplate, t.id, fp, opts) : null);
    if (out) return { doc: out, name: t.name ?? t.label ?? t.id };
  }
  return null;
}

function call0(f: unknown) {
  try {
    return (f as () => unknown)();
  } catch {
    return null;
  }
}
