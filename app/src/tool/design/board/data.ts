// Presentation board (lane D4b): the pure part. What a board says about a design (title, stats, key pieces), the
// sheet sizes and the slots each layout draws into, ink and paper presets, and the colour map that turns the blue
// blueprint into any ink on any paper. No DOM here.
import { M_PER_FT, type DesignDoc, type Item } from '../model';
import { BLUEPRINT } from '../contracts';

// ------------------------------------------------------------------ presets

export type BoardLayout = 'hero' | 'triptych' | 'diptych' | 'square' | 'story';

export const LAYOUTS: { id: BoardLayout; name: string; hint: string }[] = [
  { id: 'hero', name: 'Hero axon', hint: 'One large exploded axonometric, title, facts and key pieces' },
  { id: 'triptych', name: 'Axon + plan + view', hint: 'Axonometric, floor plan and an eye-level view on one sheet' },
  { id: 'diptych', name: 'Blueprint vs photo', hint: 'The same view drawn and rendered, side by side' },
  { id: 'square', name: 'Square post', hint: '1080 × 1080 for a feed' },
  { id: 'story', name: 'Story', hint: '1080 × 1920 for a story' },
];

export const INKS: { id: string; name: string; ink: string }[] = [
  { id: 'blue', name: 'Classic blue', ink: BLUEPRINT.ink },
  { id: 'black', name: 'Black', ink: '#1f1f22' },
  { id: 'terracotta', name: 'Terracotta', ink: '#b0502c' },
  { id: 'forest', name: 'Forest', ink: '#2e5a43' },
];

export const PAPERS: { id: string; name: string; paper: string }[] = [
  { id: 'white', name: 'White', paper: '#ffffff' },
  { id: 'warm', name: 'Warm', paper: '#f6f0e4' },
];

export interface BoardOptions {
  layout: BoardLayout;
  title: string;
  subtitle: string;
  ink: string;
  paper: string;
  /** Plan dimension strings. */
  dims: boolean;
  /** The faint drafting grid behind the drawings. */
  grid: boolean;
  /** Items lifted as callouts (ids, in order). */
  callouts: string[];
}

// ------------------------------------------------------------------ sheet geometry (board units = px at 1x)

export interface Rect { x: number; y: number; w: number; h: number }

export const SHEET: Record<BoardLayout, { w: number; h: number }> = {
  hero: { w: 1200, h: 849 },
  triptych: { w: 1200, h: 849 },
  diptych: { w: 1200, h: 849 },
  square: { w: 1080, h: 1080 },
  story: { w: 1080, h: 1920 },
};

/** The 3D pictures a board needs. axon = blueprint cut-away from the front left (with callouts) or back right; photo
 * = the same front-left cut-away rendered; eye = an eye-level outside view with the roof on. */
export type ShotKind = 'axon' | 'axonBack' | 'photoAxon' | 'eye';
export interface ShotSlot { kind: ShotKind; rect: Rect; callouts: boolean }

export interface BoardFrame {
  w: number;
  h: number;
  shots: ShotSlot[];
  plan?: Rect;
}

const M = 44;

