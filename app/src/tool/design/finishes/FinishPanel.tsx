// Finish picker. Two ways to use it:
// - Controlled (the inspector's slot): <FinishPanel kinds={['floor']} value={room.floor} onChange={…} label="Bedroom floor" />
// - On its own: <FinishPanel /> reads the selection from the design store and applies the pick to it: items get
//   item.finish, rooms room.floor, walls one face (or both), and with nothing selected the house-wide finishes
//   (siding, roof, trim, default floor and paint, bath tile, backsplash, cabinets, worktops). Every pick is one undo step.
import { useEffect, useMemo, useState } from 'react';
import { cx } from '../../../lib/cx';
import type { DesignDoc, FinishId, Item, Room, Wall } from '../model';
import { useDesign } from '../store';
import {
  FINISHES, KIND_LABEL, STANDARD, backsplashOf, bathTileOf, cabinetsOf, countersOf, exteriorOf, finishById, floorOf, priceText, roofOf,
  trimOf, wallFinishOf, type FinishDef, type FinishKind,
} from './finishes';
import { innerSide, itemRole, lookupCatalog, type CatalogLike } from './takeoff';
import { swatchURL } from './textures';

const INK = '#2b3a9e';

// ------------------------------------------------------------------ swatches, made a few per frame
const queue: { key: string; run: () => void }[] = [];
const waiting = new Set<string>();
let pumping = false;
const later = (f: () => void) => (typeof document !== 'undefined' && document.hidden ? setTimeout(f, 16) : requestAnimationFrame(f));
function pump() {
  if (pumping) return;
  pumping = true;
  const step = () => {
    const t0 = performance.now();
    while (queue.length && performance.now() - t0 < 12) queue.shift()!.run();
    if (queue.length) later(step);
    else pumping = false;
  };
  later(step);
}
const ready = new Map<string, string>();
function useSwatch(f: FinishDef, px: number): string | null {
  const key = `${f.id}@${px}`;
  const [url, setUrl] = useState<string | null>(() => ready.get(key) ?? null);
  useEffect(() => {
    if (ready.has(key)) { setUrl(ready.get(key)!); return; }
    let alive = true;
    const done = (u: string) => alive && setUrl(u);
    if (!waiting.has(key)) {
      waiting.add(key);
      queue.push({ key, run: () => { const u = swatchURL(f, px); ready.set(key, u); waiting.delete(key); window.dispatchEvent(new CustomEvent('d8-swatch', { detail: key })); } });
      pump();
    }
    const on = (e: Event) => { if ((e as CustomEvent).detail === key) done(ready.get(key)!); };
    window.addEventListener('d8-swatch', on);
    return () => { alive = false; window.removeEventListener('d8-swatch', on); };
  }, [key, f, px]);
  return url;
}

function Swatch({ f, on, onPick, size }: { f: FinishDef; on: boolean; onPick: () => void; size: number }) {
  const url = useSwatch(f, size * 2);
  const range = f.cost ? `$${f.cost.low}–${f.cost.high} ${f.cost.unit === 'sqft' ? 'per sq ft' : f.cost.unit === 'lf' ? 'per linear ft' : 'each'}` : '';
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      onClick={onPick}
      title={[f.name, f.note, range].filter(Boolean).join(' · ')}
      className={cx('tap group flex min-w-0 flex-col items-stretch rounded-xl p-1 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-1', on ? 'bg-[#2b3a9e]/8' : 'hover:bg-stone-100')}
      style={{ outlineColor: INK }}
    >
      <span
        className={cx('relative block aspect-square w-full overflow-hidden rounded-lg ring-1 transition-shadow', on ? 'ring-2' : 'ring-black/10 group-hover:ring-black/20')}
        style={{ background: f.color, ...(on ? { boxShadow: `0 0 0 2px ${INK}` } : {}) }}
      >
        {url && <img src={url} alt="" width={size} height={size} draggable={false} className="absolute inset-0 h-full w-full object-cover" />}
        {on && (
          <span className="absolute right-1 top-1 grid h-4 w-4 place-items-center rounded-full text-[10px] font-bold text-white" style={{ background: INK }} aria-hidden>
            ✓
          </span>
        )}
      </span>
      <span className="mt-1 line-clamp-2 text-[11px] font-semibold leading-tight text-slate-800">{f.name}</span>
      <span className="text-[10.5px] tabular-nums leading-tight text-slate-500">{priceText(f)}</span>
    </button>
  );
}

