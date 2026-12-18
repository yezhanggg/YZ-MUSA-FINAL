// Drawing sheets: the set, laid out live from the doc. Five Tabloid (17 x 11 in) landscape sheets:
//   A1 floor plan(s) + room schedule   A2 exterior elevations   A3 building sections
//   A4 axonometric cut-away            A5 schedules (doors, windows, finishes, areas, cost, code checks)
// Every sheet: border, title block (project, lot, date, scale, sheet number, "Concept design — not for
// construction"). buildSheets() is the one entry; SheetsPanel renders and exports what it returns.
import type { ReactElement } from 'react';
import type { Check } from '../contracts';
import type { DesignDoc, Room, Vec2 } from '../model';
import { exteriorSpec, type ExteriorSide } from '../exterior';
import * as G from '../geometry';
import { catalogItem, itemName } from '../plan/catalogLink';
import { ftIn } from '../plan/units';
import { exteriorOf, roofOf } from '../finishes/finishes';
import { estimate, type DesignCost } from '../finishes/cost';
import { runChecks } from '../rules/checks';
import { axonScene } from './axon';
import { AxonDrawing, ElevationDrawing, Placeholder, PlanDrawing, SectionDrawing, type SectionMark } from './drawings';
import { elevationOf, GRADE, longAxis, roofModel, sectionOf, SIDES, FOOTING, type Elevation } from './elevation';
import {
  AREA, DrawingTitle, fitScale, Frame, INK, LW, noteHeight, NoteBox, NorthArrow, PAPER, ScaleBar, SOFT, Table, tableHeight, Txt,
  type Col, type Scale, type TitleInfo,
} from './kit';
import { areaSummary, finishSchedule, openingSchedule, roomSchedule, sizeText, sqft } from './schedules';

export type SheetId = 'A1' | 'A2' | 'A3' | 'A4' | 'A5';
export interface SheetDef { id: SheetId; title: string; scale: string; node: ReactElement }

export interface SheetOpts {
  date?: Date;
  /** PNG data URL of the 3D view (store.pickers['3d'].snapshot) for A4; without it A4 is drawn from the doc. */
  snapshot?: string | null;
  /** A4 source: 'auto' (3D picture when given, else drawn), 'drawn' or '3d'. */
  axon?: 'auto' | 'drawn' | '3d';
  /** Cut-away height for the drawn axonometric, metres. */
  cut?: number;
  /** Id prefix for patterns (several sets on one page). */
  uid?: string;
}

export const SHEET_TITLES: Record<SheetId, string> = {
  A1: 'Floor plans',
  A2: 'Exterior elevations',
  A3: 'Building sections',
  A4: 'Axonometric',
  A5: 'Schedules',
};

const SIDE_TITLE: Record<ExteriorSide, string> = { front: 'Front elevation', back: 'Back elevation', left: 'Left elevation', right: 'Right elevation' };
const safe = <T,>(f: () => T, fb: T): T => {
  try {
    return f();
  } catch {
    return fb;
  }
};
const usd = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
const usdK = (n: number) => (Math.abs(n) >= 10000 ? `$${Math.round(n / 1000).toLocaleString('en-US')}k` : usd(n));

/** Everything the sheets share, worked out once. */
export function sheetData(doc: DesignDoc) {
  const nameOf = (t: string) => itemName(t);
  const sched = openingSchedule(doc, nameOf);
  const roof = roofModel(doc);
  const spec = exteriorSpec(doc);
  const elevs = SIDES.map((s) => elevationOf(doc, s, roof, spec));
  const roomName = (p: Vec2, lv: number) => safe(() => G.roomAt(doc, p, lv)?.name ?? null, null);
  const la = longAxis(doc);
  const secA = sectionOf(doc, la, undefined, roof, roomName);
  const secB = sectionOf(doc, la === 'x' ? 'y' : 'x', undefined, roof, roomName);
  const areaOf = (r: Room) => safe(() => {
    const a = G.roomArea(doc, r);
    return a > 0 ? a : null;
  }, null);
  const rooms = roomSchedule(doc, areaOf);
  const netOf = (lv: number) => rooms.filter((r) => r.level === lv).reduce((s, r) => s + (r.areaM2 ?? 0), 0);
  const areas = areaSummary(doc, netOf, roof.top);
  const checks: Check[] = safe(() => runChecks(doc, catalogItem), []);
  const cost: DesignCost | null = safe(() => estimate(doc, catalogItem, undefined, { place: doc.meta.place ?? null }), null);
  const finishes = finishSchedule(doc);
  return { sched, roof, spec, elevs, secA, secB, rooms, areas, checks, cost, finishes, nameOf };
}
export type SheetData = ReturnType<typeof sheetData>;