/** Where each layout puts its pictures. Text is placed by the board itself. */
export function boardFrame(layout: BoardLayout): BoardFrame {
  const { w, h } = SHEET[layout];
  switch (layout) {
    case 'hero': {
      const colW = 300;
      return { w, h, shots: [{ kind: 'axon', rect: { x: M, y: M, w: w - 2 * M - colW - 36, h: h - 2 * M - 28 }, callouts: true }], plan: { x: w - M - colW, y: 560, w: colW, h: 196 } };
    }
    case 'triptych': {
      const top = 148, bottom = h - 112;
      const axW = 600;
      const rx = M + axW + 28, rw = w - M - rx;
      const ph = 300;
      return {
        w, h,
        shots: [
          { kind: 'axon', rect: { x: M, y: top, w: axW, h: bottom - top }, callouts: true },
          { kind: 'eye', rect: { x: rx, y: top, w: rw, h: ph }, callouts: false },
        ],
        plan: { x: rx, y: top + ph + 44, w: rw, h: bottom - (top + ph + 44) },
      };
    }
    case 'diptych': {
      const top = 148, bottom = h - 112, gap = 36;
      const pw = (w - 2 * M - gap) / 2;
      return {
        w, h,
        shots: [
          { kind: 'axon', rect: { x: M, y: top, w: pw, h: bottom - top }, callouts: false },
          { kind: 'photoAxon', rect: { x: M + pw + gap, y: top, w: pw, h: bottom - top }, callouts: false },
        ],
      };
    }
    case 'square':
      return { w, h, shots: [{ kind: 'axon', rect: { x: 40, y: 196, w: w - 80, h: 704 }, callouts: true }] };
    case 'story':
      return {
        w, h,
        shots: [
          { kind: 'axon', rect: { x: 40, y: 330, w: w - 80, h: 860 }, callouts: true },
          { kind: 'eye', rect: { x: 72, y: 1230, w: w - 144, h: 430 }, callouts: false },
        ],
      };
  }
}

// ------------------------------------------------------------------ what the board says

export interface BoardPiece { id: string; text: string; size: string }
export interface BoardStats {
  areaSqft: number;
  beds: number;
  baths: number;
  /** "24'-0" × 20'-0"" outside. */
  footprint: string;
  stories: string;
  cost: { total: number; low: number; high: number } | null;
}

const SQFT_PER_M2 = 1 / (M_PER_FT * M_PER_FT);

/** Feet and inches, rounded to the inch: 7.32 → 24'-0". */
export function ftIn(m: number): string {
  let inch = Math.round(m / 0.0254);
  const ft = Math.floor(inch / 12);
  inch -= ft * 12;
  return `${ft}'-${inch}"`;
}

/** Bedrooms and baths: rooms of that kind, else (a studio) bedrooms 0. Half baths count as baths. */
export function roomCounts(doc: Pick<DesignDoc, 'rooms' | 'items'>): { beds: number; baths: number } {
  const beds = doc.rooms.filter((r) => r.kind === 'bedroom').length;
  let baths = doc.rooms.filter((r) => r.kind === 'bath').length;
  if (!baths && doc.items.some((i) => /^toilet|\.toilet|wc/.test(i.type))) baths = 1;
  return { beds, baths };
}

/** Gross floor area of the footprint (a loft counts its floor where it is 5 ft high or more, when given). */
export function grossSqft(doc: Pick<DesignDoc, 'footprint'>, areaM2?: number): number {
  const fp = doc.footprint;
  const a = areaM2 ?? fp.w * fp.d * (fp.stories === 2 ? 2 : 1);
  return Math.round(a * SQFT_PER_M2);
}

export function storiesText(s: 1 | 1.5 | 2): string {
  return s === 1.5 ? '1½ stories' : s === 2 ? '2 stories' : '1 story';
}

/** "$186k", "$1.2M". */
export function moneyShort(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '—';
  if (n >= 1e6) return `$${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M`;
  return `$${Math.round(n / 1000)}k`;
}

/** The callout text of an item: its own label, else the catalog name, in capitals. */
export const pieceText = (it: Pick<Item, 'label'>, name: string) => (it.label?.trim() || name).toUpperCase();

const WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six'];
const word = (n: number) => WORDS[n] ?? String(n);