function Chips<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  if (options.length < 2) return null;
  return (
    <div role="tablist" aria-label={label} className="flex flex-wrap gap-1">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="tab"
          aria-selected={value === o.value}
          onClick={() => onChange(o.value)}
          className={cx('tap rounded-full px-2.5 py-1 text-[11.5px] font-semibold ring-1 transition-colors focus-visible:outline-2', value === o.value ? 'text-white ring-transparent' : 'bg-white text-slate-600 ring-stone-200 hover:text-slate-900')}
          style={value === o.value ? { background: INK, outlineColor: INK } : { outlineColor: INK }}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** The grid itself: finishes of `kinds`, `value` marked, `onPick` on click. */
export function FinishPicker({ kinds, value, onChange, label, size = 58, className }: { kinds: string[]; value?: FinishId; onChange: (id: FinishId | undefined) => void; label?: string; size?: number; className?: string }) {
  const valid = kinds.filter((k) => FINISHES.some((f) => f.kind === k));
  const list = valid.length ? valid : ['floor'];
  const current = finishById(value);
  const [kind, setKind] = useState<string>(current && list.includes(current.kind) ? current.kind : list[0]);
  useEffect(() => {
    if (!list.includes(kind)) setKind(list[0]);
  }, [list.join(','), kind]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = FINISHES.filter((f) => f.kind === kind);
  return (
    <div className={cx('flex flex-col gap-2', className)} data-finish-picker>
      <Chips value={kind} options={list.map((k) => ({ value: k, label: KIND_LABEL[k as FinishKind] ?? k }))} onChange={setKind} label={`${label ?? 'Finish'} kinds`} />
      <div role="radiogroup" aria-label={label ?? 'Finish'} className="grid gap-1" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${size + 8}px, 1fr))` }}>
        {shown.map((f) => (
          <Swatch key={f.id} f={f} size={size} on={current?.id === f.id} onPick={() => onChange(f.id)} />
        ))}
      </div>
      {current && (
        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
          <span className="min-w-0 truncate">
            <span className="font-semibold text-slate-700">{current.name}</span>
            {current.note ? ` · ${current.note}` : ''}
          </span>
          <button type="button" onClick={() => onChange(undefined)} className="shrink-0 font-semibold hover:underline" style={{ color: INK }}>
            Use standard
          </button>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ what the selection is, and how to apply to it
type HouseSlot = 'exterior' | 'roof' | 'trim' | 'defaultFloor' | 'defaultWall' | 'bathTile' | 'backsplash' | 'cabinets' | 'counters';
const HOUSE: { slot: HouseSlot; label: string; kinds: FinishKind[]; get: (d: DesignDoc) => FinishDef }[] = [
  { slot: 'exterior', label: 'Siding', kinds: ['exterior'], get: exteriorOf },
  { slot: 'roof', label: 'Roof', kinds: ['roof'], get: roofOf },
  { slot: 'trim', label: 'Trim', kinds: ['trim'], get: trimOf },
  { slot: 'defaultFloor', label: 'Floors', kinds: ['floor'], get: (d) => floorOf(d, null) },
  { slot: 'defaultWall', label: 'Paint', kinds: ['wall'], get: (d) => wallFinishOf(d, {}, 'left') },
  { slot: 'cabinets', label: 'Cabinets', kinds: ['cabinet'], get: cabinetsOf },
  { slot: 'counters', label: 'Worktops', kinds: ['counter'], get: countersOf },
  { slot: 'backsplash', label: 'Backsplash', kinds: ['tile'], get: backsplashOf },
  { slot: 'bathTile', label: 'Bath tile', kinds: ['tile'], get: bathTileOf },
];

type Target =
  | { t: 'house' }
  | { t: 'items'; items: Item[]; kinds: FinishKind[]; name: string }
  | { t: 'room'; room: Room }
  | { t: 'wall'; wall: Wall };

function itemKinds(item: Item, catalog?: CatalogLike | null): { kinds: FinishKind[]; name: string } {
  const cat = lookupCatalog(catalog, item.type);
  const fromCat = (cat?.finishKinds ?? []).filter((k): k is FinishKind => (KIND_LABEL as Record<string, string>)[k] !== undefined);
  const name = cat?.name ?? item.type.split('.').slice(-1)[0].replace(/[_-]/g, ' ');
  if (fromCat.length) return { kinds: fromCat, name };
  const role = itemRole(item, cat);
  if (role === 'base' || role === 'upper' || role === 'tall' || role === 'island' || role === 'vanity' || role === 'sinkbase') return { kinds: ['cabinet', 'counter'], name };
  if (role === 'shower' || role === 'tub') return { kinds: ['tile'], name };
  if (/sofa|sectional|chair|armchair|bed|bench|stool|ottoman|pouf|cushion|headboard/.test(item.type)) return { kinds: ['fabric', 'wood', 'metal'], name };
  return { kinds: ['wood', 'metal', 'fabric'], name };
}

export interface FinishPanelProps {
  /** Controlled mode (the inspector): which kinds to offer, the current id, and what to do with a pick. */
  kinds?: string[];
  kind?: string;
  value?: FinishId;
  onChange?: (id: FinishId | undefined) => void;
  label?: string;
  /** D5 catalog (optional): item names and their finishKinds. */
  catalog?: CatalogLike | null;
  className?: string;
  /** Swatch size in px (default 58). */
  size?: number;
}

export function FinishPanel(props: FinishPanelProps) {
  if (props.onChange) {
    const kinds = props.kinds?.length ? props.kinds : props.kind ? [props.kind] : ['floor'];
    return <FinishPicker kinds={kinds} value={props.value} onChange={props.onChange} label={props.label} size={props.size} className={props.className} />;
  }
  return <SelectionFinishes {...props} />;
}
export default FinishPanel;

function SelectionFinishes({ catalog, className, size }: FinishPanelProps) {
  const doc = useDesign((s) => s.doc);
  const selection = useDesign((s) => s.selection);
  const edit = useDesign((s) => s.edit);
  const target: Target = useMemo(() => {
    const items = doc.items.filter((i) => selection.includes(i.id));
    if (items.length) {
      const k = itemKinds(items[0], catalog);
      return { t: 'items', items, kinds: k.kinds, name: items.length > 1 ? `${items.length} pieces` : k.name };
    }
    const room = doc.rooms.find((r) => selection.includes(r.id));
    if (room) return { t: 'room', room };
    const wall = doc.walls.find((w) => selection.includes(w.id));
    if (wall) return { t: 'wall', wall };
    return { t: 'house' };
  }, [doc, selection, catalog]);

  const [slot, setSlot] = useState<HouseSlot>('exterior');
  const [face, setFace] = useState<'in' | 'out' | 'left' | 'right' | 'both'>('in');

  let title: string, kinds: string[], value: FinishId | undefined, apply: (id: FinishId | undefined) => void;
  if (target.t === 'items') {
    title = `${target.name}`;
    kinds = target.kinds;
    value = target.items[0].finish;
    const ids = new Set(target.items.map((i) => i.id));
    apply = (id) => edit((d) => ({ ...d, items: d.items.map((i) => (ids.has(i.id) ? { ...i, finish: id } : i)) }));
  } else if (target.t === 'room') {
    title = `${target.room.name || 'Room'} floor`;
    kinds = ['floor'];
    value = floorOf(doc, target.room).id;
    const rid = target.room.id;
    apply = (id) => edit((d) => ({ ...d, rooms: d.rooms.map((r) => (r.id === rid ? { ...r, floor: id } : r)) }));
  } else if (target.t === 'wall') {
    const w = target.wall;
    const ext = w.kind === 'exterior';
    const inside = ext ? innerSide(doc, w) : 'left';
    const outside = inside === 'left' ? 'right' : 'left';
    const f = ext ? (face === 'out' ? 'out' : 'in') : face === 'right' ? 'right' : face === 'both' ? 'both' : 'left';
    const sides: ('left' | 'right')[] = f === 'in' ? [inside] : f === 'out' ? [outside] : f === 'both' ? ['left', 'right'] : [f];
    title = ext ? (f === 'out' ? 'Wall, outside face' : 'Wall, inside face') : f === 'both' ? 'Wall, both faces' : `Wall, ${f} face`;
    kinds = f === 'out' ? ['exterior'] : ['wall', 'tile'];
    value = f === 'out' ? (w.finish?.[outside] ?? exteriorOf(doc).id) : wallFinishOf(doc, w, sides[0]).id;
    apply = (id) =>
      edit((d) => ({
        ...d,
        walls: d.walls.map((x) => (x.id === w.id ? { ...x, finish: { ...x.finish, ...Object.fromEntries(sides.map((s) => [s, id])) } } : x)),
      }));
  } else {
    const h = HOUSE.find((x) => x.slot === slot)!;
    title = 'House finishes';
    kinds = h.kinds;
    value = doc.finishes[slot] ?? h.get(doc).id;
    apply = (id) => edit((d) => ({ ...d, finishes: { ...d.finishes, [slot]: id } }));
  }

  return (
    <div className={cx('flex flex-col gap-2.5', className)} data-finish-panel={target.t}>
      <div className="flex items-baseline justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[10.5px] font-semibold uppercase tracking-[0.14em]" style={{ color: INK }}>
            Finish
          </div>
          <div className="truncate text-small font-semibold text-slate-900">{title.charAt(0).toUpperCase() + title.slice(1)}</div>
        </div>
      </div>
      {target.t === 'house' && (
        <Chips value={slot} options={HOUSE.map((x) => ({ value: x.slot, label: x.label }))} onChange={setSlot} label="House finish" />
      )}
      {target.t === 'wall' && (
        <Chips
          value={target.wall.kind === 'exterior' ? (face === 'out' ? 'out' : 'in') : face === 'in' || face === 'out' ? 'left' : face}
          options={target.wall.kind === 'exterior' ? [{ value: 'in', label: 'Inside' }, { value: 'out', label: 'Outside' }] : [{ value: 'left', label: 'Left face' }, { value: 'right', label: 'Right face' }, { value: 'both', label: 'Both' }]}
          onChange={(v) => setFace(v)}
          label="Wall face"
        />
      )}
      <FinishPicker key={`${target.t}-${target.t === 'house' ? slot : ''}`} kinds={kinds} value={value} onChange={apply} label={title} size={size} />
      {target.t === 'house' && slot === 'defaultFloor' && doc.rooms.some((r) => r.floor) && (
        <button
          type="button"
          onClick={() => edit((d) => ({ ...d, rooms: d.rooms.map((r) => (r.kind === 'bath' || r.kind === 'laundry' ? r : { ...r, floor: undefined })) }))}
          className="self-start text-[11px] font-semibold hover:underline"
          style={{ color: INK }}
        >
          Use it in every dry room
        </button>
      )}
      {target.t === 'house' && <p className="text-[11px] leading-snug text-slate-500">Standard spec: {[STANDARD.exterior, STANDARD.roof, STANDARD.floor, STANDARD.cabinets, STANDARD.counters].map((id) => finishById(id)!.name.toLowerCase()).join(', ')}. Select a room, wall or piece to finish just that.</p>}
    </div>
  );
}
