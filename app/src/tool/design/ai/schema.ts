// Design Studio AI: the shapes that travel between the browser and api/design.ts, the JSON schemas Claude must
// answer in (structured outputs), the prompts, and the server-side sanitisers. Shared by both sides, so it stays
// plain TypeScript with no DOM and no React, and its imports carry .js for the Node function.
import type { DesignDoc, RoomKind } from '../model.js';
import type { CatalogItem, Category } from '../contracts.js';

// ------------------------------------------------------------------ limits
export const MAX_BRIEF = 1200;
export const MAX_CATALOG = 400;
export const MAX_FINISHES = 400;
export const MAX_IMAGE_B64 = 4_200_000; // Vercel functions accept ~4.5 MB bodies; base64 of a ~3 MB file
export const MAX_BODY = 4_400_000;
export const MAX_OUT_WALLS = 80;
export const MAX_OUT_OPENINGS = 80;
export const MAX_OUT_ROOMS = 30;
export const MAX_OUT_ITEMS = 160;
export const ROOM_KINDS: RoomKind[] = ['living', 'kitchen', 'dining', 'bedroom', 'bath', 'laundry', 'closet', 'hall', 'office', 'studio', 'other'];
export const ID_RE = /^[A-Za-z0-9._:-]{1,64}$/;

// ------------------------------------------------------------------ request
/** One catalog entry as the model sees it: id, words and default size (metres). */
export interface CatalogSummary {
  id: string;
  name: string;
  category: Category | string;
  w: number;
  d: number;
  h: number;
  mount: CatalogItem['mount'];
  rooms: string[];
  /** Doors and windows only. */
  opening?: 'door' | 'window' | 'opening';
}

/** The parts of the doc the model needs, on one level, rounded to the centimetre. */
export interface CompactDoc {
  w: number;
  d: number;
  ceiling: number;
  stories: number;
  level: number;
  walls: { id: string; a: [number, number]; b: [number, number]; kind: 'exterior' | 'interior'; thickness: number }[];
  openings: { id: string; wall: string; kind: string; type: string; t: number; width: number }[];
  rooms: { name: string; kind: string; seed: [number, number] }[];
  items: { type: string; x: number; y: number; rot: number; w: number; d: number; h: number; locked: boolean }[];
  /** Upper levels: stairs/ladders on the level below, whose hole comes up through this floor (keep it clear). */
  stairsBelow?: { type: string; x0: number; y0: number; x1: number; y1: number }[];
}

export type FurnishMode = 'layout' | 'furnish';
export interface FurnishBody {
  action: 'furnish';
  doc: CompactDoc;
  brief: string;
  mode: FurnishMode;
  /** 0, 1, 2: which design emphasis (see VARIANTS). Several are asked in parallel for options. */
  variant: number;
  budgetUsd?: number;
  catalog: CatalogSummary[];
  finishes: string[];
}

export type ImportMedia = 'image/png' | 'image/jpeg' | 'image/webp' | 'application/pdf';
export interface ImportBody {
  action: 'import';
  /** Base64 without the data: prefix. */
  data: string;
  mediaType: ImportMedia;
  /** Pixel size of the image as sent (PDF: 0, the model picks a 1000-wide frame). */
  width: number;
  height: number;
  /** Overall outside width of the building in metres, if the user knows it. */
  knownWidthM?: number;
  hint?: string;
}
export type DesignBody = FurnishBody | ImportBody;

// ------------------------------------------------------------------ model output (what the schema forces)
export interface FurnishWall { ref: string; x1: number; y1: number; x2: number; y2: number }
export interface FurnishOpening { wall: string; kind: 'door' | 'window' | 'opening'; type: string; t: number; width: number; swingLeft: boolean; hinge: 'a' | 'b' }
export interface FurnishRoom { name: string; kind: RoomKind; x: number; y: number; floor: string }
export interface FurnishItem {
  type: string;
  x: number;
  y: number;
  /** Degrees, clockwise on the plan. 0 = front faces +y. */
  rot: number;
  w: number;
  d: number;
  h: number;
  elev: number;
  finish: string;
  label: string;
  lift: boolean;
  accent: boolean;
  /** Wall-relative placement: the id/ref of the wall the item's back is on, or "" (free-standing). */
  against?: string;
}
export const FINISH_SLOTS = ['exterior', 'roof', 'trim', 'defaultFloor', 'defaultWall', 'cabinets', 'counters', 'backsplash', 'bathTile'] as const;
export type FinishSlot = (typeof FINISH_SLOTS)[number];
export type FurnishFinishes = Record<FinishSlot, string>;
export interface FurnishOption {
  title: string;
  summary: string;
  walls: FurnishWall[];
  openings: FurnishOpening[];
  rooms: FurnishRoom[];
  items: FurnishItem[];
  finishes: FurnishFinishes;
  notes: string[];
}

export type ScaleSource = 'dimension' | 'door' | 'known_width' | 'assumed';
export type OpeningStyle = 'single' | 'double' | 'pocket' | 'slider' | 'casement' | 'double_hung' | 'picture' | 'cased';
export interface ImportRaw {
  imageWidth: number;
  imageHeight: number;
  metresPerPixel: number;
  scaleSource: ScaleSource;
  scaleEvidence: string;
  walls: { x1: number; y1: number; x2: number; y2: number; exterior: boolean }[];
  openings: { kind: 'door' | 'window' | 'opening'; style: OpeningStyle; x: number; y: number; widthPx: number }[];
  rooms: { name: string; kind: RoomKind; x: number; y: number; areaSqft: number }[];
  /** Dimension strings read off the plan with the pixel span each measures (scale comes from these first). */
  dims?: ImportDim[];
  confidence: number;
  notes: string[];
}
export interface ImportDim { text: string; metres: number; x1: number; y1: number; x2: number; y2: number }