function titleInfo(doc: DesignDoc, data: SheetData, id: SheetId, scale: string, date: Date): TitleInfo {
  const fp = doc.footprint;
  const m = doc.meta;
  const address: string[] = [];
  if (m.lotId) address.push(`Lot ${m.lotId}`);
  if (m.place) address.push(m.place.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()));
  if (m.tract) address.push(`Census tract ${m.tract}`);
  if (!address.length) address.push(m.source === 'lot' ? 'From a lot' : 'Standalone design (no lot)');
  const r = fp.roof;
  const pitch = r.form === 'flat' ? 'flat' : `${r.form} ${Math.round(Math.tan((r.pitchDeg * Math.PI) / 180) * 12)}:12`;
  const facts: [string, string][] = [
    ['Footprint', `${ftIn(fp.w)} × ${ftIn(fp.d)}`],
    ['Floor area', `${sqft(data.areas.grossM2).toLocaleString('en-US')} sq ft`],
    ['Stories', fp.stories === 1.5 ? '1½ (loft)' : String(fp.stories)],
    ['Roof', pitch],
    ['Ridge height', ftIn(data.roof.top)],
  ];
  if (data.cost) facts.push(['Est. cost', `${usdK(data.cost.low)}–${usdK(data.cost.high)}`]);
  return {
    project: doc.name || 'Cottage',
    address,
    date: date.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }),
    sheet: id,
    title: SHEET_TITLES[id],
    scale,
    index: Number(id.slice(1)),
    total: 5,
    facts,
    sheets: (Object.keys(SHEET_TITLES) as SheetId[]).map((s) => ({ sheet: s, title: SHEET_TITLES[s] })),
  };
}

