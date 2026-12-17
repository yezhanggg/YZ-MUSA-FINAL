// The catalog for the shell: the lane's pieces once loaded, the starter set while the lane is absent.
import { useEffect, useMemo } from 'react';
import type { CatalogItem } from '../contracts';
import { itemsOf, STARTER, thumbOf } from './catalog';
import { useLane } from './useLane';
import { loadLane, pick } from './lanes';

export interface CatalogView {
  items: CatalogItem[];
  byId: Map<string, CatalogItem>;
  /** True when the pieces come from the catalog lane (not the starter set). */
  fromLane: boolean;
  loading: boolean;
  thumb: ((c: CatalogItem) => Promise<string | null>) | null;
}

export function useCatalog(): CatalogView {
  const { mod, state } = useLane('catalog');
  return useMemo(() => {
    const lane = itemsOf(mod);
    const items = lane ?? (state === 'loading' ? [] : STARTER);
    // Ids in a saved design that the lane does not know still resolve to a starter piece if there is one.
    const byId = new Map<string, CatalogItem>([...STARTER.map((c) => [c.id, c] as const), ...items.map((c) => [c.id, c] as const)]);
    return { items, byId, fromLane: !!lane, loading: state === 'loading', thumb: thumbOf(mod) };
  }, [mod, state]);
}

/** Hand the plan view (D2) the same lookup the catalog panel uses (its setPlanCatalog hook), so starter pieces
 *  and the catalog lane's pieces draw at their real size there too. Undone when the studio closes. */
export function usePlanCatalogBridge(byId: Map<string, CatalogItem>) {
  useEffect(() => {
    let alive = true;
    let set: ((fn: ((id: string) => CatalogItem | undefined) | null) => void) | null = null;
    void loadLane('planLink').then((m) => {
      if (!alive) return;
      set = pick(m, ['setPlanCatalog']);
      set?.((id) => byId.get(id));
    });
    return () => {
      alive = false;
      set?.(null);
    };
  }, [byId]);
}