// ------------------------------------------------------------------ response
export type DesignErrorCode = 'bad_request' | 'not_configured' | 'rate_limited' | 'upstream' | 'refused' | 'too_large';
/** Tokens and wall time of the model call (additive; older servers leave it out). */
export interface DesignUsage { input: number; output: number; cacheRead: number; cacheWrite: number; ms: number }
export type DesignResponse =
  | { type: 'furnish'; option: FurnishOption; dropped: number; model: string; usage?: DesignUsage }
  | { type: 'import'; plan: ImportRaw; dropped: number; model: string; usage?: DesignUsage }
  | { type: 'error'; error: DesignErrorCode; message: string };

// ------------------------------------------------------------------ JSON schemas (structured outputs)
// Every property is required (optional ones cost grammar size; empty string / -1 / 0 mean "none" instead).
const obj = (properties: Record<string, unknown>) => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties });
const num = { type: 'number' };
const str = { type: 'string' };
const bool = { type: 'boolean' };
const arr = (items: unknown) => ({ type: 'array', items });

/** The furnish answer. Item and opening types are limited to the catalog when it is small enough. */
export function furnishSchema(catalogIds: string[] = [], openingIds: string[] = []) {
  const enumOr = (ids: string[]) => (ids.length > 0 && ids.length <= 250 ? { type: 'string', enum: ids } : str);
  return obj({
    title: str,
    summary: str,
    walls: arr(obj({ ref: str, x1: num, y1: num, x2: num, y2: num })),
    openings: arr(obj({ wall: str, kind: { type: 'string', enum: ['door', 'window', 'opening'] }, type: enumOr(openingIds), t: num, width: num, swingLeft: bool, hinge: { type: 'string', enum: ['a', 'b'] } })),
    rooms: arr(obj({ name: str, kind: { type: 'string', enum: ROOM_KINDS }, x: num, y: num, floor: str })),
    items: arr(obj({ type: enumOr(catalogIds), against: str, x: num, y: num, rot: num, w: num, d: num, h: num, elev: num, finish: str, label: str, lift: bool, accent: bool })),
    finishes: obj(Object.fromEntries(FINISH_SLOTS.map((k) => [k, str]))),
    notes: arr(str),
  });
}

export const IMPORT_SCHEMA = obj({
  imageWidth: num,
  imageHeight: num,
  metresPerPixel: num,
  scaleSource: { type: 'string', enum: ['dimension', 'door', 'known_width', 'assumed'] },
  scaleEvidence: str,
  walls: arr(obj({ x1: num, y1: num, x2: num, y2: num, exterior: bool })),
  openings: arr(obj({ kind: { type: 'string', enum: ['door', 'window', 'opening'] }, style: { type: 'string', enum: ['single', 'double', 'pocket', 'slider', 'casement', 'double_hung', 'picture', 'cased'] }, x: num, y: num, widthPx: num })),
  rooms: arr(obj({ name: str, kind: { type: 'string', enum: ROOM_KINDS }, x: num, y: num, areaSqft: num })),
  dims: arr(obj({ text: str, metres: num, x1: num, y1: num, x2: num, y2: num })),
  confidence: num,
  notes: arr(str),
});