// ------------------------------------------------------------------ A1 plans
function sheetA1(doc: DesignDoc, data: SheetData, uid: string, date: Date): SheetDef {
  const fp = doc.footprint;
  const levels = fp.stories === 1 ? [0] : [0, 1];
  // One level: plan left, schedules in a column on the right. Two levels: plans side by side across the sheet,
  // schedules in a band along the bottom.
  const two = levels.length > 1;
  const schedW = 214;
  const band = two ? 176 : 0;
  const regionW = two ? AREA.w : AREA.w - schedW - 18;
  const regionH = AREA.h - 70 - band;
  const slotW = regionW / levels.length;
  const pad = 78; // dimension strings + section bubbles, each side
  const s: Scale = fitScale(fp.w, fp.d, slotW - 2 * pad, regionH - 2 * pad);
  const S = s.ptPerM;
  const secs: SectionMark[] = [
    { label: 'A', sheet: 'A3', axis: data.secA.axis, at: data.secA.at },
    { label: 'B', sheet: 'A3', axis: data.secB.axis, at: data.secB.at },
  ];
  const plans = levels.map((lv, i) => {
    const cx = AREA.x + slotW * (i + 0.5);
    const cy = AREA.y + regionH / 2 + 6;
    const ox = cx - (fp.w * S) / 2, oy = cy - (fp.d * S) / 2;
    const title = lv === 0 ? (fp.stories === 1 ? 'Floor plan' : 'First floor plan') : fp.stories === 2 ? 'Second floor plan' : 'Loft plan';
    return (
      <g key={lv}>
        <PlanDrawing doc={doc} level={lv} ox={ox} oy={oy} S={S} uid={`${uid}p${lv}`} markOf={data.sched.markOf} sections={secs} />
        <DrawingTitle x={AREA.x + slotW * i + 10} y={AREA.y + regionH + 26} n={i + 1} sheet="A1" title={title} scale={s.label} width={Math.min(230, slotW - 60)} />
      </g>
    );
  });
  const cols: Col[] = [
    { key: 'name', label: 'Room', w: 82 },
    { key: 'area', label: 'Area', w: 50, align: 'end' },
    { key: 'floor', label: 'Floor', w: 82 },
  ];
  const rows = data.rooms.map((r) => [
    `${two ? `${r.level + 1}·` : ''}${r.name}`,
    r.areaM2 != null ? `${sqft(r.areaM2)} sf` : '—',
    clip(r.floor, 18),
  ]);
  const foot = ['Total net', `${sqft(data.areas.netM2)} sf`, `gross ${sqft(data.areas.grossM2)} sf`];
  const th = tableHeight(rows.length, true, 11, true);
  const notes = [
    'Dimensions are to the outside face of framing / sheathing; interior partitions to centre line.',
    'Room areas are net (inside the walls). Gross area is the outer footprint × stories.',
    'Door (circle) and window (hexagon) tags refer to the schedules on sheet A5.',
    'Section cuts A and B are drawn on sheet A3.',
  ];
  const by = AREA.y + AREA.h - band + 4;
  const side = two ? (
    <g>
      <line x1={AREA.x + 6} x2={AREA.x + AREA.w - 6} y1={by - 12} y2={by - 12} stroke={INK} strokeWidth={LW.hair} strokeOpacity={0.35} />
      <Table x={AREA.x} y={by} title="Room schedule" cols={cols} rows={rows} foot={foot} />
      <NoteBox x={AREA.x + schedW + 26} y={by} w={250} title="Plan notes" lines={notes} size={5.8} />
      <Legend x={AREA.x + schedW + 300} y={by} />
      <NorthArrow x={AREA.x + AREA.w - 22} y={by + 40} />
      <Txt x={AREA.x + schedW + 300} y={by + 84} size={5.4} weight={700} track={0.2} fill={SOFT}>GRAPHIC SCALE</Txt>
      <ScaleBar x={AREA.x + schedW + 300} y={by + 100} s={s} feet={s.inPerFt >= 0.25 ? 8 : 16} />
    </g>
  ) : (
    <g>
      <Table x={AREA.x + AREA.w - schedW} y={AREA.y} title="Room schedule" cols={cols} rows={rows} foot={foot} />
      <NoteBox x={AREA.x + AREA.w - schedW} y={AREA.y + th + 18} w={schedW} title="Plan notes" lines={notes} size={5.8} />
      <Legend x={AREA.x + AREA.w - schedW} y={AREA.y + th + 30 + noteHeight(schedW, notes, 5.8)} />
      <NorthArrow x={AREA.x + AREA.w - 22} y={AREA.y + AREA.h - 40} />
      <Txt x={AREA.x + AREA.w - schedW} y={AREA.y + AREA.h - 42} size={5.4} weight={700} track={0.2} fill={SOFT}>GRAPHIC SCALE</Txt>
      <ScaleBar x={AREA.x + AREA.w - schedW} y={AREA.y + AREA.h - 26} s={s} feet={s.inPerFt >= 0.25 ? 8 : 16} />
    </g>
  );
  return {
    id: 'A1',
    title: SHEET_TITLES.A1,
    scale: s.label,
    node: (
      <Frame uid={uid} info={titleInfo(doc, data, 'A1', s.label, date)}>
        {plans}
        {side}
      </Frame>
    ),
  };
}

function Legend({ x, y }: { x: number; y: number }) {
  const r = 5;
  const hex = (cx: number, cy: number) =>
    `M${Array.from({ length: 6 }, (_, i) => `${cx + r * 1.1 * Math.cos((Math.PI / 3) * i)} ${cy + r * 1.1 * Math.sin((Math.PI / 3) * i)}`).join('L')}Z`;
  return (
    <g>
      <Txt x={x} y={y + 9} size={7.2} weight={700} track={0.16}>LEGEND</Txt>
      <rect x={x} y={y + 16} width={18} height={6} fill={INK} />
      <Txt x={x + 26} y={y + 21.5} size={5.8}>Exterior wall</Txt>
      <rect x={x + 100} y={y + 16} width={18} height={6} fill={`url(#legend-hatch)`} stroke={INK} strokeWidth={LW.thin} />
      <defs>
        <pattern id="legend-hatch" patternUnits="userSpaceOnUse" width={2.6} height={2.6} patternTransform="rotate(45)">
          <rect width={2.6} height={2.6} fill={PAPER} />
          <line x1={0} y1={0} x2={0} y2={2.6} stroke={INK} strokeWidth={0.4} />
        </pattern>
      </defs>
      <Txt x={x + 126} y={y + 21.5} size={5.8}>Interior partition</Txt>
      <circle cx={x + 9} cy={y + 34} r={r} fill={PAPER} stroke={INK} strokeWidth={LW.thin} />
      <Txt x={x + 9} y={y + 35.9} size={4.9} weight={700} anchor="middle">D1</Txt>
      <Txt x={x + 26} y={y + 36} size={5.8}>Door mark</Txt>
      <path d={hex(x + 109, y + 34)} fill={PAPER} stroke={INK} strokeWidth={LW.thin} />
      <Txt x={x + 109} y={y + 35.9} size={4.9} weight={700} anchor="middle">W1</Txt>
      <Txt x={x + 126} y={y + 36} size={5.8}>Window mark</Txt>
      <line x1={x} x2={x + 18} y1={y + 48} y2={y + 48} stroke={INK} strokeWidth={LW.thin} strokeDasharray="3 2" />
      <Txt x={x + 26} y={y + 50} size={5.8}>Overhead (wall cabinets, lights)</Txt>
    </g>
  );
}
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

