import { describe, expect, it } from 'vitest';
import { fixture } from '../../lib/lot/__fixtures__';
import { unitVerdict } from '../../lib/lot/verdict';
import { docFromLot } from '../design/rules/lotLink';
import { mOf } from '../design/model';
import { siteData, unitInput, type UnitDraft } from '../testState';
import { designSite, sidesOf } from './designSite';

const lot = fixture('easy_fit');
const draft: UnitDraft = { type: 'detached_new', width: 20, depth: 30, stories: 1, height: null, angle: null, at: null, units: 1 };
const v = unitVerdict(lot, unitInput(draft, 'today'));
const site = siteData(lot, draft, v);
const sorted = (r: [number, number]) => [...r].sort((a, b) => a - b);

describe('designSite', () => {
  it('no design, or not a cottage: unchanged', () => {
    expect(designSite(lot, draft, v, site, null)).toBe(site);
    const doc = docFromLot(lot, draft, 'today', { measureRoom: false });
    expect(designSite(lot, { ...draft, type: 'internal' }, v, site, doc)).toBe(site);
  });
  it('the design made from the tested box: same box, same fit, marked as the design', () => {
    const doc = docFromLot(lot, draft, 'today', { measureRoom: false });
    const s = designSite(lot, draft, v, site, doc);
    expect(s.unit?.ring).toBe(site.unit?.ring);
    expect(s.unit?.fits).toBe(site.unit?.fits);
    expect(s.unit?.design?.name).toBe(doc.name);
    expect(s.unit?.heightFt).toBeCloseTo(15, 0);
  });
  it('a bigger design: drawn at its size where the box stands, fit checked again', () => {
    const doc = docFromLot(lot, draft, 'today', { measureRoom: false });
    const fp = doc.footprint;
    const grown = { ...doc, footprint: { ...fp, w: fp.w + mOf(4), d: fp.d + mOf(2) } };
    const s = designSite(lot, draft, v, site, grown);
    const [a, b] = sorted(sidesOf(s.unit!.ring));
    expect(a).toBeCloseTo(Math.min(grown.footprint.w, grown.footprint.d), 2);
    expect(b).toBeCloseTo(Math.max(grown.footprint.w, grown.footprint.d), 2);
    // Centred where the tested box stood.
    const mid = (r: [number, number][]) => [(r[0][0] + r[2][0]) / 2, (r[0][1] + r[2][1]) / 2];
    const [c0, c1] = [mid(site.unit!.ring as [number, number][]), mid(s.unit!.ring as [number, number][])];
    expect(c1[0]).toBeCloseTo(c0[0], 7);
    expect(c1[1]).toBeCloseTo(c0[1], 7);
    expect(typeof s.unit!.fits).toBe('boolean');
    // Far past the yard and the size cap: does not fit, with reasons.
    const huge = { ...doc, footprint: { ...fp, w: mOf(60), d: mOf(40) } };
    const h = designSite(lot, draft, v, site, huge);
    expect(h.unit!.fits).toBe(false);
    expect(h.unit!.design!.reasons.length).toBeGreaterThan(0);
  });
  it('two stories: re-checked as two stories', () => {
    const doc = docFromLot(lot, draft, 'today', { measureRoom: false });
    const two = { ...doc, footprint: { ...doc.footprint, stories: 2 as const } };
    const s = designSite(lot, draft, v, site, two);
    expect(s.unit!.stories).toBe(2);
    expect(s.unit!.design!.stories).toBe(2);
  });
});