// ------------------------------------------------------------------ prompts
export const FURNISH_SYSTEM = `You are the layout designer inside a cottage design studio (small backyard homes and ADUs in Pennsylvania).
You get the cottage shell, a catalog of furniture/fixtures/doors/windows, finish ids and a brief. You return one complete design as JSON.

COORDINATES (all metres)
- Plan space: x to the right, y DOWN. Origin = outer top-left corner of the footprint. The footprint spans x 0..w, y 0..d.
- The FRONT of the cottage (main entry, street side) is the bottom edge, y = d.
- Walls are centre lines. Exterior wall centre lines sit 0.075 m inside the outline, so their inside faces are at x = 0.15, x = w - 0.15, y = 0.15, y = d - 0.15. Interior walls are 0.10 m thick.
- Item (x, y) = centre of the item's footprint. w = width side to side as you face the item's front, d = depth front to back, h = height.
- rot is degrees clockwise on the plan. rot 0: the front faces +y (down). 90: front faces -x (left). 180: faces -y (up). 270: faces +x (right).
  So with its back against the top wall use 0, against the right wall 90, against the bottom wall 180, against the left wall 270.

WALLS AND OPENINGS
- New interior walls: give each a short ref ("w1", "w2"), horizontal or vertical only. Each end must land exactly on another wall's centre line (an exterior centre line or another interior wall), so every room is closed.
- Openings: "wall" = an existing wall id from the shell or the ref of a new wall. t = distance in metres from that wall's start point (a, or x1,y1) to the opening centre. Keep openings at least 0.1 m from wall ends and from each other.
- Every room must be reachable through doors or cased openings. Keep the existing entry door; add one on the front wall (y = d side) if there is none.
- Windows go on exterior walls only. Every bedroom needs an egress window (at least 0.6 m wide). Living spaces get good daylight.
- type must be a door or window id from the catalog (the ones marked door/window/opening).

ROOMS
- One room entry per enclosed space: name (Title Case, short), kind, and (x, y) = a point well inside that room. floor = a finish id or "".
- Habitable rooms at least 6.5 m2 and 2.1 m in every direction. Hallways at least 0.91 m clear (1.07 m if accessible). Interior doors 0.81 m (0.91 m if accessible).
- Accessible briefs: 1.52 m turning circle in bath and kitchen, roll-in shower instead of a tub, 0.91 m doors, no steps.

FURNITURE (wall-relative placement)
- Shell items marked locked: true stay exactly where they are: plan around them and do not add them again. Every other current item is replaced by your list.
- Use only catalog ids. w, d, h = 0 means the catalog default size; change sizes only when the room needs it. elev = -1 means the catalog default height above the floor.
- against = the id (shell wall) or ref (your new wall) of the wall the item's BACK is on, or "" for a free-standing item (tables, chairs, rugs, islands, a sofa floating in a room, lamps, plants). The studio then puts the back flush on that wall's face on the side where (x, y) is and turns the front into the room, so give (x, y) on the correct side of the wall, roughly where along it, and rot to match. Use against for: beds (headboard), sofas on a wall, dressers, wardrobes, bookshelves, desks, media units, every kitchen base/wall cabinet, sink, range, fridge, dishwasher, hood, toilet, vanity, tub, shower, washer/dryer, shelves, art, AC units.
- Centre of an item with its back on a face: the face coordinate plus or minus half its depth. Example: a 0.64 m deep base cabinet on the inside face y = 0.15 has y = 0.15 + 0.32 = 0.47 and rot 0. WALL FACES in the message list every face.
- Every item fully inside its room, not overlapping walls, door swings (a door's width out from the wall on the side it opens to), doorways, stair holes or other items. A rug may sit under furniture; counter items sit on counters. Wall cabinets and hoods sit above base cabinets on the same wall.
- Clear floor (do not put anything here):
  - toilet: 0.38 m from its centre to any side wall or fixture, 0.53 m in front;
  - vanity / basin and tub: 0.53 m in front; shower: 0.61 m in front;
  - kitchen work aisle 1.07 m in front of counters, sink, range, fridge and dishwasher (0.91 m minimum), 1.52 m when accessible;
  - beds: 0.6 m beside each long side used to get in, 0.9 m at the foot when it faces a wall or furniture;
  - seating: 0.45 m from sofa to coffee table, 0.76 m paths past seating; 0.9 m main walkways from every door to every room;
  - dining: 0.9 m behind each chair to a wall or other furniture; desk chair 0.9 m behind the desk;
  - washer/dryer 0.9 m in front; wardrobe/dresser 0.9 m in front.
- Kitchens: one continuous run of base cabinets (sink, dishwasher and range in it), fridge at a run end, wall cabinets above; L or galley when space allows. Sinks under or near a window when possible.
- Mark 2 to 4 signature pieces with lift: true and a short UPPERCASE label ("KEY VISUAL ARTWORK", "READING NOOK"). Set accent: true on 1 to 3 items. Others: label "", lift false, accent false.
- finish = a finish id that suits the item, or "".
- Before answering, check each room: list its pieces, confirm each fits with the clear floor above, and drop or shrink a piece rather than crowd it.

FINISHES
- finishes.exterior / roof / trim / defaultFloor / defaultWall / cabinets / counters / backsplash / bathTile: finish ids from the list that suit the slot, or "" to keep the current one.

Return title (3 to 6 words), summary (one or two plain sentences about the idea), and notes (short plain sentences: trade-offs or anything you could not fit). No markdown.`;

export const FURNISH_MODES: Record<FurnishMode, string> = {
  layout: 'MODE: layout. Plan the rooms: your interior walls, rooms and interior doors replace the current interior ones on this level. Exterior walls stay; keep their doors and windows and add windows or doors on them where the plan needs them. Then furnish every room.',
  furnish: 'MODE: furnish only. Keep every wall, opening and room exactly as they are: return walls [], openings [] and rooms []. Your items replace the current unlocked items on this level.',
};

export const VARIANTS = [
  'Design emphasis: balanced and calm. Practical everyday layout, generous circulation.',
  'Design emphasis: open and airy. As few interior walls as the brief allows, one open living/kitchen space, long sight lines to windows.',
  'Design emphasis: storage and privacy. Separate rooms where useful, closets and built-in storage, quiet bedroom away from the entry.',
];

