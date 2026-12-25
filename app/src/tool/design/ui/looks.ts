// The simple shell's looks: one pick sets the cottage's outside and its main inside finishes together (siding, roof,
// trim, floors, cabinet fronts, worktops), each from the finishes list, so the cost keeps up. Paint, bath tile and
// the backsplash stay as they are. Single finishes are picked in the full shell.
import type { DesignDoc, FinishId } from '../model';

type LookKey = 'exterior' | 'roof' | 'trim' | 'defaultFloor' | 'cabinets' | 'counters';
export const LOOK_KEYS: readonly LookKey[] = ['exterior', 'roof', 'trim', 'defaultFloor', 'cabinets', 'counters'];

export interface Look {
  id: string;
  name: string;
  note: string;
  finishes: Record<LookKey, FinishId>;
}

export const LOOKS: readonly Look[] = [
  {
    id: 'farmhouse',
    name: 'White farmhouse',
    note: 'White board and batten, a charcoal metal roof, oak floors',
    // (the standard spec the lot page prices: finishes.ts STANDARD)
    finishes: { exterior: 'ext.bnb.white', roof: 'roof.seam.charcoal', trim: 'trim.white', defaultFloor: 'floor.oak', cabinets: 'cabinet.shaker.white', counters: 'counter.quartz' },
  },
  {
    id: 'charcoal',
    name: 'Charcoal modern',
    note: 'Dark board and batten, a silver metal roof, maple floors',
    finishes: { exterior: 'ext.bnb.charcoal', roof: 'roof.seam.galvalume', trim: 'trim.black', defaultFloor: 'floor.maple', cabinets: 'cabinet.slab.oak', counters: 'counter.concrete' },
  },
  {
    id: 'brick',
    name: 'Pittsburgh brick',
    note: 'Red brick, a slate roof, walnut floors',
    finishes: { exterior: 'ext.brick.red', roof: 'roof.slate', trim: 'trim.white', defaultFloor: 'floor.walnut', cabinets: 'cabinet.shaker.navy', counters: 'counter.soapstone' },
  },
  {
    id: 'cedar',
    name: 'Cedar cabin',
    note: 'Cedar shingles, a brown shingle roof, oak floors',
    finishes: { exterior: 'ext.shingle.cedar', roof: 'roof.asphalt.brown', trim: 'trim.cedar', defaultFloor: 'floor.oak', cabinets: 'cabinet.slab.oak', counters: 'counter.butcher' },
  },
  {
    id: 'blue',
    name: 'Slate blue',
    note: 'Blue lap siding, a charcoal shingle roof, light plank floors',
    finishes: { exterior: 'ext.lap.blue', roof: 'roof.asphalt.charcoal', trim: 'trim.white', defaultFloor: 'floor.lvp.light', cabinets: 'cabinet.shaker.white', counters: 'counter.quartz' },
  },
  {
    id: 'sage',
    name: 'Sage cottage',
    note: 'Sage lap siding, a brown shingle roof, maple floors',
    finishes: { exterior: 'ext.lap.sage', roof: 'roof.asphalt.brown', trim: 'trim.white', defaultFloor: 'floor.maple', cabinets: 'cabinet.shaker.sage', counters: 'counter.butcher' },
  },
];

/** The design with a look's finishes (everything else as it was). */
export function applyLook(doc: DesignDoc, look: Look): DesignDoc {
  return { ...doc, finishes: { ...doc.finishes, ...look.finishes } };
}

/**
 * The look a design wears, or null when its finishes are a mix. A finish the design never set counts as the
 * standard one (`standard`: finishes.ts STANDARD by look key), so an untouched design wears the first look.
 */
export function lookOf(doc: DesignDoc, standard: Partial<Record<LookKey, FinishId>> = {}): Look | null {
  const have = (k: LookKey) => doc.finishes[k] ?? standard[k];
  return LOOKS.find((l) => LOOK_KEYS.every((k) => have(k) === l.finishes[k])) ?? null;
}
