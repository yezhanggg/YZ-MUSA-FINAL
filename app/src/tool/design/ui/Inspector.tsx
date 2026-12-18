// The inspector on the right: whatever is selected (a piece, a wall, a door or window, a room), or with nothing
// selected the cottage itself: size, stories, roof, the lot's limits and the live checks. Every change is one undo
// step. The finish picker and the cost panel come from the finishes lane (D8) and show "coming soon" until then.
import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Check as CheckIcon, CircleAlert, Copy, Info, Lock, LockOpen, RotateCcw, RotateCw, Trash2 } from 'lucide-react';
import { cx } from '../../../lib/cx';
import type { Check } from '../contracts';
import { ftOf, M_PER_FT, type DesignDoc, type Footprint, type Id, type Item, type Opening, type RoofForm, type Room, type RoomKind, type Wall } from '../model';
import { useDesign } from '../store';
import { deleteSelection, duplicateSelection, resize, rotateSelection, setStories } from './actions';
import { useChecks, useRoomAreas } from './derived';
import { Choice, DegField, LenField, Row, Section, Select, Switch, TextField } from './Fields';
import { kindOf, patchItem, patchOpening, patchRoom, patchWall } from './localOps';
import { LaneSlot } from './Slot';
import { present } from './lanes';
import { useCatalog } from './useCatalog';
import { useStudio } from './shell';
import { useTool } from '../../store';
import { fmtFtIn, fmtSqft } from './units';
import { CATEGORY_LABEL } from './catalog';

const edit = (fn: (d: DesignDoc) => DesignDoc) => useDesign.getState().edit(fn);
const ACT = 'tap inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg text-caption font-semibold ring-1 transition-colors focus-visible:outline-2 focus-visible:outline-[#2b3a9e]';

