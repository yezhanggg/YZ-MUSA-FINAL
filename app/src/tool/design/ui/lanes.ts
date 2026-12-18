// The other lanes' modules, found by file name at build time (import.meta.glob): a file that is not there yet
// gives an empty glob, not a build error, so the studio always opens and shows a tidy "coming soon" in its place.
// When the file lands, Vite re-runs this module and the slot fills in on the next render.
// Each lane is tried in the order listed; the first file that exists wins.

type Mod = Record<string, unknown>;
type Loader = () => Promise<unknown>;
type Glob = Record<string, Loader>;

const LANES = {
  // D2 plan view, D3 3D scene, D9 walkthrough
  plan: [import.meta.glob('../plan/PlanView.tsx'), import.meta.glob('../plan/index.ts')],
  /** The plan's catalog hook (setPlanCatalog): the shell hands it the same lookup the catalog panel uses. */
  planLink: [import.meta.glob('../plan/catalogLink.ts')],
  three: [import.meta.glob('../three/Design3D.tsx'), import.meta.glob('../three/index.ts')],
  walk: [import.meta.glob('../walk/index.ts'), import.meta.glob('../walk/Walk.tsx'), import.meta.glob('../walk/WalkPanel.tsx')],
  // D4 style (PNG export of 3D lives on the 3D picker; this is for anything else the style lane exports)
  style: [import.meta.glob('../style/index.ts')],
  // D5 catalog
  catalog: [import.meta.glob('../catalog/index.ts'), import.meta.glob('../catalog/catalog.ts')],
  // D1 core
  ops: [import.meta.glob('../ops.ts')],
  persist: [import.meta.glob('../persist.ts')],
  geometry: [import.meta.glob('../geometry.ts')],
  // D7 rules
  checks: [import.meta.glob('../rules/checks.ts'), import.meta.glob('../rules/index.ts')],
  templates: [import.meta.glob('../rules/templates.ts'), import.meta.glob('../rules/index.ts')],
  lotLink: [import.meta.glob('../rules/lotLink.ts'), import.meta.glob('../rules/index.ts')],
  // D8 finishes + cost
  finishes: [import.meta.glob('../finishes/index.ts'), import.meta.glob('../finishes/finishes.ts')],
  finishPanel: [import.meta.glob('../finishes/FinishPanel.tsx'), import.meta.glob('../finishes/index.ts')],
  costPanel: [import.meta.glob('../finishes/CostPanel.tsx'), import.meta.glob('../finishes/index.ts')],
  cost: [import.meta.glob('../finishes/cost.ts'), import.meta.glob('../finishes/index.ts')],
  // D10 AI + import
  aiPanel: [import.meta.glob('../ai/AiPanel.tsx'), import.meta.glob('../ai/index.ts')],
  importPanel: [import.meta.glob('../ai/ImportPanel.tsx'), import.meta.glob('../ai/index.ts')],
  // D13 drawing sheets, D4b presentation board (full-screen overlays from Export)
  sheets: [import.meta.glob('../sheets/index.ts'), import.meta.glob('../sheets/SheetsPanel.tsx')],
  board: [import.meta.glob('../board/index.ts'), import.meta.glob('../board/BoardPanel.tsx')],
  // D15 yard / site (decks, patios, paths, fences, the lot around the cottage): one module for its 3D layer,
  // its site plan and its panel.
  site: [import.meta.glob('../site/index.ts')],
  /** The AI lane's small plan drawing (template thumbnails). */
  miniPlan: [import.meta.glob('../ai/MiniPlan.tsx')],
} satisfies Record<string, Glob[]>;

export type LaneKey = keyof typeof LANES;

/** Which lanes have a file on disk right now (no loading). */
export function present(k: LaneKey): boolean {
  return (LANES[k] as Glob[]).some((g) => Object.keys(g).length > 0);
}

/** Every lane and whether its file is there (the report and the dev "lanes" note). */
export const laneTable = () => (Object.keys(LANES) as LaneKey[]).map((k) => ({ lane: k, present: present(k) }));

const cache = new Map<LaneKey, Promise<Mod | null>>();

/** The lane's module, or null if its file is missing or fails to load (a syntax error mid-edit, say). */
export function loadLane(k: LaneKey): Promise<Mod | null> {
  let p = cache.get(k);
  if (!p) {
    const loader = (LANES[k] as Glob[]).map((g) => Object.values(g)[0]).find(Boolean);
    p = loader
      ? loader().then(
          (m) => m as Mod,
          (e: unknown) => {
            console.warn(`[design] ${k} did not load`, e);
            cache.delete(k); // try again next time (the file may be mid-edit)
            return null;
          },
        )
      : Promise.resolve(null);
    cache.set(k, p);
  }
  return p;
}

/** The first export of `mod` among `names` that is a function (a component or a helper). */
export function pick<T = (...a: never[]) => unknown>(mod: Mod | null | undefined, names: string[]): T | null {
  if (!mod) return null;
  for (const n of names) {
    const v = mod[n];
    if (typeof v === 'function' || (v && typeof v === 'object' && '$$typeof' in (v as object))) return v as T;
  }
  return null;
}

/** The first export of `mod` among `names` that is not a function (a list, a table). */
export function value<T>(mod: Mod | null | undefined, names: string[]): T | null {
  if (!mod) return null;
  for (const n of names) if (mod[n] !== undefined && typeof mod[n] !== 'function') return mod[n] as T;
  return null;
}
