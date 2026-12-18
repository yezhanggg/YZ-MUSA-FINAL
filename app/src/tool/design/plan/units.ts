// Plan view: feet-and-inches labels for metre values. The document is metres (model.ts); the drawing speaks feet.
import { M_PER_FT } from '../model';

const IN_PER_M = 1 / (M_PER_FT / 12);
export const M_PER_IN = M_PER_FT / 12;
export const SQFT_PER_M2 = 1 / (M_PER_FT * M_PER_FT);

const FRAC: Record<number, string> = { 1: '¼', 2: '½', 3: '¾' };

/**
 * Architectural length: 23'-11", 6", 12'-0". `step` is the rounding in inches (1, 0.5 or 0.25).
 * Inches that round up to 12 carry into the feet (11.7" → 1'-0"). Under a foot drops the feet (6").
 */
export function ftIn(m: number, step: 1 | 0.5 | 0.25 = 1): string {
  if (!Number.isFinite(m)) return '';
  const sign = m < 0 ? '-' : '';
  const quarters = Math.round((Math.abs(m) * IN_PER_M) / step) * step * 4; // total quarter inches
  const ft = Math.floor(quarters / 48);
  const q = Math.round(quarters - ft * 48);
  const whole = Math.floor(q / 4);
  const frac = FRAC[q % 4] ?? '';
  const inch = `${whole === 0 && frac ? '' : whole}${frac}"`;
  return ft === 0 ? `${sign}${inch}` : `${sign}${ft}'-${inch}`;
}

/** Whole feet when the value is within half an inch of one, else ft-in: "24'" or "23'-11"". */
export const ftShort = (m: number) => {
  const inches = Math.abs(m) * IN_PER_M;
  const r = Math.round(inches / 12) * 12;
  return Math.abs(inches - r) < 0.5 ? `${m < 0 ? '-' : ''}${r / 12}'` : ftIn(m);
};

/** Square feet, rounded: "437 sq ft". */
export const sqftText = (m2: number) => `${Math.round(m2 * SQFT_PER_M2).toLocaleString('en-US')} sq ft`;

/** Round metres to the nearest `inches` (default 1"). */
export const snapIn = (m: number, inches = 1) => Math.round(m / (M_PER_IN * inches)) * M_PER_IN * inches;