export function Inspector({ className }: { className?: string }) {
  const sel = useDesign((s) => s.selection);
  const doc = useDesign((s) => s.doc);
  const live = sel.filter((id) => kindOf(doc, id));
  const kind = live.length === 1 ? kindOf(doc, live[0]) : null;
  const fromLot = useStudio((s) => !!s.lot);
  const yard = useStudio((s) => s.yard && !!s.lot);
  return (
    <aside aria-label="Inspector" className={cx('flex min-h-0 flex-col bg-white', className)} data-design-inspector>
      {fromLot && (
        <div className="flex shrink-0 gap-0.5 border-b border-stone-200/70 p-1.5" role="tablist" aria-label="Inspect">
          {([false, true] as const).map((v) => (
            <button key={String(v)} type="button" role="tab" aria-selected={yard === v} onClick={() => useStudio.getState().set({ yard: v })} className={cx('tap h-7 flex-1 rounded-lg text-caption font-semibold', yard === v ? 'bg-[#2b3a9e]/[0.08] text-[#2b3a9e]' : 'text-slate-500 hover:text-slate-900')} data-inspector-tab={v ? 'yard' : 'cottage'}>
              {v ? 'Yard' : 'Cottage'}
            </button>
          ))}
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {yard ? (
          <div className="px-3 py-2.5" data-inspector-yard>
            <LaneSlot lane="site" names={['SitePanel']} title="Yard" note="Decks, patios, paths, fences and plants on the lot." />
          </div>
        ) : live.length > 1 ? (
          <Many ids={live} />
        ) : kind === 'item' ? (
          <ItemPanel item={doc.items.find((i) => i.id === live[0])!} />
        ) : kind === 'wall' ? (
          <WallPanel wall={doc.walls.find((w) => w.id === live[0])!} doc={doc} />
        ) : kind === 'opening' ? (
          <OpeningPanel o={doc.openings.find((o) => o.id === live[0])!} doc={doc} />
        ) : kind === 'room' ? (
          <RoomPanel room={doc.rooms.find((r) => r.id === live[0])!} />
        ) : (
          <DocPanel doc={doc} />
        )}
      </div>
    </aside>
  );
}

function Head({ kicker, title, sub }: { kicker: string; title: string; sub?: string }) {
  return (
    <div className="border-b border-stone-200/70 px-3.5 pb-3 pt-3.5">
      <div className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[#2b3a9e]">{kicker}</div>
      <div className="mt-0.5 truncate text-[15px] font-semibold text-slate-900">{title}</div>
      {sub && <div className="mt-0.5 text-caption tabular-nums text-slate-500">{sub}</div>}
    </div>
  );
}

function Actions({ locked, onLock }: { locked?: boolean; onLock?: () => void }) {
  return (
    <div className="flex gap-1.5 px-3.5 py-3">
      <button type="button" onClick={duplicateSelection} className={cx(ACT, 'text-slate-700 ring-stone-200 hover:bg-stone-50')} title="Duplicate (⌘D)">
        <Copy className="h-3.5 w-3.5" aria-hidden /> Duplicate
      </button>
      {onLock && (
        <button type="button" onClick={onLock} aria-pressed={!!locked} aria-label={locked ? 'Unlock' : 'Lock'} title={locked ? 'Unlock: it can be moved and deleted again' : 'Lock it in place'} className={cx(ACT, 'max-w-10 text-slate-700 ring-stone-200 hover:bg-stone-50', locked && 'bg-stone-100')}>
          {locked ? <Lock className="h-3.5 w-3.5" aria-hidden /> : <LockOpen className="h-3.5 w-3.5" aria-hidden />}
        </button>
      )}
      <button type="button" onClick={deleteSelection} className={cx(ACT, 'text-rose-700 ring-rose-200 hover:bg-rose-50')} title="Delete (Del)">
        <Trash2 className="h-3.5 w-3.5" aria-hidden /> Delete
      </button>
    </div>
  );
}

/** The finishes lane's picker (D8). It works on the selection itself (a piece, a room's floor, a wall's faces), or
 *  with nothing selected on the house-wide finishes (siding, roof, trim, floors, paint, tile, cabinets, worktops). */
function FinishSlot() {
  const cat = useCatalog();
  const lookup = useMemo(() => (cat.fromLane ? (id: string) => cat.byId.get(id) : null), [cat]);
  // The swatches are painted on the fly (costly): a new selection shows in the inspector at once, the picker
  // follows in the next idle moment.
  const sel = useDesign((s) => s.selection.join(','));
  return (
    <WhenIdle key={sel} minHeight={120}>
      <LaneSlot lane="finishPanel" names={['FinishPanel']} title="Finishes" note="Pick floors, paint, tile, siding and more." compact props={{ catalog: lookup, size: 50 }} />
    </WhenIdle>
  );
}

/** Mount the children in the next idle moment (at most ~250 ms later), keeping the space they will take. */
function WhenIdle({ children, minHeight }: { children: React.ReactNode; minHeight: number }) {
  const [go, setGo] = useState(false);
  useEffect(() => {
    const w = window as Window & { requestIdleCallback?: (f: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (n: number) => void };
    let n = 0;
    const t = setTimeout(() => {
      if (w.requestIdleCallback) n = w.requestIdleCallback(() => setGo(true), { timeout: 250 });
      else setGo(true);
    }, 30);
    return () => {
      clearTimeout(t);
      if (n) w.cancelIdleCallback?.(n);
    };
  }, []);
  return go ? <>{children}</> : <div style={{ minHeight }} aria-hidden />;
}

// ------------------------------------------------------------------------------------------------ a piece
/** The finish picker brings its own heading once its lane is there. */
const useFinishLane = () => present('finishPanel');

function ItemPanel({ item }: { item: Item }) {
  const { byId } = useCatalog();
  const finishLane = useFinishLane();
  const c = byId.get(item.type);
  const p = (patch: Partial<Item>) => edit((d) => patchItem(d, item.id, patch));
  const sz = (k: 'w' | 'd' | 'h', v: number) => p({ size: { ...item.size, [k]: v } });
  const lim = (k: 'w' | 'd' | 'h') => ({ min: c?.min?.[k] ?? 0.05, max: c?.max?.[k] ?? 12 });
  return (
    <>
      <Head kicker={c ? CATEGORY_LABEL[c.category] ?? 'Piece' : 'Piece'} title={c?.name ?? item.type} sub={`${fmtFtIn(item.size.w)} × ${fmtFtIn(item.size.d)} × ${fmtFtIn(item.size.h)} high`} />
      <Section title="Size">
        <LenField label="Width" value={item.size.w} onCommit={(v) => sz('w', v)} {...lim('w')} />
        <LenField label="Depth" value={item.size.d} onCommit={(v) => sz('d', v)} {...lim('d')} />
        <LenField label="Height" value={item.size.h} onCommit={(v) => sz('h', v)} {...lim('h')} />
        {c && (
          <button type="button" onClick={() => p({ size: { ...c.size } })} className="mt-1 text-[11px] font-semibold text-[#2b3a9e] hover:underline">
            Back to the standard size
          </button>
        )}
      </Section>
      <Section title="Place">
        <Row label="Turn">
          <div className="flex gap-1">
            <DegField label="Rotation in degrees" value={item.rot} onCommit={(r) => p({ rot: ((r % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI) })} />
            <button type="button" onClick={() => rotateSelection(-Math.PI / 2)} aria-label="Turn left 90 degrees" title="Turn left 90° (⇧[)" className="tap grid h-8 w-8 shrink-0 place-items-center rounded-lg text-slate-600 ring-1 ring-stone-200 hover:bg-stone-50">
              <RotateCcw className="h-3.5 w-3.5" aria-hidden />
            </button>
            <button type="button" onClick={() => rotateSelection(Math.PI / 2)} aria-label="Turn right 90 degrees" title="Turn right 90° (⇧])" className="tap grid h-8 w-8 shrink-0 place-items-center rounded-lg text-slate-600 ring-1 ring-stone-200 hover:bg-stone-50">
              <RotateCw className="h-3.5 w-3.5" aria-hidden />
            </button>
          </div>
        </Row>
        <LenField label="Off the floor" value={item.elev} onCommit={(v) => p({ elev: v })} max={6} hint="Bottom of the piece above the floor (wall cabinets, shelves, art)" />
        <LenField label="Across" value={item.pos.x} onCommit={(v) => p({ pos: { ...item.pos, x: v } })} min={-5} max={60} hint="Centre, from the left outside face" />
        <LenField label="Down" value={item.pos.y} onCommit={(v) => p({ pos: { ...item.pos, y: v } })} min={-5} max={60} hint="Centre, from the back outside face" />
      </Section>
      <Section title="Finish" bare={finishLane}>
        <FinishSlot />
      </Section>
      <Section title="Drawing">
        <TextField label="Label" value={item.label ?? ''} onCommit={(s) => p({ label: s || undefined })} placeholder="e.g. Key visual artwork" upper />
        <div className="mt-1.5 space-y-0.5">
          <Switch label="Lift above the drawing" hint="Blueprint: raise it with a dashed leader line and its label" on={!!item.lift} onChange={(v) => p({ lift: v })} />
          <Switch label="Solid blue" hint="Blueprint: draw it filled in ink" on={!!item.accent} onChange={(v) => p({ accent: v })} />
        </div>
      </Section>
      <Actions locked={item.locked} onLock={() => p({ locked: !item.locked })} />
    </>
  );
}

// ------------------------------------------------------------------------------------------------ a wall
const wallLen = (w: Wall) => Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);

function WallPanel({ wall, doc }: { wall: Wall; doc: DesignDoc }) {
  const finishLane = useFinishLane();
  const p = (patch: Partial<Wall>) => edit((d) => patchWall(d, wall.id, patch));
  const n = doc.openings.filter((o) => o.wallId === wall.id).length;
  return (
    <>
      <Head kicker={wall.kind === 'exterior' ? 'Outside wall' : 'Inside wall'} title={`${fmtFtIn(wallLen(wall))} long`} sub={n ? `${n} opening${n === 1 ? '' : 's'}` : undefined} />
      <Section title="Wall">
        <Row label="Kind">
          <Choice label="Wall kind" value={wall.kind} onChange={(k) => p({ kind: k })} options={[{ value: 'exterior', label: 'Outside' }, { value: 'interior', label: 'Inside' }]} />
        </Row>
        <LenField label="Thickness" inches value={wall.thickness} onCommit={(v) => p({ thickness: v })} min={0.05} max={0.6} hint="Typical: 6 in outside, 4 in inside" />
        <LenField label="Height" value={wall.height ?? doc.footprint.ceiling} onCommit={(v) => p({ height: Math.abs(v - doc.footprint.ceiling) < 0.005 ? undefined : v })} min={0.3} max={6} hint="Default: the ceiling height" />
      </Section>
      <Section title="Finish" bare={finishLane}>
        <FinishSlot />
      </Section>
      <Actions />
    </>
  );
}

// ------------------------------------------------------------------------------------------------ a door or window
function OpeningPanel({ o, doc }: { o: Opening; doc: DesignDoc }) {
  const { items } = useCatalog();
  const wall = doc.walls.find((w) => w.id === o.wallId);
  const L = wall ? wallLen(wall) : 10;
  const p = (patch: Partial<Opening>) => edit((d) => patchOpening(d, o.id, patch));
  const kinds = items.filter((c) => (c.opening?.kind ?? (c.category === 'door' ? 'door' : c.category === 'window' ? 'window' : null)) === o.kind);
  const types = kinds.some((c) => c.id === o.type) ? kinds : [...kinds, { id: o.type, name: o.type } as (typeof kinds)[number]];
  const word = o.kind === 'door' ? 'Door' : o.kind === 'window' ? 'Window' : 'Opening';
  return (
    <>
      <Head kicker={word} title={items.find((c) => c.id === o.type)?.name ?? o.type} sub={`${fmtFtIn(o.width)} wide × ${fmtFtIn(o.height)} high`} />
      <Section title={word}>
        {types.length > 1 && (
          <Row label="Type">
            <Select label={`${word} type`} value={o.type} onChange={(t) => p({ type: t })} options={types.map((c) => ({ value: c.id, label: c.name }))} />
          </Row>
        )}
        <LenField label="Width" value={o.width} onCommit={(v) => p({ width: v, t: Math.min(Math.max(o.t, v / 2), L - v / 2) })} min={0.3} max={Math.max(0.3, L)} />
        <LenField label="Height" value={o.height} onCommit={(v) => p({ height: v })} min={0.3} max={(wall?.height ?? doc.footprint.ceiling) - o.sill} />
        {o.kind !== 'door' && <LenField label="Sill" value={o.sill} onCommit={(v) => p({ sill: v })} max={(wall?.height ?? doc.footprint.ceiling) - o.height} hint="Bottom of the opening above the floor" />}
        <LenField label="From wall end" value={o.t - o.width / 2} onCommit={(v) => p({ t: Math.min(L - o.width / 2, v + o.width / 2) })} max={Math.max(0, L - o.width)} hint="Distance from the wall's start to the near edge" />
      </Section>
      {o.kind === 'door' && (
        <Section title="Swing">
          <Row label="Opens to">
            <Choice label="Door opens to" value={o.swingLeft ? 'l' : 'r'} onChange={(v) => p({ swingLeft: v === 'l' })} options={[{ value: 'l', label: 'One side' }, { value: 'r', label: 'Other side' }]} />
          </Row>
          <Row label="Hinge">
            <Choice label="Hinge end" value={o.hinge ?? 'a'} onChange={(v) => p({ hinge: v })} options={[{ value: 'a', label: 'Start' }, { value: 'b', label: 'End' }]} />
          </Row>
        </Section>
      )}
      <Actions />
    </>
  );
}

// ------------------------------------------------------------------------------------------------ a room
const ROOM_KINDS: { value: RoomKind; label: string }[] = [
  { value: 'living', label: 'Living' },
  { value: 'kitchen', label: 'Kitchen' },
  { value: 'dining', label: 'Dining' },
  { value: 'bedroom', label: 'Bedroom' },
  { value: 'bath', label: 'Bath' },
  { value: 'laundry', label: 'Laundry' },
  { value: 'closet', label: 'Closet' },
  { value: 'hall', label: 'Hall' },
  { value: 'office', label: 'Office' },
  { value: 'studio', label: 'Studio' },
  { value: 'other', label: 'Other' },
];

function RoomPanel({ room }: { room: Room }) {
  const finishLane = useFinishLane();
  const areas = useRoomAreas();
  const a = areas?.get(room.id);
  const p = (patch: Partial<Room>) => edit((d) => patchRoom(d, room.id, patch));
  return (
    <>
      <Head kicker="Room" title={room.name} sub={a !== undefined ? fmtSqft(a) : undefined} />
      <Section title="Room">
        <TextField label="Name" value={room.name} onCommit={(s) => s && p({ name: s })} />
        <Row label="Kind">
          <Select label="Room kind" value={room.kind} onChange={(k) => p({ kind: k })} options={ROOM_KINDS} />
        </Row>
      </Section>
      <Section title="Floor" bare={finishLane}>
        <FinishSlot />
      </Section>
      <Actions />
    </>
  );
}

// ------------------------------------------------------------------------------------------------ several
function Many({ ids }: { ids: Id[] }) {
  return (
    <>
      <Head kicker="Selection" title={`${ids.length} things`} sub="Arrows nudge them together; [ and ] turn the pieces." />
      <Actions />
    </>
  );
}

// ------------------------------------------------------------------------------------------------ the cottage
const ROOFS: { value: RoofForm; label: string }[] = [
  { value: 'gable', label: 'Gable' },
  { value: 'hip', label: 'Hip' },
  { value: 'shed', label: 'Shed' },
  { value: 'flat', label: 'Flat' },
];

function DocPanel({ doc }: { doc: DesignDoc }) {
  const finishLane = useFinishLane();
  const fp = doc.footprint;
  const pf = (patch: Partial<Footprint>) => edit((d) => ({ ...d, footprint: { ...d.footprint, ...patch } }));
  const lim = fp.limits;
  const area = fp.w * fp.d;
  return (
    <>
      <Head kicker="Cottage" title={doc.name} sub={`${fmtFtIn(fp.w)} × ${fmtFtIn(fp.d)} · ${fmtSqft(area * (fp.stories === 2 ? 2 : fp.stories === 1.5 ? 1.5 : 1))}`} />
      <Section title="Footprint">
        <LenField label="Width" value={fp.w} onCommit={(v) => resize({ w: v })} min={2.4} max={lim?.maxW ?? 30} hint={lim?.maxW ? `The lot allows up to ${fmtFtIn(lim.maxW)}` : 'Outside to outside'} />
        <LenField label="Depth" value={fp.d} onCommit={(v) => resize({ d: v })} min={2.4} max={lim?.maxD ?? 30} hint={lim?.maxD ? `The lot allows up to ${fmtFtIn(lim.maxD)}` : 'Outside to outside'} />
        <Row label="Stories">
          <Choice label="Stories" value={fp.stories} onChange={(v) => setStories(v)} options={[{ value: 1, label: '1' }, { value: 1.5, label: '1½', hint: 'A loft under the roof' }, { value: 2, label: '2' }]} />
        </Row>
        <LenField label="Ceiling" value={fp.ceiling} onCommit={(v) => pf({ ceiling: v })} min={2.13} max={4.5} hint="Floor to ceiling, each level (7 ft is the code minimum for rooms)" />
      </Section>
      <Section title="Roof">
        <Choice label="Roof form" value={fp.roof.form} onChange={(v) => pf({ roof: { ...fp.roof, form: v } })} options={ROOFS} />
        {fp.roof.form !== 'flat' && (
          <div className="mt-1.5">
            <Row label="Pitch">
              <div className="flex items-center gap-2">
                <input
                  type="range"
                  min={10}
                  max={50}
                  step={1}
                  value={fp.roof.pitchDeg}
                  aria-label="Roof pitch in degrees"
                  aria-valuetext={`${fp.roof.pitchDeg} degrees, about ${Math.round(Math.tan((fp.roof.pitchDeg * Math.PI) / 180) * 12)} in 12`}
                  onChange={(e) => useDesign.getState().edit((d) => ({ ...d, footprint: { ...d.footprint, roof: { ...d.footprint.roof, pitchDeg: Number(e.target.value) } } }), { transient: true })}
                  onPointerUp={() => useDesign.getState().commit()}
                  onKeyUp={() => useDesign.getState().commit()}
                  onBlur={() => useDesign.getState().commit()}
                  className="min-w-0 flex-1 accent-[#2b3a9e]"
                />
                <span className="w-14 shrink-0 text-right text-caption tabular-nums text-slate-600">{Math.round(Math.tan((fp.roof.pitchDeg * Math.PI) / 180) * 12)} in 12</span>
              </div>
            </Row>
            {fp.roof.form !== 'shed' && (
              <Row label="Ridge">
                <Choice label="Ridge runs" value={fp.roof.ridgeAxis} onChange={(v) => pf({ roof: { ...fp.roof, ridgeAxis: v } })} options={[{ value: 'x', label: 'Across' }, { value: 'y', label: 'Front to back' }]} />
              </Row>
            )}
          </div>
        )}
      </Section>
      {lim && <LimitsSection fp={fp} />}
      <ChecksSection />
      <Section title="Finishes" bare={finishLane}>
        <FinishSlot />
      </Section>
      <CostSection />
    </>
  );
}

function LimitsSection({ fp }: { fp: Footprint }) {
  const l = fp.limits!;
  const sqft = (m2: number) => Math.round(m2 / (M_PER_FT * M_PER_FT));
  const floor = fp.w * fp.d * (fp.stories === 2 ? 2 : fp.stories === 1.5 ? 1.5 : 1);
  const rows: { label: string; have: string; max: string; ok: boolean }[] = [];
  if (l.maxW) rows.push({ label: 'Width', have: fmtFtIn(fp.w), max: fmtFtIn(l.maxW), ok: fp.w <= l.maxW + 0.005 });
  if (l.maxD) rows.push({ label: 'Depth', have: fmtFtIn(fp.d), max: fmtFtIn(l.maxD), ok: fp.d <= l.maxD + 0.005 });
  if (l.maxAreaM2) rows.push({ label: 'Floor area', have: `${sqft(floor)}`, max: `${sqft(l.maxAreaM2)} sq ft`, ok: floor <= l.maxAreaM2 + 0.05 });
  if (l.minAreaM2) rows.push({ label: 'Smallest', have: `${sqft(floor)}`, max: `${sqft(l.minAreaM2)} sq ft min`, ok: floor >= l.minAreaM2 - 0.05 });
  if (l.maxHeightM) rows.push({ label: 'Height', have: '', max: `${Math.round(ftOf(l.maxHeightM))} ft max`, ok: true });
  const fits = rows.every((r) => r.ok);
  return (
    <Section title="Lot limits" right={<span className={cx('rounded-full px-1.5 py-0.5 text-[10.5px] font-semibold', fits ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700')}>{fits ? 'Fits' : 'Too big'}</span>}>
      <dl className="grid grid-cols-[1fr_auto_auto] items-center gap-x-2 gap-y-1 text-caption tabular-nums" data-lot-limits>
        {rows.map((r) => (
          <div key={r.label} className="contents">
            <dt className="text-slate-600">{r.label}</dt>
            <dd className="text-right text-slate-500">
              {r.have && <span className={cx('font-semibold', r.ok ? 'text-slate-800' : 'text-rose-700')}>{r.have}</span>}
              {r.have && ' / '}
              {r.max}
            </dd>
            <dd>{r.ok ? <CheckIcon className="h-3.5 w-3.5 text-emerald-600" aria-label="within" /> : <CircleAlert className="h-3.5 w-3.5 text-rose-600" aria-label="over" />}</dd>
          </div>
        ))}
      </dl>
    </Section>
  );
}

const SEV = {
  error: { icon: CircleAlert, cls: 'text-rose-600', word: 'Problem' },
  warn: { icon: AlertTriangle, cls: 'text-amber-600', word: 'Check' },
  info: { icon: Info, cls: 'text-sky-600', word: 'Note' },
} as const;

export function ChecksSection() {
  const checks = useChecks();
  const accessible = useStudio((s) => s.accessible);
  const sorted = useMemo(() => (checks ? [...checks].sort((a, b) => order(a) - order(b)) : null), [checks]);
  return (
    <Section title="Checks" right={sorted && <span className="text-[11px] tabular-nums text-slate-500">{sorted.length ? `${sorted.length}` : 'All clear'}</span>}>
      {sorted && (
        <div className="-mx-1 mb-1.5">
          <Switch label="Accessible-unit rules too" hint="Wider doors, turning circles, a roll-in shower" on={accessible} onChange={(v) => useStudio.getState().set({ accessible: v })} />
        </div>
      )}
      {sorted === null ? (
        <p className="text-caption leading-snug text-slate-500">
          <span className="font-semibold text-[#2b3a9e]">Coming soon.</span> Live code checks (room sizes, egress windows, door widths, clearances) as you draw.
        </p>
      ) : sorted.length === 0 ? (
        <p className="inline-flex items-center gap-1.5 text-caption text-emerald-700">
          <CheckIcon className="h-3.5 w-3.5" aria-hidden /> Nothing to fix.
        </p>
      ) : (
        <ul className="-mx-1 space-y-0.5" data-checks>
          {sorted.map((c) => (
            <CheckRow key={c.id + (c.ids?.join() ?? '')} c={c} />
          ))}
        </ul>
      )}
    </Section>
  );
}

const order = (c: Check) => (c.severity === 'error' ? 0 : c.severity === 'warn' ? 1 : 2);

function CheckRow({ c }: { c: Check }) {
  const S = SEV[c.severity] ?? SEV.info;
  const go = () => {
    if (!c.ids?.length) return;
    const s = useDesign.getState();
    s.select(c.ids);
    const pk = s.pickers.plan ?? s.pickers['3d'];
    pk?.frame?.(c.ids);
  };
  return (
    <li>
      <button type="button" onClick={go} disabled={!c.ids?.length} className="tap flex w-full items-start gap-2 rounded-lg px-1.5 py-1 text-left text-caption leading-snug text-slate-700 hover:bg-stone-50 focus-visible:outline-2 focus-visible:outline-[#2b3a9e] disabled:cursor-default disabled:hover:bg-transparent">
        <S.icon className={cx('mt-[1px] h-3.5 w-3.5 shrink-0', S.cls)} aria-label={S.word} />
        <span className="min-w-0">
          {c.text}
          {c.ref && <span className="ml-1 whitespace-nowrap text-[10.5px] text-slate-400">{c.ref}</span>}
        </span>
      </button>
    </li>
  );
}

/** The finishes lane's cost panel: from a lot, its place and the tool's cost level. */
function CostSection() {
  const cat = useCatalog();
  const lot = useStudio((s) => s.lot);
  const level = useTool((s) => s.costLevel);
  const place = useDesign((s) => s.doc.meta.place);
  const lookup = useMemo(() => (cat.fromLane ? (id: string) => cat.byId.get(id) : null), [cat]);
  return (
    <Section title="Cost">
      <LaneSlot lane="costPanel" names={['CostPanel']} title="Live cost" note="A running estimate from the size and the finishes you pick." compact props={{ compact: true, catalog: lookup, place: lot?.record.lot.place ?? place ?? null, level: lot ? level : 'mid' }} />
    </Section>
  );
}