export const IMPORT_SYSTEM = `You read architectural floor plan images for a cottage design studio and return the plan as JSON geometry.

COORDINATES
- Pixel coordinates of the image as sent: origin top-left, x to the right, y down. Echo the frame size you used in imageWidth and imageHeight.

WALLS
- Trace every wall as centre-line segments: the outer outline (exterior: true) and every interior partition (exterior: false).
- One segment per straight run from corner or junction to corner or junction. Do not break a wall at doors or windows; openings are listed separately.
- Where walls meet, their endpoints must be the same point (or the end must sit on the other wall's centre line).
- Ignore furniture, fixtures, stairs, dimension lines, text, hatching, decks and landscaping.

OPENINGS
- (x, y) = centre of the opening on the wall centre line; widthPx = its width along the wall in pixels.
- kind: door, window, or opening (a cased opening with no door). style: single, double, pocket, slider (doors); casement, double_hung, picture, slider (windows); cased (openings).

ROOMS
- name = the label as written ("BEDROOM 2", "Kitchen"); kind = the closest kind; (x, y) = a point inside the room (the label position is fine).
- areaSqft = the area if written on the plan (convert m2 to sq ft), else -1.

SCALE
- dims: every dimension string you can read (overall dimensions first, up to 12): text exactly as written (12'-6", 3.80 m, 3800, 20'), metres = its value in metres, and x1, y1, x2, y2 = the pixel points at the two ends of the span it measures (the tick marks, arrows or extension lines at the ends of the dimension line, not the text). The studio computes the scale from these.
- metresPerPixel: your own estimate: a dimension in metres divided by the pixel length of the span it measures. scaleSource "dimension"; say which dimension in scaleEvidence.
- If the user gives the overall outside width, use it: scaleSource "known_width".
- With neither: use door widths (interior doors about 0.81 m, entry doors about 0.91 m): scaleSource "door". If nothing works, assume the building is 9 m wide: "assumed".
- Hand sketches: walls are wobbly lines; trace the straight wall each one means. A gap in a wall line with an arc or a dashed quarter circle is a door; short double lines across or beside a wall are windows.

confidence = 0 to 1, how sure you are that the walls are right. notes = short plain sentences about anything unclear or skipped.
If the image is not a floor plan, return empty arrays, confidence 0 and say so in notes. No markdown.`;

// ------------------------------------------------------------------ user messages
const r2 = (v: number) => Math.round(v * 100) / 100;

export function catalogText(catalog: CatalogSummary[]) {
  const hasOpenings = catalog.some((c) => c.opening || c.category === 'door' || c.category === 'window');
  const defaults = hasOpenings ? '' : `\nDOOR/WINDOW IDS: ${DEFAULT_OPENING_IDS.join(', ')}`;
  if (!catalog.length) return `CATALOG: (empty: place no items; return items []).${defaults}`;
  const rows = catalog.map((c) => `${c.id} | ${c.name} | ${c.category} | ${r2(c.w)}x${r2(c.d)}x${r2(c.h)} | ${c.mount}${c.opening ? ` | ${c.opening}` : ''}${c.rooms.length ? ` | rooms: ${c.rooms.join(',')}` : ''}`);
  return `CATALOG (id | name | category | default w x d x h m | mount | door/window | rooms):\n${rows.join('\n')}${defaults}`;
}

export function finishesText(finishes: string[]) {
  return finishes.length ? `FINISH IDS:\n${finishes.join(', ')}` : 'FINISH IDS: (none: use "" everywhere).';
}

export function furnishUserText(b: Pick<FurnishBody, 'doc' | 'brief' | 'mode' | 'variant' | 'budgetUsd'>) {
  const budget = b.budgetUsd && b.budgetUsd > 0 ? `\nBUDGET: about $${Math.round(b.budgetUsd).toLocaleString('en-US')} for furniture and finishes; choose modest pieces and finishes when it is tight.` : '';
  return `${FURNISH_MODES[b.mode]}
${VARIANTS[b.variant % VARIANTS.length]}${budget}

SHELL (level ${b.doc.level}): ${JSON.stringify(b.doc)}

WALL FACES (the surfaces pieces back onto; x/y in metres):
${wallFacesText(b.doc)}${stairsText(b.doc)}

BRIEF: ${b.brief.trim() || 'A comfortable one-bedroom cottage for one or two people.'}`;
}

/** Each wall's face(s) on the room side, as lines a piece can back onto. Exterior: the inside face only. */
export function wallFacesText(doc: Pick<CompactDoc, 'walls' | 'w' | 'd'>) {
  const rows: string[] = [];
  for (const w of doc.walls) {
    const [ax, ay] = w.a;
    const [bx, by] = w.b;
    const h = Math.abs(by - ay) < 0.02;
    const v = Math.abs(bx - ax) < 0.02;
    if (!h && !v) continue;
    const t = (w.thickness || 0.1) / 2;
    const run = h ? `x ${r2(Math.min(ax, bx))}..${r2(Math.max(ax, bx))}` : `y ${r2(Math.min(ay, by))}..${r2(Math.max(ay, by))}`;
    const line = h ? ay : ax;
    const faces: string[] = [];
    if (w.kind === 'exterior') {
      // the inside face is the one toward the middle of the footprint
      const mid = h ? doc.d / 2 : doc.w / 2;
      const f = line < mid ? line + t : line - t;
      faces.push(`${h ? 'y' : 'x'} = ${r2(f)} (inside, room ${h ? (f > line ? 'below' : 'above') : f > line ? 'right' : 'left'})`);
    } else {
      faces.push(`${h ? 'y' : 'x'} = ${r2(line - t)} (${h ? 'above' : 'left'} side)`, `${h ? 'y' : 'x'} = ${r2(line + t)} (${h ? 'below' : 'right'} side)`);
    }
    rows.push(`${w.id}: ${w.kind}, ${h ? 'horizontal' : 'vertical'}, ${run}; face ${faces.join('; face ')}`);
  }
  rows.push('Your new walls: horizontal at y = Y (0.10 thick) have faces y = Y - 0.05 and Y + 0.05; vertical at x = X have faces x = X - 0.05 and X + 0.05.');
  return rows.join('\n');
}

