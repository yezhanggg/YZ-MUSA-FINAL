// The studio's top bar: close and the design's name on the left; drawing tools and undo in the middle; Plan / 3D /
// Split and the menus (templates, AI furnish, import, export) on the right.
import { useEffect, useMemo, useState, type ComponentType, type ReactNode } from 'react';
import {
  AppWindow, BrickWall, Check, XCircle, Box, Columns2, DoorOpen, Download, ImageUp, Keyboard, LayoutTemplate, MapPin, Minimize2, MousePointer2, PanelLeft, PanelRight, Redo2, Ruler, Sparkles, SquareDashed, Undo2, X, Grid2x2,
} from 'lucide-react';
import { cx } from '../../../lib/cx';
import { useDesign, type DesignView, type Tool } from '../store';
import { useStudio, type Panel } from './shell';
import { useShellMode } from './mode';
import { TextField } from './Fields';
import { pick } from './lanes';
import { Tip } from './Tip';
import { useLane } from './useLane';

type Icon = ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;

const TOOLS: { id: Tool; label: string; key: string; icon: Icon }[] = [
  { id: 'select', label: 'Select', key: 'V', icon: MousePointer2 },
  { id: 'wall', label: 'Draw walls', key: 'W', icon: BrickWall },
  { id: 'door', label: 'Doors', key: 'D', icon: DoorOpen },
  { id: 'window', label: 'Windows', key: 'N', icon: AppWindow },
  { id: 'measure', label: 'Measure', key: 'M', icon: Ruler },
  { id: 'room', label: 'Rooms', key: 'R', icon: SquareDashed },
];

const VIEWS: { id: DesignView; label: string; icon: Icon; key: string }[] = [
  { id: 'plan', label: 'Plan', icon: Grid2x2, key: '1' },
  { id: '3d', label: '3D', icon: Box, key: '2' },
  { id: 'split', label: 'Split', icon: Columns2, key: '3' },
];

export const BAR_BTN = 'tap inline-flex h-8 items-center justify-center gap-1.5 rounded-lg px-2 text-caption font-semibold text-slate-700 transition-colors hover:bg-stone-100 hover:text-slate-950 focus-visible:outline-2 focus-visible:outline-[#2b3a9e] disabled:opacity-35 disabled:hover:bg-transparent';
const ON = 'bg-[#2b3a9e] text-white hover:bg-[#24318a] hover:text-white';

function IconBtn({ label, tip, keys, align, on, onClick, disabled, children, className, ...rest }: { label: string; tip?: string; keys?: string; align?: 'center' | 'start' | 'end'; on?: boolean; onClick: () => void; disabled?: boolean; children: ReactNode; className?: string } & Record<`aria-${string}` | `data-${string}`, unknown>) {
  return (
    <Tip label={tip ?? label} keys={keys} align={align}>
      <button type="button" aria-label={label} onClick={onClick} disabled={disabled} className={cx(BAR_BTN, 'w-8 px-0', on && ON, className)} {...rest}>
        {children}
      </button>
    </Tip>
  );
}

const Divider = () => <span className="mx-1 h-5 w-px shrink-0 bg-stone-200" aria-hidden />;

