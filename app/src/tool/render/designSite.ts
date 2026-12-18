// The lot's saved design, without three.js (the main chunk's lot result and the site view use it; designCottage.ts
// builds the 3D from it). A lot's design is the Design Studio's doc saved in slot 'lot:<lotId>' (design/persist.ts),
// or the studio's open doc when that is this lot's and newer.
//
// On the lot the design replaces the tested box: drawn at the design's own width x depth, centred where the tested
// box stands, same orientation (resizeRing), and its fit is checked again for that size, stories and height
// (designSite: the lot engine's own checkFootprint, plus the buildable-ground test where the box stands). The badges
// then say "Your design fits here" / "Your design does not fit here".
import { useEffect, useState } from 'react';
import type { Pt } from '../../lib/fitBox';
import type { LotRecord } from '../../lib/lot/types';
import type { UnitVerdict } from '../../lib/lot/verdict';
import { exteriorSpec, sizeMatches, type ExteriorSpec } from '../design/exterior';
import { ftOf, type DesignDoc } from '../design/model';
import { loadDesign, slotOf } from '../design/persist';
import { checkFootprint } from '../design/rules/lotLink';
import { useDesign } from '../design/store';
import type { SiteData } from '../siteLayers';
import { fitsAt, type UnitDraft } from '../testState';

const mPerDeg = (lat: number) => [111320 * Math.cos((lat * Math.PI) / 180), 110540] as const;

// ------------------------------------------------------------------ which design
/** The newest design for a lot: the studio's open doc when it is this lot's, else the saved one. Null: none. */
export function lotDesign(lotId: string | null | undefined): DesignDoc | null {
  if (!lotId) return null;
  let saved: DesignDoc | null = null;
  try {
    saved = loadDesign(slotOf(lotId));
  } catch {
    saved = null;
  }
  const live = useDesign.getState().doc;
  if (live?.meta?.lotId === lotId && (!saved || live.meta.updatedAt >= saved.meta.updatedAt)) return live;
  return saved;
}

/**
 * Call `fn` with the lot's design now and whenever it changes: studio edits (live, at most every `ms`) and saves
 * from another tab. Returns the unsubscribe.
 */
export function watchLotDesign(lotId: string, fn: (doc: DesignDoc | null) => void, ms = 120): () => void {
  let last: DesignDoc | null | undefined;
  let timer: ReturnType<typeof setTimeout> | 0 = 0;
  const fire = () => {
    timer = 0;
    const d = lotDesign(lotId);
    last = d;
    fn(d);
  };
  const soon = () => {
    if (!timer) timer = setTimeout(fire, ms);
  };
  fire();
  const unsub = useDesign.subscribe((s, prev) => {
    if (s.doc === prev.doc || s.doc?.meta?.lotId !== lotId) return;
    if (s.doc !== last) soon();
  });
  const onStorage = (e: StorageEvent) => {
    if (!e.key || e.key.includes(lotId)) soon();
  };
  if (typeof window !== 'undefined') window.addEventListener('storage', onStorage);
  return () => {
    unsub();
    if (timer) clearTimeout(timer);
    if (typeof window !== 'undefined') window.removeEventListener('storage', onStorage);
  };
}

/** React: the lot's design, followed live. */
export function useLotDesign(lotId: string | null | undefined): DesignDoc | null {
  const [doc, setDoc] = useState<DesignDoc | null>(null);
  useEffect(() => {
    if (!lotId) {
      setDoc(null);
      return;
    }
    return watchLotDesign(lotId, setDoc);
  }, [lotId]);
  return doc;
}

// ------------------------------------------------------------------ the box for the design
export const open4 = (ring: Pt[]): Pt[] => {
  const r = ring.length > 4 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1] ? ring.slice(0, -1) : ring;
  return r.slice(0, 4);
};

