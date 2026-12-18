// Numbers the shell shows that other lanes work out: the live checks (rules, D7), the cost estimate (finishes, D8)
// and room areas (core geometry, D1). Each is null while its lane is absent, so the status bar can say so.
import { useEffect, useMemo, useState } from 'react';
import type { Check, CostEstimate } from '../contracts';
import type { DesignDoc, Id } from '../model';
import { useDesign } from '../store';
import { pick, value } from './lanes';
import { useLane } from './useLane';
import { useStudio } from './shell';
import { useCatalog } from './useCatalog';
import { useTool } from '../../store';

/** The doc, settled: follows edits but not every frame of a drag (the checks and cost can be costly). */
function useSettledDoc(ms = 160): DesignDoc {
  const doc = useDesign((s) => s.doc);
  const pending = useDesign((s) => s.pending);
  const [settled, setSettled] = useState(doc);
  useEffect(() => {
    if (pending) return; // mid-drag: wait for the release
    const t = setTimeout(() => setSettled(doc), ms);
    return () => clearTimeout(t);
  }, [doc, pending, ms]);
  return settled;
}

const safe = <T,>(f: () => T, what: string): T | null => {
  try {
    return f();
  } catch (e) {
    console.warn(`[design] ${what} failed`, e);
    return null;
  }
};

/** Live checks for the design. null = the rules lane is not there. The rules read the lot's limits from
 *  doc.footprint.limits; the catalog (when the catalog lane is there) sharpens what each piece is. */
export function useChecks(): Check[] | null {
  const { mod } = useLane('checks');
  const doc = useSettledDoc();
  const cat = useCatalog();
  const accessible = useStudio((s) => s.accessible);
  return useMemo(() => {
    const run = pick<(d: DesignDoc, catalog?: unknown, opts?: unknown) => unknown>(mod, ['runChecks', 'checkDoc', 'checkDesign']);
    if (!run) return null;
    const lookup = cat.fromLane ? (id: string) => cat.byId.get(id) : undefined;
    const out = safe(() => run(doc, lookup, { accessible }), 'checks');
    const list = Array.isArray(out) ? out : out && typeof out === 'object' && Array.isArray((out as { checks?: unknown }).checks) ? (out as { checks: unknown[] }).checks : null;
    return list ? (list.filter((c) => c && typeof (c as Check).text === 'string') as Check[]) : [];
  }, [mod, doc, cat, accessible]);
}

/** The cost estimate. null = the finishes lane is not there. From a lot: its place and the tool's cost level. */
export function useCost(): CostEstimate | null {
  const { mod } = useLane('cost');
  const doc = useSettledDoc(220);
  const lot = useStudio((s) => s.lot);
  const level = useTool((s) => s.costLevel);
  const cat = useCatalog();
  return useMemo(() => {
    const est = pick<(d: DesignDoc, opts?: unknown) => unknown>(mod, ['estimate', 'estimateCost', 'costOf', 'costEstimate']);
    if (!est) return null;
    const opts = { place: lot?.record.lot.place ?? doc.meta.place ?? null, level: lot ? level : 'mid', catalog: cat.fromLane ? (id: string) => cat.byId.get(id) : null };
    const out = safe(() => est(doc, opts), 'cost') as CostEstimate | null;
    return out && typeof out.total === 'number' && Number.isFinite(out.total) ? out : null;
  }, [mod, doc, lot, level, cat]);
}

/** Room area (m²) by room id, from core geometry. null = the lane is not there. */
export function useRoomAreas(): Map<Id, number> | null {
  const { mod } = useLane('geometry');
  const doc = useSettledDoc(220);
  return useMemo(() => {
    const rooms = pick<(d: DesignDoc, level?: number) => unknown>(mod, ['roomPolygons', 'roomLoops', 'rooms', 'findRooms']);
    const area = pick<(d: DesignDoc, id: Id) => unknown>(mod, ['roomArea']);
    if (!rooms && !area) return null;
    const out = new Map<Id, number>();
    if (area) {
      for (const r of doc.rooms) {
        const a = safe(() => area(doc, r.id), 'roomArea');
        if (typeof a === 'number' && Number.isFinite(a)) out.set(r.id, a);
      }
      return out;
    }
    const xs = safe(() => rooms!(doc), 'rooms');
    if (Array.isArray(xs))
      for (const x of xs as { id?: Id; roomId?: Id; area?: number; areaM2?: number }[]) {
        const id = x?.roomId ?? x?.id;
        const a = x?.areaM2 ?? x?.area;
        if (id && typeof a === 'number') out.set(id, a);
      }
    return out;
  }, [mod, doc]);
}

/** The templates the rules lane offers. */
export interface TemplateView {
  id: string;
  name: string;
  note?: string;
  /** Why it does not fit this footprint, if it does not. */
  why?: string;
  make(doc: DesignDoc): DesignDoc | null;
}

export function useTemplates(fp?: DesignDoc['footprint']): TemplateView[] | null {
  const { mod } = useLane('templates');
  const cat = useCatalog();
  return useMemo(() => {
    if (!mod) return null;
    const list = value<unknown>(mod, ['TEMPLATES', 'templates']);
    const apply = pick<(doc: DesignDoc, id: string, opts?: unknown) => DesignDoc | null>(mod, ['applyTemplate']);
    const fits = pick<(id: string, fp: DesignDoc['footprint']) => { ok: boolean; why?: string }>(mod, ['templateFits']);
    if (!apply) return null;
    const arr = Array.isArray(list) ? list : list && typeof list === 'object' ? Object.values(list) : [];
    const catalog = cat.fromLane ? (id: string) => cat.byId.get(id) : undefined;
    const out: TemplateView[] = [];
    for (const t of arr as Record<string, unknown>[]) {
      if (!t || typeof t.id !== 'string') continue;
      const id = t.id;
      const f = fp && fits ? safe(() => fits(id, fp), 'templateFits') : null;
      out.push({
        id,
        name: String(t.name ?? id),
        note: (t.blurb ?? t.note ?? t.description) as string | undefined,
        why: f && !f.ok ? f.why ?? 'It does not fit this size.' : undefined,
        make: (doc) => {
          const d = safe(() => apply(doc, id, { catalog }), `template ${id}`);
          if (!d || d.version !== 1) return null;
          // A template fills the box; it stays the same project (id, name, lot link).
          return { ...d, id: doc.id, name: doc.name, meta: { ...d.meta, lotId: doc.meta.lotId, tract: doc.meta.tract, place: doc.meta.place } };
        },
      });
    }
    return out;
  }, [mod, cat, fp]);
}
