// Presentation board panel: a one-page sheet like an architecture portfolio board, made from the design. Pick a
// layout (hero axon; axon + plan + view; blueprint vs photo; square post; story), the pieces called out, the title
// and text, the ink and paper; export PNG (2x / 4x), PDF (print, one page) or copy to the clipboard.
//   <BoardPanel onClose={…} address={lot?.address} />   fills its parent; reads the design store (or a `doc` prop)
// The 3D pictures are drawn offscreen at fixed angles (shots.tsx), so the studio's own 3D pane is untouched.
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { DesignDoc, Item } from '../model';
import { useDesign } from '../store';
import { autoLiftPicks } from '../style/calloutLayout';
import { catalogName } from '../style/finishLink';
import { estimate } from '../finishes/cost';
import { floorAreaM2 } from '../rules/shell';
import { catalogItem as planCatalogItem } from '../plan/catalogLink';
import { Board } from './Board';
import { boardFrame, defaultCallouts, defaultSubtitle, fileBase, ftIn, grossSqft, INKS, LAYOUTS, PAPERS, pieceText, roomCounts, SHEET, type BoardLayout, type BoardOptions, type BoardPiece, type BoardStats, type ShotKind } from './data';
import { boardPng, copyBoard, downloadBlob, fitScale, printBoard } from './export';
import { renderShots, type ShotRequest } from './shots';

export interface BoardPanelProps {
  /** The design; default = the studio store's doc. */
  doc?: DesignDoc;
  onClose?: () => void;
  /** The lot's address, when the design came from a lot. */
  address?: string;
  /** Layout shown first. */
  initial?: BoardLayout;
}

const PREVIEW_SCALE = 2;
const STORE_KEY = 'design.board.v1';

// ------------------------------------------------------------------ facts

export function boardStats(doc: DesignDoc): BoardStats {
  let area: number | undefined;
  try {
    area = floorAreaM2(doc.footprint);
  } catch {
    area = undefined;
  }
  const { beds, baths } = roomCounts(doc);
  let cost: BoardStats['cost'] = null;
  try {
    const e = estimate(doc, (id: string) => planCatalogItem(id) ?? null, undefined, { place: doc.meta.place ?? null });
    if (e.total > 0) cost = { total: e.total, low: e.low, high: e.high };
  } catch (e) {
    console.warn('[board] cost estimate failed', e);
  }
  const fp = doc.footprint;
  return { areaSqft: grossSqft(doc, area), beds, baths, footprint: `${ftIn(fp.w)} × ${ftIn(fp.d)}`, stories: String(fp.stories), cost };
}

const sizeText = (it: Item) => `${ftIn(it.size.w)} × ${ftIn(it.elev > 0.3 || it.size.d < 0.15 ? it.size.h : it.size.d)}`;

// ------------------------------------------------------------------ saved options (per design)

type Saved = Partial<Omit<BoardOptions, 'callouts'>> & { callouts?: string[] };
function loadSaved(id: string): Saved {
  try {
    return (JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}') as Record<string, Saved>)[id] ?? {};
  } catch {
    return {};
  }
}
function save(id: string, o: Saved) {
  try {
    const all = JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}') as Record<string, Saved>;
    all[id] = o;
    const keys = Object.keys(all);
    for (const k of keys.slice(0, Math.max(0, keys.length - 30))) delete all[k];
    localStorage.setItem(STORE_KEY, JSON.stringify(all));
  } catch {
    /* private mode */
  }
}

// ------------------------------------------------------------------ pictures, cached per doc

const shotCache = new WeakMap<DesignDoc, Map<string, string>>();
const reqKey = (r: ShotRequest, scale: number, texts: string) => `${r.kind}|${r.ui ?? 1}|${r.paper ?? ''}|${Math.round(r.w)}x${Math.round(r.h)}|${scale}|${(r.callouts ?? []).map((i) => i.id).join(',')}|${texts}`;