function stairsText(doc: Pick<CompactDoc, 'stairsBelow'>) {
  if (!doc.stairsBelow?.length) return '';
  const rows = doc.stairsBelow.map((s) => `- ${s.type}: x ${r2(s.x0)}..${r2(s.x1)}, y ${r2(s.y0)}..${r2(s.y1)}`);
  return `\n\nSTAIR HOLES from the level below come up here (keep them and a 0.9 m landing at the top clear; put no items on them):\n${rows.join('\n')}`;
}

export function importUserText(b: Pick<ImportBody, 'width' | 'height' | 'knownWidthM' | 'hint' | 'mediaType'>) {
  const frame =
    b.mediaType === 'application/pdf'
      ? 'The plan is page 1 of the attached PDF. Use a coordinate frame 1000 units wide for that page, height in proportion, and report it in imageWidth/imageHeight.'
      : `The image is ${Math.round(b.width)} x ${Math.round(b.height)} pixels.`;
  const known = b.knownWidthM && b.knownWidthM > 0 ? `\nThe user says the overall outside width (left to right) is ${r2(b.knownWidthM)} m.` : '';
  const hint = b.hint?.trim() ? `\nUser note: ${b.hint.trim().slice(0, 300)}` : '';
  return `${frame}${known}${hint}\nExtract the walls, openings, rooms and scale.`;
}

// ------------------------------------------------------------------ request validation (server)
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isStr = (v: unknown, max = 200): v is string => typeof v === 'string' && v.length <= max;
const pair = (v: unknown) => Array.isArray(v) && v.length === 2 && isNum(v[0]) && isNum(v[1]);

/** The body must be one of the two actions, with sane sizes. Returns a reason when it is not. */
export function checkBody(body: unknown): { ok: true; body: DesignBody } | { ok: false; reason: string } {
  const b = body as Record<string, unknown> | null;
  if (!b || typeof b !== 'object') return { ok: false, reason: 'Expected a JSON object' };
  if (b.action === 'furnish') {
    const d = b.doc as CompactDoc | undefined;
    if (!d || !isNum(d.w) || !isNum(d.d) || d.w < 2 || d.w > 40 || d.d < 2 || d.d > 40) return { ok: false, reason: 'doc.w and doc.d must be 2 to 40 m' };
    if (!Array.isArray(d.walls) || d.walls.length > 200 || !d.walls.every((w) => w && isStr(w.id, 64) && pair(w.a) && pair(w.b))) return { ok: false, reason: 'doc.walls is not valid' };
    if (!Array.isArray(d.openings) || d.openings.length > 200) return { ok: false, reason: 'doc.openings is not valid' };
    if (!Array.isArray(d.rooms) || d.rooms.length > 60) return { ok: false, reason: 'doc.rooms is not valid' };
    if (!Array.isArray(d.items) || d.items.length > 400) return { ok: false, reason: 'doc.items is not valid' };
    if (!isStr(b.brief, MAX_BRIEF)) return { ok: false, reason: `brief must be text up to ${MAX_BRIEF} characters` };
    if (b.mode !== 'layout' && b.mode !== 'furnish') return { ok: false, reason: 'mode must be layout or furnish' };
    if (!Number.isInteger(b.variant) || (b.variant as number) < 0 || (b.variant as number) > 9) return { ok: false, reason: 'variant must be 0 to 9' };
    if (b.budgetUsd !== undefined && (!isNum(b.budgetUsd) || b.budgetUsd < 0 || b.budgetUsd > 5_000_000)) return { ok: false, reason: 'budgetUsd is not valid' };
    if (!Array.isArray(b.catalog) || b.catalog.length > MAX_CATALOG) return { ok: false, reason: 'catalog is not valid' };
    if (!Array.isArray(b.finishes) || b.finishes.length > MAX_FINISHES || !b.finishes.every((f) => isStr(f, 64) && ID_RE.test(f))) return { ok: false, reason: 'finishes must be ids' };
    // Catalog rows: keep only well-formed ones; the model never sees free text from here except names.
    const catalog = (b.catalog as CatalogSummary[])
      .filter((c) => c && isStr(c.id, 64) && ID_RE.test(c.id) && isNum(c.w) && isNum(c.d) && isNum(c.h))
      .map((c) => ({
        id: c.id,
        name: String(c.name ?? c.id).replace(/[\n\r|]/g, ' ').slice(0, 48),
        category: String(c.category ?? '').replace(/[^a-z_-]/gi, '').slice(0, 20),
        w: c.w,
        d: c.d,
        h: c.h,
        mount: (['floor', 'wall', 'ceiling', 'counter'] as const).includes(c.mount) ? c.mount : 'floor',
        rooms: Array.isArray(c.rooms) ? c.rooms.filter((r) => ROOM_KINDS.includes(r as RoomKind)).slice(0, 11) : [],
        ...(c.opening && ['door', 'window', 'opening'].includes(c.opening) ? { opening: c.opening } : {}),
      }));
    // Stair holes from the level below: numbers only, a handful at most.
    const sb = Array.isArray(d.stairsBelow)
      ? d.stairsBelow.slice(0, 8).filter((x) => x && isNum(x.x0) && isNum(x.y0) && isNum(x.x1) && isNum(x.y1)).map((x) => ({ type: ID_RE.test(String(x.type)) ? String(x.type) : 'stair', x0: x.x0, y0: x.y0, x1: x.x1, y1: x.y1 }))
      : undefined;
    const doc: CompactDoc = { ...d, ...(sb ? { stairsBelow: sb } : {}) };
    if (!sb) delete doc.stairsBelow;
    return { ok: true, body: { ...(b as unknown as FurnishBody), doc, catalog } };
  }
  if (b.action === 'import') {
    if (typeof b.data !== 'string' || !b.data.length) return { ok: false, reason: 'data (base64) is required' };
    if (b.data.length > MAX_IMAGE_B64) return { ok: false, reason: 'The file is too large. Use an image under about 3 MB.' };
    if (!/^[A-Za-z0-9+/=\s]+$/.test(b.data.slice(0, 4096))) return { ok: false, reason: 'data must be base64 without a data: prefix' };
    if (!['image/png', 'image/jpeg', 'image/webp', 'application/pdf'].includes(b.mediaType as string)) return { ok: false, reason: 'mediaType must be PNG, JPEG, WebP or PDF' };
    if (b.mediaType !== 'application/pdf' && (!isNum(b.width) || !isNum(b.height) || b.width < 16 || b.height < 16 || b.width > 8000 || b.height > 8000)) return { ok: false, reason: 'width and height must be 16 to 8000 px' };
    if (b.knownWidthM !== undefined && (!isNum(b.knownWidthM) || b.knownWidthM <= 0 || b.knownWidthM > 100)) return { ok: false, reason: 'knownWidthM is not valid' };
    if (b.hint !== undefined && !isStr(b.hint, 300)) return { ok: false, reason: 'hint is too long' };
    return { ok: true, body: b as unknown as ImportBody };
  }
  return { ok: false, reason: 'action must be furnish or import' };
}