/** A short default description for a design, from its rooms and size. */
export function defaultSubtitle(doc: DesignDoc, stats: BoardStats): string {
  const { beds, baths } = stats;
  const kind = beds === 0 ? 'studio' : `${word(beds)}-bedroom`;
  const kinds = new Set(doc.rooms.map((r) => r.kind));
  const parts: string[] = [];
  if (kinds.has('living') && kinds.has('kitchen')) parts.push('an open living room and kitchen');
  else if (kinds.has('living') || kinds.has('studio')) parts.push('an open living space');
  else if (kinds.has('kitchen')) parts.push('a kitchen');
  if (beds > 1) parts.push(`${word(beds)} bedrooms`);
  else if (beds === 1) parts.push('a quiet bedroom');
  if (baths) parts.push(baths === 1 ? 'a full bath' : `${word(baths)} baths`);
  if (kinds.has('laundry')) parts.push('laundry');
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0] ?? '';
  const levels = doc.footprint.stories === 1.5 ? ' with a sleeping loft' : doc.footprint.stories === 2 ? ' on two floors' : '';
  return `A ${stats.areaSqft.toLocaleString('en-US')} sq ft ${kind} backyard cottage${levels}${list ? `: ${list}` : ''}.`;
}

// ------------------------------------------------------------------ colour

export type RGB = [number, number, number];

export function hexRgb(hex: string): RGB {
  const h = hex.replace('#', '');
  const f = h.length === 3 ? h.split('').map((c) => c + c).join('') : h.slice(0, 6);
  const n = parseInt(f, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/**
 * The blueprint is ink mixed into white paper. Read how much ink a pixel holds from its red channel (the one the blue
 * ink moves most) and mix the new ink into the new paper by that much. As an SVG feColorMatrix (sRGB, values 0..1):
 * four rows of five. Identity when nothing changes.
 */
export function inkMatrix(ink: string, paper: string, from: string = BLUEPRINT.ink): number[] {
  const s = hexRgb(from).map((v) => v / 255);
  const i = hexRgb(ink).map((v) => v / 255);
  const p = hexRgb(paper).map((v) => v / 255);
  const k = 1 / Math.max(1e-3, 1 - s[0]);
  const rows: number[] = [];
  for (let c = 0; c < 3; c++) {
    const span = i[c] - p[c];
    // out = p + span * (1 - r) * k = (p + span k) - span k r
    rows.push(-span * k, 0, 0, 0, p[c] + span * k);
  }
  rows.push(0, 0, 0, 1, 0);
  return rows;
}

/** The same map on one pixel (tests, and canvases that cannot take SVG filters). */
export function mapInk(px: RGB, m: number[]): RGB {
  const r = px[0] / 255;
  const out = [0, 1, 2].map((c) => Math.round(Math.min(1, Math.max(0, m[c * 5] * r + m[c * 5 + 4])) * 255));
  return out as RGB;
}

export const isIdentityInk = (ink: string, paper: string) => ink.toLowerCase() === BLUEPRINT.ink && paper.toLowerCase() === '#ffffff';

// ------------------------------------------------------------------ text

/** Greedy word wrap by a width function (canvas measureText in the browser, a char estimate in tests). */
export function wrapText(text: string, maxW: number, width: (s: string) => number, maxLines = 99): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (width(next) <= maxW || !cur) cur = next;
    else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    let last = kept[maxLines - 1];
    while (last.length > 1 && width(`${last}…`) > maxW) last = last.slice(0, -1).trimEnd();
    kept[maxLines - 1] = `${last}…`;
    return kept;
  }
  return lines;
}

/** File name for a design: "one-bed-cottage-board-hero". */
export const fileBase = (name: string, layout: BoardLayout) =>
  `${(name || 'cottage').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'cottage'}-board-${layout}`;

/** Default callout picks: the doc's lifted items, else up to `max` key pieces (art, lantern, plant, a seat, AC). */
export function defaultCallouts(items: Item[], picks: (items: Item[], level: number, max?: number) => Item[], max = 4): string[] {
  const lifted = items.filter((i) => i.lift && i.level === 0);
  const out = lifted.map((i) => i.id);
  // Top up with key pieces the reference drawing would lift (one of each kind) to about three.
  for (const it of picks(items.filter((i) => !i.lift), 0, max)) if (out.length < Math.max(3, lifted.length) && !out.includes(it.id)) out.push(it.id);
  return out;
}