/** The photo is drawn on white and multiplied onto the sheet (Board.tsx), so the paper tint and grid show through. */
function requestsFor(layout: BoardLayout, doc: DesignDoc, ids: string[], textOf: (it: Item) => string, _paper: string): ShotRequest[] {
  const items = ids.map((id) => doc.items.find((i) => i.id === id)).filter((i): i is Item => !!i && i.level === 0);
  const ui = layout === 'square' || layout === 'story' ? 1.3 : 1;
  return boardFrame(layout).shots.map((s) => ({ kind: s.kind, ui, w: s.rect.w, h: s.rect.h, callouts: s.callouts ? items : undefined, textOf, paper: s.kind === 'photoAxon' ? '#ffffff' : undefined }));
}

let running: Promise<unknown> = Promise.resolve();
/** Pictures for the requests (cached; one batch at a time so only one offscreen renderer is alive). */
async function picturesFor(doc: DesignDoc, reqs: ShotRequest[], scale: number, texts: string, onProgress?: (n: number, of: number) => void): Promise<Partial<Record<ShotKind, string>>> {
  const cache = shotCache.get(doc) ?? new Map<string, string>();
  shotCache.set(doc, cache);
  const out: Partial<Record<ShotKind, string>> = {};
  const todo: ShotRequest[] = [];
  for (const r of reqs) {
    const hit = cache.get(reqKey(r, scale, texts));
    if (hit) out[r.kind] = hit;
    else todo.push(r);
  }
  if (!todo.length) return out;
  const job = running.then(() => renderShots(doc, todo, scale, (i) => onProgress?.(i, todo.length)));
  running = job.catch(() => null);
  const pics = await job;
  pics.forEach((c, i) => {
    if (!c) return;
    const url = c.toDataURL('image/png');
    cache.set(reqKey(todo[i], scale, texts), url);
    out[todo[i].kind] = url;
  });
  return out;
}

// ------------------------------------------------------------------ the panel

const label: CSSProperties = { font: '600 10px/1 var(--font-sans, "DM Sans", system-ui)', letterSpacing: '0.12em', textTransform: 'uppercase', color: '#64748b', margin: '0 0 8px' };
const field: CSSProperties = { width: '100%', boxSizing: 'border-box', border: '1px solid #e2e8f0', borderRadius: 8, padding: '7px 9px', font: '13px/1.35 "DM Sans", system-ui', color: '#0f172a', background: '#fff' };
const chip = (on: boolean): CSSProperties => ({
  border: `1px solid ${on ? '#0f172a' : '#e2e8f0'}`, background: on ? '#0f172a' : '#fff', color: on ? '#fff' : '#334155', borderRadius: 999,
  padding: '5px 10px', font: '500 12px "DM Sans", system-ui', cursor: 'pointer',
});
const btn = (primary = false): CSSProperties => ({
  border: `1px solid ${primary ? '#0f172a' : '#e2e8f0'}`, background: primary ? '#0f172a' : '#fff', color: primary ? '#fff' : '#0f172a', borderRadius: 8,
  padding: '7px 11px', font: '600 12px "DM Sans", system-ui', cursor: 'pointer',
});

