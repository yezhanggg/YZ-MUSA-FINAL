// Keeps doc.site's lot context in step with the lot the studio was opened from. The context (lot line, buildings,
// setbacks, trees, ground) is read from the lot, not designed, so it goes into the doc without an undo step
// (useDesign.setState): undoing a deck never takes the lot away, and a doc that comes back without it (an older
// snapshot, a reload) simply gets it again. A resized cottage keeps its centre where it stands on the lot (alignSite).
//
// The lot: the shell's (ui/shell.ts useStudio().lot: record + LotResult with the tested box), or one set here
// (setSiteLot: the standalone page, the harness, tests).
import { useEffect } from 'react';
import { create } from 'zustand';
import type { LotRecord, Scenario } from '../../../lib/lot/types';
import type { DesignDoc } from '../model';
import { useDesign } from '../store';
import { useStudio } from '../ui/shell';
import { loadSiteExtras, siteFromLot, type BoxLike } from './fromLot';
import { getSite } from './model';
import { alignSite } from './ops';

export interface SiteLot {
  record: LotRecord;
  box: BoxLike;
  scenario?: Scenario | null;
  facing?: readonly [number, number] | null;
}

const useOwnLot = create<{ lot: SiteLot | null }>(() => ({ lot: null }));

/** Set (or clear) the lot the yard is read from when the studio was not opened from Test Site. */
export const setSiteLot = (lot: SiteLot | null) => useOwnLot.setState({ lot });

/** The lot for the yard: one set with setSiteLot, else the shell's (opened from a tested lot with a box). */
export function useSiteLot(): SiteLot | null {
  const own = useOwnLot((s) => s.lot);
  const shell = useStudio((s) => s.lot);
  if (own) return own;
  const ring = shell?.r.site.unit?.ring;
  if (!shell || !ring || ring.length < 4) return null;
  return { record: shell.record, box: ring, scenario: shell.r.scenario };
}

/** The doc with the lot's context in (same doc when it is there already and aligned). */
export function withLotContext(doc: DesignDoc, lot: SiteLot | null): DesignDoc {
  let out = alignSite(doc);
  if (!lot) return out;
  if (out.meta.lotId && out.meta.lotId !== lot.record.lot.id) return out; // another lot's design
  const site = out.site;
  if (!site?.lot || site.lotId !== lot.record.lot.id) out = { ...out, site: siteFromLot(lot.record, lot.box, out, { scenario: lot.scenario, facing: lot.facing }) };
  return out;
}

const extras = new Map<string, Promise<Awaited<ReturnType<typeof loadSiteExtras>>>>();

/** Put the context into the store's doc without an undo step. */
function inject(next: DesignDoc) {
  const s = useDesign.getState();
  if (next === s.doc) return;
  useDesign.setState({ doc: next });
}

/**
 * Mount once wherever the yard is shown (SiteLayer, SitePlanView, SitePanel all call it; it is cheap when nothing
 * changes). Adds the lot context, then trees and ground heights when they arrive.
 */
export function useSiteSync() {
  const lot = useSiteLot();
  const doc = useDesign((s) => s.doc);
  useEffect(() => {
    inject(withLotContext(doc, lot));
  }, [doc, lot]);
  const lotId = lot?.record.lot.id ?? null;
  const hasExtras = !!doc.site && doc.site.lotId === lotId && (doc.site.trees !== undefined || doc.site.ground !== undefined);
  useEffect(() => {
    if (!lot || !lotId || hasExtras) return;
    const cur = useDesign.getState().doc;
    if (!cur.site?.lot || cur.site.lotId !== lotId) return; // the context goes in first (the effect above)
    let alive = true;
    let p = extras.get(lotId + '|' + JSON.stringify(cur.site.geo));
    if (!p) {
      p = loadSiteExtras(lot.record, cur.site);
      extras.set(lotId + '|' + JSON.stringify(cur.site.geo), p);
    }
    void p.then(({ trees, ground }) => {
      if (!alive) return;
      const now = useDesign.getState().doc;
      if (!now.site || now.site.lotId !== lotId) return;
      // The extras were read in the frame of the geo they were asked with: shift them if the cottage moved since.
      const site = getSite(now);
      const at = cur.site!.geo!, nowAt = site.geo;
      const dx = nowAt ? (nowAt.w - at.w) / 2 : 0, dy = nowAt ? (nowAt.d - at.d) / 2 : 0;
      inject({
        ...now,
        site: {
          ...site,
          trees: trees.map((t) => ({ ...t, x: t.x + dx, y: t.y + dy })),
          ground: ground ? { ...ground, x0: ground.x0 + dx, y0: ground.y0 + dy } : null,
        },
      });
    });
    return () => void (alive = false);
  }, [lot, lotId, hasExtras, doc.site?.lot]); // eslint-disable-line react-hooks/exhaustive-deps
}