// ------------------------------------------------------------------ A2 elevations
function sheetA2(doc: DesignDoc, data: SheetData, uid: string, date: Date): SheetDef {
  const order: ExteriorSide[] = ['front', 'back', 'left', 'right'];
  const cellW = AREA.w / 2, cellH = AREA.h / 2;
  const padL = 60, padR = 50, padTop = 18, padBot = 46;
  const hiOf = (e: Elevation) => Math.max(e.top, e.limit?.maxM ?? 0) + 0.25;
  const wM = Math.max(...data.elevs.map((e) => e.t1 - e.t0));
  const hM = Math.max(...data.elevs.map((e) => hiOf(e) + GRADE));
  const s = fitScale(wM, hM, cellW - padL - padR, cellH - padTop - padBot);
  const S = s.ptPerM;
  const siding = exteriorOf(doc), roofing = roofOf(doc);
  const cells = order.map((side, i) => {
    const e = data.elevs.find((x) => x.side === side)!;
    const cx = AREA.x + (i % 2) * cellW, cy = AREA.y + Math.floor(i / 2) * cellH;
    const drawW = (e.t1 - e.t0) * S;
    const ox = cx + padL + (cellW - padL - padR - drawW) / 2 - e.t0 * S;
    const oy = cy + padTop + hiOf(e) * S + Math.max(0, (cellH - padTop - padBot - (hM) * S) / 2);
    return (
      <g key={side}>
        <ElevationDrawing e={e} ox={ox} oy={oy} S={S} uid={`${uid}e${i}`} siding={siding} roofing={roofing} pitchDeg={doc.footprint.roof.pitchDeg} />
        <DrawingTitle x={cx + 12} y={cy + cellH - 14} n={i + 1} sheet="A2" title={SIDE_TITLE[side]} scale={s.label} width={Math.min(220, cellW - 70)} />
      </g>
    );
  });
  return {
    id: 'A2',
    title: SHEET_TITLES.A2,
    scale: s.label,
    node: (
      <Frame uid={uid} info={titleInfo(doc, data, 'A2', s.label, date)}>
        <line x1={AREA.x + cellW} x2={AREA.x + cellW} y1={AREA.y + 6} y2={AREA.y + AREA.h - 6} stroke={INK} strokeWidth={LW.hair} strokeOpacity={0.35} />
        <line x1={AREA.x + 6} x2={AREA.x + AREA.w - 6} y1={AREA.y + cellH} y2={AREA.y + cellH} stroke={INK} strokeWidth={LW.hair} strokeOpacity={0.35} />
        {cells}
        <Txt x={AREA.x + AREA.w - 4} y={AREA.y + AREA.h - 4} size={5.4} anchor="end" fill={SOFT}>
          {`Siding: ${siding.name} · Roofing: ${roofing.name} · Heights above finished floor; grade shown ${ftIn(GRADE)} below.`}
        </Txt>
      </Frame>
    ),
  };
}