// ------------------------------------------------------------------ output sanitising (server, then client again)
const clampN = (v: unknown, lo: number, hi: number, dflt: number) => (isNum(v) ? Math.min(hi, Math.max(lo, v)) : dflt);
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max) : '');
const kindOf = (v: unknown): RoomKind => (ROOM_KINDS.includes(String(v).toLowerCase() as RoomKind) ? (String(v).toLowerCase() as RoomKind) : 'other');

/**
 * Keep only what the doc and catalog allow: item/opening types from the catalog sent with the request, walls that
 * exist or were just made, numbers inside the footprint (with a margin), short strings. Counts what it dropped.
 */
export function sanitizeFurnish(raw: unknown, ctx: { w: number; d: number; catalogIds: Set<string>; openingIds: Set<string>; wallIds: Set<string>; finishIds: Set<string> }): { option: FurnishOption; dropped: number } {
  const r = (raw ?? {}) as Partial<Record<keyof FurnishOption, unknown>>;
  let dropped = 0;
  const M = 0.5; // margin outside the footprint the repair step can still pull back in
  const X = (v: unknown) => clampN(v, -M, ctx.w + M, NaN);
  const Y = (v: unknown) => clampN(v, -M, ctx.d + M, NaN);
  const finish = (v: unknown) => {
    const s = text(v, 64);
    return s && ctx.finishIds.has(s) ? s : '';
  };
  const list = <T>(v: unknown, max: number, fn: (x: Record<string, unknown>) => T | null): T[] => {
    if (!Array.isArray(v)) return [];
    const out: T[] = [];
    for (const x of v.slice(0, max)) {
      const y = x && typeof x === 'object' ? fn(x as Record<string, unknown>) : null;
      if (y) out.push(y);
      else dropped++;
    }
    dropped += Math.max(0, v.length - max);
    return out;
  };

  const refs = new Set<string>();
  const walls = list(r.walls, MAX_OUT_WALLS, (x) => {
    const ref = text(x.ref, 24) || `w${refs.size + 1}`;
    const p = { x1: X(x.x1), y1: Y(x.y1), x2: X(x.x2), y2: Y(x.y2) };
    if (![p.x1, p.y1, p.x2, p.y2].every(Number.isFinite) || Math.hypot(p.x2 - p.x1, p.y2 - p.y1) < 0.2) return null;
    if (refs.has(ref) || ctx.wallIds.has(ref)) return null; // a ref may not shadow another wall
    refs.add(ref);
    return { ref, ...p };
  });
  const openings = list(r.openings, MAX_OUT_OPENINGS, (x) => {
    const wall = text(x.wall, 64);
    const type = text(x.type, 64);
    const kind = (['door', 'window', 'opening'] as const).find((k) => k === x.kind);
    if (!kind || !(ctx.wallIds.has(wall) || refs.has(wall))) return null;
    if (!ctx.openingIds.has(type)) return null;
    const t = clampN(x.t, 0, 60, NaN);
    const width = clampN(x.width, 0.3, 4, NaN);
    if (!Number.isFinite(t) || !Number.isFinite(width)) return null;
    return { wall, kind, type, t, width, swingLeft: x.swingLeft === true, hinge: x.hinge === 'b' ? ('b' as const) : ('a' as const) };
  });
  const rooms = list(r.rooms, MAX_OUT_ROOMS, (x) => {
    const p = { x: X(x.x), y: Y(x.y) };
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
    return { name: text(x.name, 40) || 'Room', kind: kindOf(x.kind), ...p, floor: finish(x.floor) };
  });
  const items = list(r.items, MAX_OUT_ITEMS, (x) => {
    const type = text(x.type, 64);
    if (!ctx.catalogIds.has(type)) return null;
    const p = { x: X(x.x), y: Y(x.y) };
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
    return {
      type,
      ...p,
      rot: isNum(x.rot) ? ((x.rot % 360) + 360) % 360 : 0,
      w: clampN(x.w, 0, 12, 0),
      d: clampN(x.d, 0, 12, 0),
      h: clampN(x.h, 0, 6, 0),
      elev: clampN(x.elev, -1, 6, -1),
      finish: finish(x.finish),
      label: text(x.label, 40).toUpperCase(),
      lift: x.lift === true,
      accent: x.accent === true,
      against: (() => {
        const a = text(x.against, 64);
        return a && (ctx.wallIds.has(a) || refs.has(a)) ? a : '';
      })(),
    };
  });
  const f = (r.finishes ?? {}) as Record<string, unknown>;
  const notes = Array.isArray(r.notes) ? r.notes.slice(0, 8).map((n) => text(n, 240)).filter(Boolean) : [];
  return {
    option: {
      title: text(r.title, 60) || 'AI layout',
      summary: text(r.summary, 400),
      walls,
      openings,
      rooms,
      items,
      finishes: Object.fromEntries(FINISH_SLOTS.map((k) => [k, finish(f[k])])) as FurnishFinishes,
      notes,
    },
    dropped,
  };
}

