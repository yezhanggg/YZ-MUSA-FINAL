// How a catalog piece is declared: data (id, real size, mount, rooms, clearances, finish kinds) + a `draw(kit)`
// that models it from kit.w/d/h (never from fixed numbers, so resizing works) + a `symbol(plan, item)` for the
// plan view. def() turns that into the contract's CatalogItem (plan(item) / build(item, ctx)).
import type { CatalogItem, Part } from '../contracts';
import type { Item, Size3 } from '../model';
import { Kit } from './kit';
import { Plan } from './plan2d';

export const IN = 0.0254;
const mm = (v: number) => Math.round(v * 1000) / 1000;
/** A size from inches (US catalogues list W x D x H in inches), in metres rounded to the millimetre. */
export const sz = (wIn: number, dIn: number, hIn: number): Size3 => ({ w: mm(wIn * IN), d: mm(dIn * IN), h: mm(hIn * IN) });
/** Inches to metres, rounded to the millimetre. */
export const inch = (v: number) => mm(v * IN);

export interface CatalogEntry extends CatalogItem {
  /** Slots that take the item's finish when the finish id's kind is not a known one (see kit.ts KIND_PARTS). */
  follows: Part[];
  /** Expected model bounds when they differ from the item box (door casings, barn-door tracks). Tests use it. */
  bbox?: (s: Size3) => Size3;
}

export interface Spec extends Omit<CatalogItem, 'plan' | 'build'> {
  follows?: Part[];
  bbox?: (s: Size3) => Size3;
  draw(k: Kit): void;
  symbol(p: Plan, it: Item): void;
}

export function def(spec: Spec): CatalogEntry {
  const { draw, symbol, follows = [], ...rest } = spec;
  const tagKind = spec.opening ? 'opening' : 'item';
  // Dashed reads as "overhead, above the plan cut": only ceiling and high wall pieces (wall cabinets, hoods, pendants, art)
  // and openings (swings, tracks) keep dashes. Floor and counter pieces draw them as thin lines (QA #12).
  // A wall piece hung low (wall-hung sink, towel bar) is under the cut and draws solid like a floor piece.
  const overhead = !!spec.opening || spec.mount === 'ceiling' || (spec.mount === 'wall' && (spec.defaultElev ?? 1.5) >= 1);
  return {
    ...rest,
    follows,
    plan(it: Item) {
      const p = new Plan(it.size.w, it.size.d);
      symbol(p, it);
      return overhead ? p.shapes : p.shapes.map((sh) => (sh.stroke === 'dash' ? { ...sh, stroke: 'thin' as const } : sh));
    },
    build(it, ctx) {
      const k = new Kit(it, ctx, follows, tagKind);
      draw(k);
      const g = k.done();
      g.name = it.type;
      g.userData.catalogId = it.type;
      return g;
    },
  };
}