// ------------------------------------------------------------------ A3 sections
function sheetA3(doc: DesignDoc, data: SheetData, uid: string, date: Date): SheetDef {
  const { secA, secB } = data;
  const padL = 70, padR = 100, padTop = 22, padBot = 64;
  const hM = Math.max(secA.z1, secB.z1) - secA.z0 + 0.3;
  const halfH = AREA.h / 2;
  // A along the long side gets the full width; B shares the lower half with the notes.
  const notesW = 250;
  const sA = fitScale(secA.t1 - secA.t0 + 1.8, hM, AREA.w - padL - padR, halfH - padTop - padBot);
  const sB = fitScale(secB.t1 - secB.t0 + 1.8, hM, AREA.w - notesW - padL - padR - 20, halfH - padTop - padBot);
  const s = sA.ptPerM <= sB.ptPerM ? sA : sB;
  const S = s.ptPerM;
  const place = (sec: typeof secA, x: number, w: number, y: number) => {
    const drawW = (sec.t1 - sec.t0) * S;
    const ox = x + padL + (w - padL - padR - drawW) / 2 - sec.t0 * S;
    const oy = y + padTop + (sec.z1 + 0.2) * S + Math.max(0, (halfH - padTop - padBot - hM * S) / 2);
    return { ox, oy };
  };
  const a = place(secA, AREA.x, AREA.w, AREA.y);
  const b = place(secB, AREA.x, AREA.w - notesW - 20, AREA.y + halfH);
  const fp = doc.footprint;
  const notes = [
    `Wall heights: ${ftIn(fp.ceiling)} floor to ceiling${fp.stories === 2 ? ` on each level, ${ftIn(fp.floorDepth)} floor structure between` : ''}.`,
    `Roof: ${fp.roof.form}${fp.roof.form === 'flat' ? '' : `, ${Math.round(fp.roof.pitchDeg)}° (${Math.round(Math.tan((fp.roof.pitchDeg * Math.PI) / 180) * 12)}:12)`}, ${ftIn(fp.roof.overhang)} overhang, structure shown ${ftIn(0.18)} deep.`,
    `Exterior walls ${ftIn(0.15)}, interior partitions ${ftIn(0.1)} (as drawn on the plans).`,
    `Slab on grade with perimeter footings to ${ftIn(FOOTING - GRADE)} below grade (frost depth to be confirmed).`,
    'Insulation, sheathing, flashing and finishes are not drawn at this scale.',
  ];
  return {
    id: 'A3',
    title: SHEET_TITLES.A3,
    scale: s.label,
    node: (
      <Frame uid={uid} info={titleInfo(doc, data, 'A3', s.label, date)}>
        <SectionDrawing s={secA} ox={a.ox} oy={a.oy} S={S} uid={uid} />
        <DrawingTitle x={AREA.x + 12} y={AREA.y + halfH - 22} n="A" sheet="A3" title="Section A — long section" scale={s.label} width={260} />
        <line x1={AREA.x + 6} x2={AREA.x + AREA.w - 6} y1={AREA.y + halfH} y2={AREA.y + halfH} stroke={INK} strokeWidth={LW.hair} strokeOpacity={0.35} />
        <SectionDrawing s={secB} ox={b.ox} oy={b.oy} S={S} uid={uid} />
        <DrawingTitle x={AREA.x + 12} y={AREA.y + AREA.h - 22} n="B" sheet="A3" title="Section B — cross section" scale={s.label} width={260} />
        <NoteBox x={AREA.x + AREA.w - notesW} y={AREA.y + halfH + 18} w={notesW} title="Section notes" lines={notes} size={5.9} />
      </Frame>
    ),
  };
}