export function TopBar({ onClose, phone }: { onClose: () => void; phone: boolean }) {
  const tool = useDesign((s) => s.tool);
  const setTool = useDesign((s) => s.setTool);
  const view = useDesign((s) => s.view);
  const setView = useDesign((s) => s.setView);
  const canUndo = useDesign((s) => s.past.length > 0 || !!s.pending);
  const canRedo = useDesign((s) => s.future.length > 0);
  const name = useDesign((s) => s.doc.name);
  const panel = useStudio((s) => s.panel);
  const set = useStudio((s) => s.set);
  const lot = useStudio((s) => s.lot);
  const catalogOpen = useStudio((s) => s.catalogOpen);
  const inspectorOpen = useStudio((s) => s.inspectorOpen);
  const toggle = (p: Exclude<Panel, null>) => set({ panel: panel === p ? null : p });
  const rename = (n: string) => n && useDesign.getState().edit((d) => ({ ...d, name: n }));

  return (
    <header className={cx('relative z-30 grid h-[52px] shrink-0 items-center gap-2 border-b border-stone-200/80 bg-white/95 px-2 backdrop-blur', phone ? 'grid-cols-[minmax(0,1fr)_auto]' : 'grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]')} data-design-topbar>
      {/* Left: close, name, where it came from. */}
      <div className="flex min-w-0 items-center gap-1.5">
        <IconBtn label="Close the design studio" tip="Close" keys="Esc" align="start" onClick={onClose} data-autofocus>
          <X className="h-[18px] w-[18px]" aria-hidden />
        </IconBtn>
        <div className="hidden select-none flex-col leading-none xl:flex">
          <span className="text-[9.5px] font-semibold uppercase tracking-[0.16em] text-[#2b3a9e]">Design studio</span>
        </div>
        <div className="min-w-0 max-w-[220px] flex-1">
          <TextField bare label="Design name" value={name} onCommit={rename} className="h-8 bg-transparent font-semibold ring-transparent hover:ring-stone-200" />
        </div>
        {lot && !phone && <LotChip />}
      </div>

      {/* Middle: tools, undo. */}
      {!phone && (
        <div className="flex shrink-0 items-center" role="toolbar" aria-label="Drawing tools">
          <div className="flex items-center gap-0.5 rounded-xl bg-stone-50 p-0.5 ring-1 ring-stone-200/70" role="radiogroup" aria-label="Tool">
            {TOOLS.map((t) => (
              <Tip key={t.id} label={t.label} keys={t.key}>
                <button
                  type="button"
                  role="radio"
                  aria-checked={tool === t.id}
                  aria-label={t.label}
                  aria-keyshortcuts={t.key}
                  onClick={() => setTool(t.id)}
                  className={cx(BAR_BTN, 'w-8 px-0', tool === t.id && ON)}
                >
                  <t.icon className="h-4 w-4" aria-hidden />
                </button>
              </Tip>
            ))}
          </div>
          <Divider />
          <IconBtn label="Undo" keys="⌘ Z" onClick={() => useDesign.getState().undo()} disabled={!canUndo}>
            <Undo2 className="h-4 w-4" aria-hidden />
          </IconBtn>
          <IconBtn label="Redo" keys="⇧ ⌘ Z" onClick={() => useDesign.getState().redo()} disabled={!canRedo}>
            <Redo2 className="h-4 w-4" aria-hidden />
          </IconBtn>
        </div>
      )}

      {/* Right: views, menus. */}
      <div className="flex min-w-0 items-center justify-end gap-1">
        {phone ? (
          <>
            <IconBtn label="Undo" onClick={() => useDesign.getState().undo()} disabled={!canUndo}>
              <Undo2 className="h-4 w-4" aria-hidden />
            </IconBtn>
            <IconBtn label="Redo" onClick={() => useDesign.getState().redo()} disabled={!canRedo}>
              <Redo2 className="h-4 w-4" aria-hidden />
            </IconBtn>
          </>
        ) : (
          <>
            <div className="flex items-center gap-0.5 rounded-xl bg-stone-50 p-0.5 ring-1 ring-stone-200/70" role="radiogroup" aria-label="View">
              {VIEWS.map((v) => (
                <Tip key={v.id} label={`${v.label} view`} keys={v.key}>
                  <button type="button" role="radio" aria-checked={view === v.id} aria-label={`${v.label} view`} aria-keyshortcuts={v.key} onClick={() => setView(v.id)} className={cx(BAR_BTN, view === v.id && ON)}>
                    <v.icon className="h-3.5 w-3.5" aria-hidden />
                    <span className="hidden min-[1440px]:inline">{v.label}</span>
                  </button>
                </Tip>
              ))}
            </div>
            <Divider />
            <MenuBtn label="Templates" icon={LayoutTemplate} on={panel === 'templates'} onClick={() => toggle('templates')} hint="Start from a layout" />
            <MenuBtn label="AI furnish" icon={Sparkles} on={panel === 'ai'} onClick={() => toggle('ai')} show="lg" hint="Furnish it from a short brief" />
            <MenuBtn label="Import" icon={ImageUp} on={panel === 'import'} onClick={() => toggle('import')} hint="Import a plan image or a design file" />
            <MenuBtn label="Export" icon={Download} on={panel === 'export'} onClick={() => toggle('export')} hint="Images, the design file, a share link" align="end" />
            <Divider />
            <Tip label="Back to the simple view: fewer tools, the drawing full screen" align="end">
              <button type="button" onClick={() => (set({ panel: null }), useShellMode.getState().set('simple'))} className={cx(BAR_BTN, 'whitespace-nowrap')} data-shell-simple>
                <Minimize2 className="h-4 w-4" aria-hidden />
                <span className="hidden min-[1280px]:inline">Simple</span>
                <span className="sr-only min-[1280px]:hidden">Simple</span>
              </button>
            </Tip>
            <IconBtn label="Keyboard shortcuts" keys="?" align="end" on={panel === 'help'} onClick={() => toggle('help')} aria-expanded={panel === 'help'}>
              <Keyboard className="h-4 w-4" aria-hidden />
            </IconBtn>
            <IconBtn label={catalogOpen ? 'Hide the catalog' : 'Show the catalog'} keys="⇧ C" align="end" on={false} onClick={() => set({ catalogOpen: !catalogOpen })} aria-pressed={catalogOpen}>
              <PanelLeft className={cx('h-4 w-4', !catalogOpen && 'opacity-50')} aria-hidden />
            </IconBtn>
            <IconBtn label={inspectorOpen ? 'Hide the inspector' : 'Show the inspector'} keys="⇧ I" align="end" on={false} onClick={() => set({ inspectorOpen: !inspectorOpen })} aria-pressed={inspectorOpen}>
              <PanelRight className={cx('h-4 w-4', !inspectorOpen && 'opacity-50')} aria-hidden />
            </IconBtn>
          </>
        )}
      </div>
    </header>
  );
}