/**
 * A dimension string in metres: 12'-6", 12' 6", 12'6, 20', 6" (feet/inches), 3.80 m, 380 cm, 3800 mm, 3800 (bare
 * numbers over 100 are millimetres). Null when it cannot be read.
 */
export function parseDimText(raw: string): number | null {
  const t = raw.replace(/[’′]/g, "'").replace(/[”″]|''/g, '"').trim().toLowerCase();
  let m = /^(\d+(?:\.\d+)?)\s*'\s*[-\s]?\s*(?:(\d+(?:\.\d+)?)(?:\s+(\d+)\/(\d+))?\s*"?)?$/.exec(t);
  if (m) {
    const inch = (m[2] ? Number(m[2]) : 0) + (m[3] && m[4] ? Number(m[3]) / Number(m[4]) : 0);
    return (Number(m[1]) * 12 + inch) * 0.0254;
  }
  m = /^(\d+(?:\.\d+)?)\s*"$/.exec(t);
  if (m) return Number(m[1]) * 0.0254;
  m = /^(\d+(?:[.,]\d+)?)\s*(m|cm|mm)?$/.exec(t);
  if (m) {
    const v = Number(m[1].replace(',', '.'));
    const unit = m[2] ?? (v > 100 ? 'mm' : 'm');
    return unit === 'mm' ? v / 1000 : unit === 'cm' ? v / 100 : v;
  }
  return null;
}

/** Plan import: numbers inside the image frame, enums checked, strings short. */
export function sanitizeImport(raw: unknown, frame: { width: number; height: number }): { plan: ImportRaw; dropped: number } {
  const r = (raw ?? {}) as Record<string, unknown>;
  let dropped = 0;
  const W = isNum(r.imageWidth) && r.imageWidth > 0 && r.imageWidth <= 20000 ? r.imageWidth : frame.width || 1000;
  const H = isNum(r.imageHeight) && r.imageHeight > 0 && r.imageHeight <= 20000 ? r.imageHeight : frame.height || 1000;
  const inX = (v: unknown) => clampN(v, -0.05 * W, 1.05 * W, NaN);
  const inY = (v: unknown) => clampN(v, -0.05 * H, 1.05 * H, NaN);
  const list = <T>(v: unknown, max: number, fn: (x: Record<string, unknown>) => T | null): T[] => {
    if (!Array.isArray(v)) return [];
    const out: T[] = [];
    for (const x of v.slice(0, max)) {
      const y = x && typeof x === 'object' ? fn(x as Record<string, unknown>) : null;
      if (y) out.push(y);
      else dropped++;
    }
    dropped += Math.max(0, v.length - max);
    return out;
  };
  const walls = list(r.walls, 300, (x) => {
    const p = { x1: inX(x.x1), y1: inY(x.y1), x2: inX(x.x2), y2: inY(x.y2) };
    if (![p.x1, p.y1, p.x2, p.y2].every(Number.isFinite) || Math.hypot(p.x2 - p.x1, p.y2 - p.y1) < 1) return null;
    return { ...p, exterior: x.exterior === true };
  });
  const STYLES: OpeningStyle[] = ['single', 'double', 'pocket', 'slider', 'casement', 'double_hung', 'picture', 'cased'];
  const openings = list(r.openings, 200, (x) => {
    const kind = (['door', 'window', 'opening'] as const).find((k) => k === x.kind);
    const p = { x: inX(x.x), y: inY(x.y) };
    const widthPx = clampN(x.widthPx, 1, Math.max(W, H), NaN);
    if (!kind || !Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(widthPx)) return null;
    const style = STYLES.find((s) => s === x.style) ?? (kind === 'window' ? 'casement' : kind === 'door' ? 'single' : 'cased');
    return { kind, style, ...p, widthPx };
  });
  const rooms = list(r.rooms, 60, (x) => {
    const p = { x: inX(x.x), y: inY(x.y) };
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
    return { name: text(x.name, 40) || 'Room', kind: kindOf(x.kind), ...p, areaSqft: clampN(x.areaSqft, -1, 20000, -1) };
  });
  const dims = list(r.dims, 12, (x) => {
    const p = { x1: inX(x.x1), y1: inY(x.y1), x2: inX(x.x2), y2: inY(x.y2) };
    if (![p.x1, p.y1, p.x2, p.y2].every(Number.isFinite) || Math.hypot(p.x2 - p.x1, p.y2 - p.y1) < 10) return null;
    const t = text(x.text, 24);
    const metres = parseDimText(t) ?? clampN(x.metres, 0, 100, NaN);
    if (!Number.isFinite(metres) || metres < 0.3 || metres > 60) return null;
    return { text: t, metres, ...p };
  });
  const src = (['dimension', 'door', 'known_width', 'assumed'] as const).find((s) => s === r.scaleSource) ?? 'assumed';
  return {
    plan: {
      imageWidth: W,
      imageHeight: H,
      metresPerPixel: clampN(r.metresPerPixel, 0, 10, 0),
      scaleSource: src,
      scaleEvidence: text(r.scaleEvidence, 200),
      walls,
      openings,
      rooms,
      dims,
      confidence: clampN(r.confidence, 0, 1, 0),
      notes: Array.isArray(r.notes) ? r.notes.slice(0, 10).map((n) => text(n, 240)).filter(Boolean) : [],
    },
    dropped,
  };
}