/** Side lengths (metres) of a box ring: o->p1 and o->p3. */
export function sidesOf(ring: Pt[]): [number, number] {
  const [o, p1, , p3] = open4(ring);
  const [mx, my] = mPerDeg(o[1]);
  return [Math.hypot((p1[0] - o[0]) * mx, (p1[1] - o[1]) * my), Math.hypot((p3[0] - o[0]) * mx, (p3[1] - o[1]) * my)];
}

/** The tested box redrawn at the design's width x depth: same centre, same orientation (closed ring). */
export function resizeRing(ring: Pt[], spec: Pick<ExteriorSpec, 'w' | 'd'>): Pt[] {
  const r = open4(ring);
  const [o, p1, , p3] = r;
  const c: Pt = [(o[0] + r[2][0]) / 2, (o[1] + r[2][1]) / 2];
  const [mx, my] = mPerDeg(c[1]);
  const u = [(p1[0] - o[0]) * mx, (p1[1] - o[1]) * my], v = [(p3[0] - o[0]) * mx, (p3[1] - o[1]) * my];
  const lu = Math.hypot(u[0], u[1]) || 1, lv = Math.hypot(v[0], v[1]) || 1;
  // Give the design's width to the side nearer it in length (keeps a long box long).
  const keep = Math.abs(lu - spec.w) + Math.abs(lv - spec.d) <= Math.abs(lu - spec.d) + Math.abs(lv - spec.w);
  const nu = keep ? spec.w : spec.d, nv = keep ? spec.d : spec.w;
  const at = (a: number, b: number): Pt => [c[0] + ((u[0] / lu) * a + (v[0] / lv) * b) / mx, c[1] + ((u[1] / lu) * a + (v[1] / lv) * b) / my];
  const out = [at(-nu / 2, -nv / 2), at(nu / 2, -nv / 2), at(nu / 2, nv / 2), at(-nu / 2, nv / 2)];
  return [...out, out[0]];
}

// ------------------------------------------------------------------ the design on the lot
/**
 * The site data with the lot's design in place of the tested cottage box: the design's size at the box's centre and
 * orientation, its ridge and stories, and its fit checked again. Unchanged without a design, for a unit that is not a
 * new detached cottage, or with no box on the lot.
 */
export function designSite(record: LotRecord, u: UnitDraft, v: UnitVerdict, site: SiteData, doc: DesignDoc | null): SiteData {
  if (!doc || u.type !== 'detached_new' || !site.unit) return site;
  let spec: ExteriorSpec;
  try {
    spec = exteriorSpec(doc);
  } catch {
    return site;
  }
  if (!(spec.w > 1 && spec.d > 1)) return site;
  const box = site.unit;
  const [a, b] = sidesOf(box.ring);
  const same = sizeMatches(spec, a, b);
  const ring = same ? box.ring : resizeRing(box.ring, spec);
  const heightFt = Math.round(ftOf(spec.ridge) * 10) / 10;
  const stories: 1 | 2 = spec.stories === 2 ? 2 : 1;
  const sameUnit = same && spec.stories === (box.stories ?? 1) && Math.abs(heightFt - box.heightFt) < 1;
  let fits = box.fits;
  let reasons: string[] = [];
  if (!sameUnit) {
    let check: ReturnType<typeof checkFootprint> | null = null;
    try {
      check = checkFootprint(record, u, doc.footprint, v.scenario);
    } catch {
      check = null;
    }
    let here = box.fits;
    if (!same) {
      const r = open4(ring);
      const c: Pt = [(r[0][0] + r[2][0]) / 2, (r[0][1] + r[2][1]) / 2];
      here = fitsAt(record, v.scenario, c, u.angle ?? v.placed?.angle_deg ?? 0, ftOf(Math.min(spec.w, spec.d)), ftOf(Math.max(spec.w, spec.d)));
    }
    fits = here && (check?.fits ?? true);
    reasons = check?.reasons ?? [];
    if (!here) reasons = ['At this size the cottage does not fit the buildable ground where it stands.', ...reasons];
  }
  return { ...site, unit: { ring, fits, heightFt, stories, design: { name: doc.name, w: spec.w, d: spec.d, stories: spec.stories, reasons } } };
}
