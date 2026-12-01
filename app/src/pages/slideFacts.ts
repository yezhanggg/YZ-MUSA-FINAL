// Numbers on the home page and the slides. Each one is in docs/LIMITS.md or docs/RULES.md (slideFacts.test.ts checks).
// Source: ~/musa-drive/lots/<place>/manifest.json counts and stats.json all.paths, weighted by lots, lot data 15
// (2026-11-30); HB 2186 PN 3373 (docs/RULES.md).

export const HOME_FACTS = { lots: '1,405,132' };

export const FACTS = {
  lots: '1,405,132',
  places: 17,
  towns: 146,
  /** Places with a cited zoning rule file: Philadelphia, Pittsburgh and 223 towns (docs/LIMITS.md "Town rules"). */
  ruleFiles: 225,
  ruleTowns: 223,
  legalToday: '35.0%',
  detachedToday: '13.7%',
  detachedBill: '54.3%',
  billVote: '139-62',
  miou: '0.71',
  rfMiou: '0.36',
  /** Hand labels, 250 lots, 600 sq ft unit (docs/LIMITS.md, validation/results/<city>.md). */
  handPhilly: '80.0%',
  handPitt: '78.3%',
  /** Disagreements at 600 sq ft that are product data errors (validation/results/diagnosis/diagnosis.md). */
  handDataErrors: 4,
};

/** A few places, today against the bill: a detached unit is legal and fits (docs/LIMITS.md "What works today"). */
export const PLACE_BARS: { name: string; today: number; bill: number }[] = [
  { name: 'Philadelphia', today: 0, bill: 26.0 },
  { name: 'Delaware County', today: 4.3, bill: 63.5 },
  { name: 'Montgomery County', today: 8.1, bill: 65.3 },
  { name: 'Lancaster County', today: 27.4, bill: 81.3 },
  { name: 'Pittsburgh', today: 65.4, bill: 69.7 },
];