// ------------------------------------------------------------------ doc -> compact (client)
export function compactDoc(doc: DesignDoc, level = 0): CompactDoc {
  const c = (v: number) => Math.round(v * 100) / 100;
  const mm = (v: number) => Math.round(v * 1000) / 1000;
  const walls = doc.walls.filter((w) => w.level === level);
  const wallIds = new Set(walls.map((w) => w.id));
  return {
    w: c(doc.footprint.w),
    d: c(doc.footprint.d),
    ceiling: c(doc.footprint.ceiling),
    stories: doc.footprint.stories,
    level,
    // walls to the millimetre: exterior centre lines sit at 0.075, and the faces the prompt lists must come out exact
    walls: walls.map((w) => ({ id: w.id, a: [mm(w.a.x), mm(w.a.y)], b: [mm(w.b.x), mm(w.b.y)], kind: w.kind, thickness: mm(w.thickness) })),
    openings: doc.openings.filter((o) => wallIds.has(o.wallId)).map((o) => ({ id: o.id, wall: o.wallId, kind: o.kind, type: o.type, t: c(o.t), width: c(o.width) })),
    rooms: doc.rooms.filter((r) => r.level === level).map((r) => ({ name: r.name, kind: r.kind, seed: [c(r.seed.x), c(r.seed.y)] })),
    ...(level > 0
      ? {
          stairsBelow: doc.items
            .filter((i) => i.level === level - 1 && /stair|ladder/i.test(i.type))
            .map((i) => {
              const cs = Math.abs(Math.cos(i.rot));
              const sn = Math.abs(Math.sin(i.rot));
              const hx = (cs * i.size.w + sn * i.size.d) / 2;
              const hy = (sn * i.size.w + cs * i.size.d) / 2;
              return { type: i.type, x0: c(i.pos.x - hx), y0: c(i.pos.y - hy), x1: c(i.pos.x + hx), y1: c(i.pos.y + hy) };
            }),
        }
      : {}),
    items: doc.items
      .filter((i) => i.level === level)
      .map((i) => ({ type: i.type, x: c(i.pos.x), y: c(i.pos.y), rot: Math.round((i.rot * 180) / Math.PI), w: c(i.size.w), d: c(i.size.d), h: c(i.size.h), locked: !!i.locked })),
  };
}

/** Catalog entries -> the summary rows the model sees (any CatalogItem-like list works). */
export function summarizeCatalog(items: Pick<CatalogItem, 'id' | 'name' | 'category' | 'size' | 'mount' | 'rooms' | 'opening'>[]): CatalogSummary[] {
  return items.slice(0, MAX_CATALOG).map((c) => {
    const opening = c.opening?.kind ?? (c.category === 'door' ? 'door' : c.category === 'window' ? 'window' : undefined);
    return {
      id: c.id,
      name: c.name,
      category: c.category,
      w: c.size.w,
      d: c.size.d,
      h: c.size.h,
      mount: c.mount,
      rooms: c.rooms ?? [],
      ...(opening ? { opening } : {}),
    };
  });
}

/** Conventional door/window ids, allowed when the catalog has no doors or windows of its own yet. */
export const DEFAULT_OPENING_IDS = ['door.single', 'door.double', 'door.pocket', 'door.slider', 'door.opening', 'window.casement', 'window.double-hung', 'window.picture', 'window.slider'];

/** Which ids are doors/windows and which are furniture, from the summary rows. */
export function splitCatalogIds(catalog: CatalogSummary[]) {
  const openingIds: string[] = [];
  const itemIds: string[] = [];
  for (const c of catalog) (c.opening || c.category === 'door' || c.category === 'window' ? openingIds : itemIds).push(c.id);
  return { openingIds: openingIds.length ? openingIds : DEFAULT_OPENING_IDS, itemIds };
}