export function BoardPanel({ doc: docProp, onClose, address, initial }: BoardPanelProps) {
  const storeDoc = useDesign((s) => s.doc);
  const doc = docProp ?? storeDoc;
  const stats = useMemo(() => boardStats(doc), [doc]);
  const saved = useMemo(() => loadSaved(doc.id), [doc.id]);

  const [layout, setLayout] = useState<BoardLayout>(saved.layout ?? initial ?? 'hero');
  const [title, setTitle] = useState(saved.title ?? doc.name ?? 'My cottage');
  const [subtitle, setSubtitle] = useState(saved.subtitle ?? defaultSubtitle(doc, stats));
  const [ink, setInk] = useState(saved.ink ?? INKS[0].ink);
  const [paper, setPaper] = useState(saved.paper ?? PAPERS[0].paper);
  const [dims, setDims] = useState(saved.dims ?? true);
  const [grid, setGrid] = useState(saved.grid ?? true);
  const [callouts, setCallouts] = useState<string[]>(() => (saved.callouts ?? defaultCallouts(doc.items, autoLiftPicks)).filter((id) => doc.items.some((i) => i.id === id)));
  useEffect(() => save(doc.id, { layout, title, subtitle, ink, paper, dims, grid, callouts }), [doc.id, layout, title, subtitle, ink, paper, dims, grid, callouts]);

  const opts: BoardOptions = { layout, title, subtitle, ink, paper, dims, grid, callouts };
  const textOf = useCallback((it: Item) => pieceText(it, catalogName(it.type)), []);
  const pieces: BoardPiece[] = useMemo(
    () => callouts.map((id) => doc.items.find((i) => i.id === id)).filter((i): i is Item => !!i).map((i) => ({ id: i.id, text: textOf(i), size: sizeText(i) })),
    [callouts, doc.items, textOf],
  );
  const texts = pieces.map((p) => p.text).join('|');

  // Pictures for the preview: drawn after edits settle.
  const [shots, setShots] = useState<Partial<Record<ShotKind, string>>>({});
  const [progress, setProgress] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    const t = setTimeout(async () => {
      const reqs = requestsFor(layout, doc, callouts, textOf, paper);
      setProgress('Drawing…');
      try {
        const pics = await picturesFor(doc, reqs, PREVIEW_SCALE, texts, (n, of) => alive && setProgress(`Drawing ${n + 1} of ${of}…`));
        if (alive) setShots(pics);
      } finally {
        if (alive) setProgress(null);
      }
    }, 350);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [layout, doc, callouts, texts, textOf, paper]);

  // Exports. 4x draws the pictures again at 4x into a hidden copy of the board.
  const svgRef = useRef<SVGSVGElement>(null);
  const hiRef = useRef<SVGSVGElement>(null);
  const [hi, setHi] = useState<Partial<Record<ShotKind, string>> | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const sheet = SHEET[layout];
  const svgAt = useCallback(
    async (scale: number): Promise<SVGSVGElement | null> => {
      const s = fitScale(sheet.w, sheet.h, scale);
      if (s <= PREVIEW_SCALE + 0.01) return svgRef.current;
      const pics = await picturesFor(doc, requestsFor(layout, doc, callouts, textOf, paper), Math.ceil(s), texts);
      setHi(pics);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      return hiRef.current;
    },
    [doc, layout, callouts, textOf, texts, paper, sheet.w, sheet.h],
  );
  const name = fileBase(title || doc.name, layout);
  const run = async (what: string, f: () => Promise<void>) => {
    setBusy(what);
    setNote(null);
    try {
      await f();
    } catch (e) {
      console.warn('[board] export failed', e);
      setNote('That did not work. Try again.');
    } finally {
      setBusy(null);
      setHi(null);
    }
  };
  const png = (scale: number) =>
    run(`PNG ${scale}×`, async () => {
      const svg = await svgAt(scale);
      if (!svg) return;
      downloadBlob(await boardPng(svg, scale), `${name}@${scale}x.png`);
      const s = fitScale(sheet.w, sheet.h, scale);
      if (s < scale - 0.01) setNote(`Saved at ${s.toFixed(1)}× (largest picture browsers draw).`);
    });
  const pdf = () =>
    run('PDF', async () => {
      const svg = await svgAt(PREVIEW_SCALE);
      if (svg) await printBoard(svg, title || doc.name);
    });
  const copy = () =>
    run('Copy', async () => {
      const svg = svgRef.current;
      if (!svg) return;
      setNote((await copyBoard(svg, 2)) ? 'Copied to the clipboard.' : 'This browser will not copy pictures; use PNG.');
    });

  const toggle = (id: string) => setCallouts((c) => (c.includes(id) ? c.filter((x) => x !== id) : c.length >= 6 ? c : [...c, id]));
  const setLabel = (id: string, text: string) =>
    useDesign.getState().edit((d) => ({ ...d, items: d.items.map((i) => (i.id === id ? { ...i, label: text || undefined } : i)) }));
  const ground = doc.items.filter((i) => i.level === 0);
  const suggested = new Set(autoLiftPicks(ground, 0, 8).map((i) => i.id));
  const sortedItems = [...ground].sort((a, b) => Number(callouts.includes(b.id)) - Number(callouts.includes(a.id)) || Number(suggested.has(b.id)) - Number(suggested.has(a.id)) || catalogName(a.type).localeCompare(catalogName(b.type)));

  return (
    <div data-board-panel style={{ display: 'flex', width: '100%', height: '100%', minHeight: 0, background: '#f4f4f2', font: '13px "DM Sans", system-ui', color: '#0f172a' }}>
      <aside style={{ width: 292, flex: 'none', overflowY: 'auto', padding: '16px 16px 24px', background: '#fff', borderRight: '1px solid #e7e5e4', display: 'flex', flexDirection: 'column', gap: 18 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ font: '600 15px "DM Sans", system-ui' }}>Presentation board</div>
          {onClose && (
            <button type="button" onClick={onClose} aria-label="Close the board" style={{ ...btn(), padding: '4px 9px' }}>
              Close
            </button>
          )}
        </div>
        <section>
          <p style={label}>Layout</p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {LAYOUTS.map((l) => (
              <button key={l.id} type="button" title={l.hint} style={chip(layout === l.id)} onClick={() => setLayout(l.id)} data-layout={l.id}>
                {l.name}
              </button>
            ))}
          </div>
        </section>
        <section>
          <p style={label}>Title</p>
          <input style={field} value={title} onChange={(e) => setTitle(e.target.value)} data-board-title />
          <p style={{ ...label, marginTop: 12 }}>Description</p>
          <textarea style={{ ...field, minHeight: 74, resize: 'vertical' }} value={subtitle} onChange={(e) => setSubtitle(e.target.value)} data-board-subtitle />
          <button type="button" style={{ ...btn(), marginTop: 6, padding: '4px 8px', fontWeight: 500 }} onClick={() => setSubtitle(defaultSubtitle(doc, stats))}>
            Write it for me
          </button>
        </section>
        <section>
          <p style={label}>Ink</p>
          <div style={{ display: 'flex', gap: 8 }}>
            {INKS.map((i) => (
              <button key={i.id} type="button" title={i.name} aria-label={`${i.name} ink`} aria-pressed={ink === i.ink} onClick={() => setInk(i.ink)} data-ink={i.id}
                style={{ width: 28, height: 28, borderRadius: 999, background: i.ink, border: 'none', cursor: 'pointer', boxShadow: ink === i.ink ? `0 0 0 2px #fff, 0 0 0 4px ${i.ink}` : 'none' }} />
            ))}
          </div>
          <p style={{ ...label, marginTop: 14 }}>Paper</p>
          <div style={{ display: 'flex', gap: 6 }}>
            {PAPERS.map((p) => (
              <button key={p.id} type="button" style={chip(paper === p.paper)} onClick={() => setPaper(p.paper)} data-paper={p.id}>
                {p.name}
              </button>
            ))}
          </div>
          <div style={{ display: 'flex', gap: 14, marginTop: 12 }}>
            <label style={{ display: 'flex', gap: 6, alignItems: 'center', cursor: 'pointer' }}>
              <input type="checkbox" checked={dims} onChange={(e) => setDims(e.target.checked)} data-board-dims /> Dimensions
            </label>
            <label style={{ display: 'flex', gap: 6, alignItems: 'center', cursor: 'pointer' }}>
              <input type="checkbox" checked={grid} onChange={(e) => setGrid(e.target.checked)} /> Grid
            </label>
          </div>
        </section>
        <section>
          <p style={label}>Called-out pieces ({callouts.length}/6)</p>
          {!ground.length && <p style={{ color: '#64748b', margin: 0 }}>Add furniture to call pieces out.</p>}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {sortedItems.slice(0, 40).map((it) => {
              const on = callouts.includes(it.id);
              return (
                <div key={it.id} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <input type="checkbox" checked={on} onChange={() => toggle(it.id)} aria-label={`Call out ${catalogName(it.type)}`} data-callout={it.id} />
                  {on ? (
                    <input style={{ ...field, padding: '4px 7px', fontSize: 12, textTransform: 'uppercase', letterSpacing: '0.06em' }} defaultValue={it.label ?? ''} placeholder={catalogName(it.type)}
                      onBlur={(e) => e.target.value !== (it.label ?? '') && setLabel(it.id, e.target.value.trim())} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} aria-label="Callout label" />
                  ) : (
                    <span style={{ color: suggested.has(it.id) ? '#0f172a' : '#64748b', fontSize: 12.5 }}>{catalogName(it.type)}</span>
                  )}
                </div>
              );
            })}
          </div>
        </section>
        <section>
          <p style={label}>Export</p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            <button type="button" style={btn(true)} disabled={!!busy || !!progress} onClick={() => png(2)} data-export="png2">PNG 2×</button>
            <button type="button" style={btn()} disabled={!!busy || !!progress} onClick={() => png(4)} data-export="png4">PNG 4×</button>
            <button type="button" style={btn()} disabled={!!busy || !!progress} onClick={pdf} data-export="pdf">PDF</button>
            <button type="button" style={btn()} disabled={!!busy || !!progress} onClick={copy} data-export="copy">Copy</button>
          </div>
          <p style={{ color: '#64748b', fontSize: 12, margin: '8px 0 0', minHeight: 16 }} aria-live="polite">{busy ? `${busy}…` : note ?? `${sheet.w} × ${sheet.h}`}</p>
        </section>
      </aside>
      <main style={{ flex: 1, minWidth: 0, minHeight: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 28, position: 'relative' }}>
        <Board doc={doc} opts={opts} stats={stats} pieces={pieces} shots={shots} address={address} uid="bp"
          style={{ maxWidth: '100%', maxHeight: '100%', width: 'auto', height: 'auto', boxShadow: '0 1px 2px rgba(15,23,42,.06), 0 12px 32px rgba(15,23,42,.10)', background: paper }}
          className="design-board" />
        {/* SVG refs: the preview, and a hidden full-size copy for 4x exports */}
        <SvgRef target={svgRef} />
        {hi && (
          <div style={{ position: 'fixed', left: -100000, top: 0, width: 0, height: 0, overflow: 'hidden' }} aria-hidden>
            <Board doc={doc} opts={opts} stats={stats} pieces={pieces} shots={hi} address={address} uid="bh" className="design-board-hi" />
            <SvgRef target={hiRef} selector=".design-board-hi" />
          </div>
        )}
        {progress && (
          <div style={{ position: 'absolute', top: 14, right: 18, font: '500 12px "DM Sans", system-ui', color: '#475569', background: '#fff', borderRadius: 999, padding: '5px 11px', boxShadow: '0 1px 3px rgba(0,0,0,.08)' }} data-board-progress>
            {progress}
          </div>
        )}
      </main>
    </div>
  );
}

/** Points a ref at the board SVG next to it (the Board is memoised and takes no ref). */
function SvgRef({ target, selector = '.design-board' }: { target: React.MutableRefObject<SVGSVGElement | null>; selector?: string }) {
  const here = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = here.current?.parentElement?.querySelector<SVGSVGElement>(selector) ?? null;
    target.current = el;
  });
  return <span ref={here} hidden />;
}

export default BoardPanel;
