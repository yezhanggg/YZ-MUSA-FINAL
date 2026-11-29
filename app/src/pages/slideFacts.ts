// Numbers on the home page and the slides. Each one is in docs/LIMITS.md or docs/RULES.md (slideFacts.test.ts checks).
// Source: ~/musa-drive/lots/<place>/manifest.json counts, lot data 13 (2026-11-28); HB 2186 PN 3373 (docs/RULES.md).

export const HOME_FACTS = { lots: '1,134,553' };

export const FACTS = {
  lots: '1,134,553',
  places: 14,
  towns: 100,
  legalToday: '38.2%',
  detachedToday: '15.5%',
  detachedBill: '51.4%',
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
  { name: 'Delaware County', today: 4.5, bill: 63.1 },
  { name: 'Montgomery County', today: 7.0, bill: 63.0 },
  { name: 'Lancaster County', today: 20.4, bill: 80.1 },
  { name: 'Pittsburgh', today: 65.4, bill: 69.7 },
];