function MenuBtn({ label, icon: I, on, onClick, hint, show = 'xl', align }: { label: string; icon: Icon; on: boolean; onClick: () => void; hint?: string; show?: 'lg' | 'xl'; align?: 'center' | 'start' | 'end' }) {
  return (
    <Tip label={hint ?? label} align={align}>
      <button type="button" onClick={onClick} aria-expanded={on} aria-haspopup="dialog" className={cx(BAR_BTN, 'whitespace-nowrap', on && 'bg-stone-100 text-slate-950 ring-1 ring-stone-200')}>
        <I className={cx('h-4 w-4', show === 'lg' && 'text-[#2b3a9e]')} aria-hidden />
        <span className={show === 'lg' ? 'hidden min-[1360px]:inline' : 'hidden min-[1600px]:inline'}>{label}</span>
        <span className={show === 'lg' ? 'sr-only min-[1360px]:hidden' : 'sr-only min-[1600px]:hidden'}>{label}</span>
      </button>
    </Tip>
  );
}

/** The value, once it has held still for `ms` (the lot fit re-runs the lot engine: not on every drag frame). */
function useDebounced<T>(v: T, ms: number): T {
  const [out, setOut] = useState(v);
  useEffect(() => {
    if (Object.is(v, out)) return;
    const t = setTimeout(() => setOut(v), ms);
    return () => clearTimeout(t);
  }, [v, ms, out]);
  return out;
}

/** Whether the footprint as drawn still fits the lot the studio was opened from (the lot's own fit, re-run a moment
 *  after each change), and why not. null: no lot, or the rules lane is not there. */
export function useLotFit(): { fits: boolean; why?: string } | null {
  const lot = useStudio((s) => s.lot);
  const fp = useDebounced(useDesign((s) => s.doc.footprint), 250);
  const { mod } = useLane('lotLink');
  return useMemo(() => {
    const run = pick<(rec: unknown, unit: unknown, fp: unknown, sc?: unknown) => { fits: boolean; headline?: string; reasons?: string[] }>(mod, ['checkFootprint']);
    if (!run || !lot) return null;
    try {
      const c = run(lot.record, lot.r.input ?? lot.r.unit, fp, lot.r.scenario);
      return { fits: c.fits, why: c.fits ? undefined : c.reasons?.[0] ?? c.headline };
    } catch (e) {
      console.warn('[design] lot check failed', e);
      return null;
    }
  }, [mod, lot, fp]);
}

/** "From the lot": the address, and whether the footprint as drawn still fits the lot. */
function LotChip() {
  const lot = useStudio((s) => s.lot);
  const check = useLotFit();
  if (!lot) return null;
  const why = check?.why;
  const open = () => {
    useDesign.getState().select([]);
    useStudio.getState().set({ inspectorOpen: true });
    requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-design-inspector] section[aria-label="Lot limits"]')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
  };
  return (
    <Tip label={why ? why.slice(0, 90) + (why.length > 90 ? '…' : '') : `Opened from the lot at ${lot.address}`} align="start" className="hidden min-w-0 lg:inline-flex">
      <button type="button" onClick={open} className="tap inline-flex h-7 min-w-0 max-w-[300px] items-center gap-1.5 rounded-full bg-stone-100 pl-2 pr-1 text-caption text-slate-600 transition-colors hover:bg-stone-200/70" data-lot-chip data-fits={check ? String(check.fits) : undefined} aria-label={`From the lot at ${lot.address}${check ? (check.fits ? ': fits this lot' : ': does not fit this lot') : ''}`}>
        <MapPin className="h-3 w-3 shrink-0 text-[#2b3a9e]" aria-hidden />
        <span className="hidden shrink-0 font-semibold text-slate-500 min-[1500px]:inline">From the lot</span>
        <span className="min-w-0 truncate">{lot.address}</span>
        {check && (
          <span className={cx('inline-flex shrink-0 items-center gap-0.5 rounded-full px-1.5 py-[1px] text-[10.5px] font-semibold', check.fits ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200' : 'bg-rose-50 text-rose-700 ring-1 ring-rose-200')}>
            {check.fits ? <Check className="h-3 w-3" aria-hidden /> : <XCircle className="h-3 w-3" aria-hidden />}
            {check.fits ? 'Fits this lot' : "Doesn't fit"}
          </span>
        )}
      </button>
    </Tip>
  );
}