// ------------------------------------------------------------------ A4 axonometric
function sheetA4(doc: DesignDoc, data: SheetData, uid: string, date: Date, opts: SheetOpts): SheetDef {
  const use3d = opts.axon === '3d' || (opts.axon !== 'drawn' && !!opts.snapshot);
  const x = AREA.x + 10, y = AREA.y + 10, w = AREA.w - 20, h = AREA.h - 70;
  let body: ReactElement;
  if (use3d && opts.snapshot) {
    body = (
      <g>
        <image href={opts.snapshot} x={x} y={y} width={w} height={h} preserveAspectRatio="xMidYMid meet" />
      </g>
    );
  } else if (use3d) {
    body = <Placeholder x={x} y={y} w={w} h={h} title="3D view" lines={['Open the 3D view in the studio to place its picture here,', 'or switch A4 to the drawn axonometric.']} />;
  } else {
    const scene = axonScene(doc, { cut: opts.cut ?? 1.2, mountOf: (t) => catalogItem(t)?.mount, nameOf: data.nameOf });
    const b = scene.bounds;
    const k = Math.min(w / Math.max(0.1, b.x1 - b.x0), (h - 20) / Math.max(0.1, b.y1 - b.y0));
    const dx = x + (w - (b.x1 - b.x0) * k) / 2, dy = y + 20 + (h - 20 - (b.y1 - b.y0) * k) / 2;
    body = doc.walls.length ? <AxonDrawing scene={scene} x={dx} y={dy} k={k} /> : <Placeholder x={x} y={y} w={w} h={h} title="Nothing to draw yet" lines={['Add walls to the design.']} />;
  }
  return {
    id: 'A4',
    title: SHEET_TITLES.A4,
    scale: 'NTS',
    node: (
      <Frame uid={uid} info={titleInfo(doc, data, 'A4', 'Not to scale', date)}>
        {body}
        <DrawingTitle x={AREA.x + 12} y={AREA.y + AREA.h - 26} n={1} sheet="A4" title={use3d ? 'Axonometric — 3D view' : `Axonometric cut-away at ${ftIn(opts.cut ?? 1.2)}`} scale="Not to scale" width={300} />
        <Txt x={AREA.x + AREA.w - 4} y={AREA.y + AREA.h - 10} size={5.6} anchor="end" fill={SOFT}>
          Lifted pieces float above where they sit; dashed lines drop to their place on the floor.
        </Txt>
      </Frame>
    ),
  };
}

