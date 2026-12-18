// Feet and inches at the studio's edge. The document is in metres (model.ts); every input and label in the
// shell goes through these two: fmtFtIn for showing, parseLen for reading what someone typed.
import { M_PER_FT } from '../model';

const IN_PER_M = 1 / 0.0254;

/** 3.81 -> `12' 6"`. Rounds to the nearest inch (or half inch with `half`). Feet only when whole: `12'`. */
export function fmtFtIn(m: number, opts: { half?: boolean } = {}): string {
  if (!Number.isFinite(m)) return '';
  const sign = m < 0 ? '-' : '';
  const step = opts.half ? 0.5 : 1;
  let inches = Math.round((Math.abs(m) * IN_PER_M) / step) * step;
  let ft = Math.floor(inches / 12);
  inches = inches - ft * 12;
  if (inches >= 12 - 1e-9) {
    ft += 1;
    inches = 0;
  }
  if (ft === 0) return `${sign}${trim(inches)}"`;
  return inches === 0 ? `${sign}${ft}'` : `${sign}${ft}' ${trim(inches)}"`;
}

/** Inches only, for thin things (wall thickness): 0.15 -> `6"`. */
export const fmtIn = (m: number) => `${trim(Math.round(m * IN_PER_M * 2) / 2)}"`;

/** A short "W × D" label in feet for catalog tiles: 1.52 × 2.03 -> `5' × 6' 8"`. */
export const fmtSize = (w: number, d: number) => `${fmtFtIn(w)} × ${fmtFtIn(d)}`;

/** Square metres -> "480 sq ft". */
export const fmtSqft = (m2: number) => `${Math.round(m2 / (M_PER_FT * M_PER_FT)).toLocaleString('en-US')} sq ft`;

/** Degrees in [0, 360) from radians, rounded to 0.1. */
export const degOf = (rad: number) => {
  const d = ((((rad * 180) / Math.PI) % 360) + 360) % 360;
  return Math.round(d * 10) / 10 === 360 ? 0 : Math.round(d * 10) / 10;
};

const trim = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1).replace(/\.0$/, ''));

/**
 * What someone typed -> metres, or null if it is not a length.
 *   12' 6"  12'6  12 ft 6 in  12-6  12 6  -> feet and inches
 *   12.5'  12.5 ft                         -> feet
 *   150"  150 in                           -> inches
 *   3.8m  380cm  3800 mm                   -> metric
 *   12.5                                   -> `bare` unit (feet unless told inches)
 */
export function parseLen(text: string, bare: 'ft' | 'in' = 'ft'): number | null {
  const s = text.trim().toLowerCase().replace(/[′’]/g, "'").replace(/[″”]/g, '"').replace(/''/g, '"').replace(/,/g, '.');
  if (!s) return null;
  const num = '(\\d+(?:\\.\\d+)?|\\.\\d+)';
  let m: RegExpExecArray | null;
  if ((m = new RegExp(`^${num}\\s*(mm|cm|m)$`).exec(s))) {
    const v = Number(m[1]);
    return m[2] === 'mm' ? v / 1000 : m[2] === 'cm' ? v / 100 : v;
  }
  if ((m = new RegExp(`^${num}\\s*(?:"|in|inch|inches)$`).exec(s))) return Number(m[1]) * 0.0254;
  // Feet with optional inches: 12' 6", 12'6, 12 ft 6 in, 12ft, 12-6 (dash only right after a whole number).
  if ((m = new RegExp(`^${num}\\s*(?:'|ft|feet|foot)\\s*-?\\s*(?:${num}\\s*(?:"|in|inch|inches)?)?$`).exec(s))) {
    return Number(m[1]) * M_PER_FT + (m[2] ? Number(m[2]) * 0.0254 : 0);
  }
  if ((m = /^(\d+)\s*[-\s]\s*(\d+(?:\.\d+)?)$/.exec(s))) return Number(m[1]) * M_PER_FT + Number(m[2]) * 0.0254;
  if ((m = new RegExp(`^${num}$`).exec(s))) return bare === 'in' ? Number(m[1]) * 0.0254 : Number(m[1]) * M_PER_FT;
  return null;
}

/** Degrees typed ("90", "90°", "-45") -> radians, or null. */
export function parseDeg(text: string): number | null {
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*°?\s*$/.exec(text);
  return m ? (Number(m[1]) * Math.PI) / 180 : null;
}
