// React side of sources.ts: the catalog and finish ids for the AI panels (props win when the shell passes them).
import { useEffect, useMemo, useState } from 'react';
import type { CatalogItem } from '../contracts';
import { loadCatalog, loadFinishIds } from './sources';

export function useAiSources(propCatalog?: CatalogItem[], propFinishes?: (string | { id: string })[]) {
  const [catalog, setCatalog] = useState<CatalogItem[] | null>(propCatalog ?? null);
  const [finishes, setFinishes] = useState<string[] | null>(propFinishes ? propFinishes.map((f) => (typeof f === 'string' ? f : f.id)) : null);
  useEffect(() => {
    let alive = true;
    if (!propCatalog) void loadCatalog().then((c) => alive && setCatalog(c));
    else setCatalog(propCatalog);
    if (!propFinishes) void loadFinishIds().then((f) => alive && setFinishes(f));
    else setFinishes(propFinishes.map((f) => (typeof f === 'string' ? f : f.id)));
    return () => void (alive = false);
  }, [propCatalog, propFinishes]);
  const byId = useMemo(() => new Map((catalog ?? []).map((c) => [c.id, c])), [catalog]);
  return { catalog: catalog ?? [], finishes: finishes ?? [], byId, ready: catalog !== null && finishes !== null };
}

/** Feet and inches for labels: 3.05 -> 10'-0". */
export function ftIn(m: number) {
  const inches = Math.round(m / 0.0254);
  const ft = Math.floor(inches / 12);
  return `${ft}'-${inches - ft * 12}"`;
}