// ------------------------------------------------------------------ A5 schedules
function sheetA5(doc: DesignDoc, data: SheetData, uid: string, date: Date): SheetDef {
  const colW = (AREA.w - 2 * 22) / 3;
  const x1 = AREA.x, x2 = AREA.x + colW + 22, x3 = AREA.x + 2 * (colW + 22);
  const doors = data.sched.rows.filter((r) => r.kind !== 'window');
  const wins = data.sched.rows.filter((r) => r.kind === 'window');
  const dCols: Col[] = [
    { key: 'm', label: 'Mark', w: 30 }, { key: 't', label: 'Type', w: colW - 30 - 70 - 26 - 0 - 52 }, { key: 's', label: 'W × H', w: 70 },
    { key: 'q', label: 'Qty', w: 26, align: 'end' }, { key: 'l', label: 'Where', w: 52 },
  ];
  const wCols: Col[] = [
    { key: 'm', label: 'Mark', w: 30 }, { key: 't', label: 'Type', w: colW - 30 - 70 - 36 - 26 - 52 }, { key: 's', label: 'W × H', w: 70 },
    { key: 'sl', label: 'Sill', w: 36, align: 'end' }, { key: 'q', label: 'Qty', w: 26, align: 'end' }, { key: 'l', label: 'Where', w: 52 },
  ];
  const where = (s: string) => clip(s.replace('interior', 'int.'), 12);
  const dRows = doors.map((r) => [r.mark, clip(r.name, 20), `${sizeText(r.width)} × ${sizeText(r.height)}`, r.count, where(r.where)]);
  const wRows = wins.map((r) => [r.mark, clip(r.name, 18), `${sizeText(r.width)} × ${sizeText(r.height)}`, sizeText(r.sill), r.count, where(r.where)]);
  let y1 = AREA.y;
  const doorT = (
    <Table x={x1} y={y1} title="Door schedule" cols={dCols} rows={dRows.length ? dRows : [['—', 'No doors yet', '', '', '']]} foot={['', 'Total', '', doors.reduce((s, r) => s + r.count, 0), '']} />
  );
  y1 += tableHeight(Math.max(1, dRows.length), true, 11, true) + 16;
  const winT = (
    <Table x={x1} y={y1} title="Window schedule" cols={wCols} rows={wRows.length ? wRows : [['—', 'No windows yet', '', '', '', '']]} foot={['', 'Total', '', '', wins.reduce((s, r) => s + r.count, 0), '']} />
  );
  y1 += tableHeight(Math.max(1, wRows.length), true, 11, true) + 16;
  const fCols: Col[] = [{ key: 'g', label: 'Area', w: 62 }, { key: 'w', label: 'Where', w: colW - 62 - 120 }, { key: 'f', label: 'Finish', w: 120 }];
  const fRows = data.finishes.map((f) => [f.group, clip(f.where, 26), clip(f.name, 26)]);
  const finT = <Table x={x1} y={y1} title="Finish schedule" cols={fCols} rows={fRows} />;

  // Column 2: areas + cost.
  let y2 = AREA.y;
  const aCols: Col[] = [{ key: 'l', label: 'Level', w: colW - 140 }, { key: 'g', label: 'Gross', w: 70, align: 'end' }, { key: 'n', label: 'Net', w: 70, align: 'end' }];
  const aRows = data.areas.levels.map((l) => [l.label, `${sqft(l.grossM2)} sf`, `${sqft(l.netM2)} sf`]);
  const areaT = <Table x={x2} y={y2} title="Area summary" cols={aCols} rows={aRows} foot={['Total', `${sqft(data.areas.grossM2)} sf`, `${sqft(data.areas.netM2)} sf`]} />;
  y2 += tableHeight(aRows.length, true, 11, true) + 6;
  const limRows = data.areas.limits.map((l) => [l.ok === false ? '✕' : '✓', l.label, l.value]);
  const limT = limRows.length ? (
    <Table x={x2} y={y2 + 4} cols={[{ key: 'o', label: '', w: 16, align: 'middle' }, { key: 'l', label: 'Lot rule', w: 70 }, { key: 'v', label: 'This design', w: colW - 86 }]} rows={limRows} />
  ) : (
    <Txt x={x2} y={y2 + 12} size={5.8} fill={SOFT}>No lot limits: a standalone design is not checked against a lot.</Txt>
  );
  y2 += (limRows.length ? tableHeight(limRows.length, false) + 4 : 16) + 16;
  const cost = data.cost;
  const cCols: Col[] = [{ key: 'g', label: 'Group', w: colW - 150 }, { key: 'l', label: 'Low', w: 50, align: 'end' }, { key: 'm', label: 'Estimate', w: 50, align: 'end' }, { key: 'h', label: 'High', w: 50, align: 'end' }];
  const cRows = cost ? cost.groups.map((g) => [g.group, usdK(g.low), usdK(g.usd), usdK(g.high)]) : [['Cost model unavailable', '', '', '']];
  const costT = (
    <Table x={x2} y={y2} title="Cost summary" cols={cCols} rows={cRows} foot={cost ? ['Total', usdK(cost.low), usdK(cost.total), usdK(cost.high)] : undefined} />
  );
  y2 += tableHeight(cRows.length, true, 11, !!cost) + 8;
  const costNotes = cost
    ? [`${usd(cost.perSqft)}/sq ft over ${cost.sqft.toLocaleString('en-US')} sq ft at the ${cost.level} level; standard finishes would be ${usdK(cost.standard)}.`, ...cost.basis.slice(0, 2)]
    : [];
  const costN = costNotes.length ? <NoteBox x={x2} y={y2} w={colW} title="Cost basis" lines={costNotes} size={5.5} /> : null;

  // Column 3: code checks.
  const checks = data.checks;
  const counts = { error: 0, warn: 0, info: 0 };
  for (const c of checks) counts[c.severity]++;
  const shown = checks.slice(0, 22);
  let y3 = AREA.y;
  const per = Math.floor((colW - 30) / 3);
  const checkEls = shown.map((c, i) => {
    const lines = wrapText(`${c.text}${c.ref ? ` (${c.ref})` : ''}`, per);
    const yy = y3;
    y3 += lines.length * 8.6 + 5;
    const mark = c.severity === 'error' ? '✕' : c.severity === 'warn' ? '!' : 'i';
    return (
      <g key={i} transform={`translate(0 ${28})`}>
        <rect x={x3} y={yy - 6.4} width={10} height={10} rx={c.severity === 'info' ? 5 : 1} fill={c.severity === 'error' ? INK : PAPER} stroke={INK} strokeWidth={LW.thin} />
        <Txt x={x3 + 5} y={yy + 1} size={6} weight={700} anchor="middle" fill={c.severity === 'error' ? PAPER : INK}>{mark}</Txt>
        {lines.map((l, j) => (
          <Txt key={j} x={x3 + 16} y={yy + 0.8 + j * 8.6} size={5.9}>{l}</Txt>
        ))}
      </g>
    );
  });
  // What the live checks cover, rule by rule, with the worst finding for each.
  const RULES: [string, string][] = [
    ['R304', 'Room sizes (70 sq ft, 7 ft)'],
    ['R305', 'Ceiling heights (7 ft)'],
    ['R303', 'Light and ventilation (glass 8%)'],
    ['R310', 'Emergency escape openings'],
    ['R311', 'Doors, halls and stairs'],
    ['R306', 'Kitchen and bath fixtures'],
    ['R307', 'Fixture clearances'],
    ['R314', 'Smoke and CO alarms'],
    ['NKBA', 'Kitchen work clearances'],
  ];
  const worst = (code: string) => {
    const hit = checks.filter((c) => c.ref?.includes(code));
    return hit.some((c) => c.severity === 'error') ? '✕' : hit.some((c) => c.severity === 'warn') ? '!' : hit.length ? 'i' : '✓';
  };
  const ruleRows = RULES.map(([code, label]) => [worst(code), code === 'NKBA' ? 'NKBA' : `IRC ${code}`, label]);
  const ruleY = Math.max(y3 + 44, AREA.y + 70);
  const ruleT = (
    <Table x={x3} y={ruleY} title="Rules checked" cols={[{ key: 's', label: '', w: 16, align: 'middle' }, { key: 'r', label: 'Code', w: 58 }, { key: 'l', label: 'What', w: colW - 74 }]} rows={ruleRows} />
  );
  const genNotes = [
    'Concept design generated from the Design Studio. Not for construction: verify all dimensions, structure, energy code and local zoning before permit drawings.',
    'Checks follow the 2021 International Residential Code as adopted in Pennsylvania (UCC); local amendments may apply.',
    'Cost is a planning range from the live estimate, not a bid.',
  ];
  const genY = ruleY + tableHeight(ruleRows.length) + 18;
  const genN = <NoteBox x={x3} y={genY} w={colW} title="General notes" lines={genNotes} size={5.7} />;
  return {
    id: 'A5',
    title: SHEET_TITLES.A5,
    scale: 'NTS',
    node: (
      <Frame uid={uid} info={titleInfo(doc, data, 'A5', 'Not to scale', date)}>
        {doorT}
        {winT}
        {finT}
        {areaT}
        {limT}
        {costT}
        {costN}
        <Txt x={x3} y={AREA.y + 9} size={7.2} weight={700} track={0.16}>CODE CHECK SUMMARY</Txt>
        <Txt x={x3} y={AREA.y + 21} size={5.9} fill={SOFT}>
          {checks.length ? `${counts.error} to fix · ${counts.warn} to review · ${counts.info} ${counts.info === 1 ? 'note' : 'notes'} — IRC 2021 residential, live from the design` : 'No issues found by the live checks.'}
        </Txt>
        {checkEls}
        {ruleT}
        {genN}
        {checks.length > shown.length && <Txt x={x3} y={y3 + 34} size={5.8} fill={SOFT}>{`…and ${checks.length - shown.length} more in the studio.`}</Txt>}
        <line x1={x2 - 11} x2={x2 - 11} y1={AREA.y} y2={AREA.y + AREA.h} stroke={INK} strokeWidth={LW.hair} strokeOpacity={0.3} />
        <line x1={x3 - 11} x2={x3 - 11} y1={AREA.y} y2={AREA.y + AREA.h} stroke={INK} strokeWidth={LW.hair} strokeOpacity={0.3} />
      </Frame>
    ),
  };
}

function wrapText(s: string, n: number): string[] {
  const out: string[] = [];
  let cur = '';
  for (const w of s.split(/\s+/)) {
    if (cur && (cur + ' ' + w).length > n) {
      out.push(cur);
      cur = w;
    } else cur = cur ? `${cur} ${w}` : w;
  }
  if (cur) out.push(cur);
  return out;
}

/** The whole set for a doc. */
export function buildSheets(doc: DesignDoc, opts: SheetOpts = {}): SheetDef[] {
  const data = sheetData(doc);
  const date = opts.date ?? new Date();
  const uid = opts.uid ?? 'sh';
  return [
    sheetA1(doc, data, `${uid}1`, date),
    sheetA2(doc, data, `${uid}2`, date),
    sheetA3(doc, data, `${uid}3`, date),
    sheetA4(doc, data, `${uid}4`, date, opts),
    sheetA5(doc, data, `${uid}5`, date),
  ];
}
