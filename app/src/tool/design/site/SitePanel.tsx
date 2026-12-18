// The yard's panel: Site on/off and whole-lot framing, the yard tools, the selected piece's settings (finish, height,
// path width, fence style and height, plant size), and the numbers (impervious cover and lot coverage against the
// lot's limits, the yard's cost). Plain markup with inline styles so any shell can mount it.
import { useMemo } from 'react';
import type { Vec2 } from '../model';
import { useDesign } from '../store';
import { FONT } from '../plan/look';
import { finishesFor, SITE_FINISHES, surfaceFinish } from './finishes';
import { siteCost, siteMetrics } from './metrics';
import { FENCE_STYLES, getSite, hasLot, type FenceStyle, type SurfaceKind } from './model';
import { deckAtDoor, deleteSite, duplicateSite, patchFence, patchPlant, patchSurface } from './ops';
import { sitePieces } from './plants';
import { useSiteUi, type SiteTool } from './state';
import { starterYard } from './starter';
import { useSiteSync } from './sync';

const FT = 0.3048;
const SQFT = FT * FT;

const TOOLS: { id: SiteTool; label: string }[] = [
  { id: 'select', label: 'Select' },
  { id: 'deck', label: 'Deck' },
  { id: 'patio', label: 'Patio' },
  { id: 'path', label: 'Path' },
  { id: 'lawn', label: 'Lawn' },
  { id: 'gravel', label: 'Gravel' },
  { id: 'garden', label: 'Garden bed' },
  { id: 'fence', label: 'Fence' },
  { id: 'plant', label: 'Plant' },
];

const box: React.CSSProperties = { fontFamily: FONT, fontSize: 12.5, color: '#1f2433', display: 'flex', flexDirection: 'column', gap: 12 };
const h: React.CSSProperties = { fontSize: 10.5, letterSpacing: 1.1, textTransform: 'uppercase', color: '#5b6275', fontWeight: 700, margin: 0 };
const btn = (on = false): React.CSSProperties => ({
  font: 'inherit', fontSize: 12, padding: '5px 9px', borderRadius: 7, border: `1px solid ${on ? '#2b3a9e' : '#d6d9e3'}`,
  background: on ? '#2b3a9e' : '#fff', color: on ? '#fff' : '#1f2433', cursor: 'pointer',
});
const row: React.CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' };
const field: React.CSSProperties = { font: 'inherit', fontSize: 12, padding: '4px 6px', borderRadius: 6, border: '1px solid #d6d9e3', background: '#fff' };

const ft = (m: number) => `${(m / FT).toFixed(1)} ft`;
const sqft = (m2: number) => `${Math.round(m2 / SQFT).toLocaleString()} sq ft`;
const pct = (x: number | null) => (x === null ? '—' : `${(x * 100).toFixed(1)}%`);
const usd = (v: number) => `$${Math.round(v).toLocaleString()}`;

export function SitePanel() {
  useSiteSync();
  const doc = useDesign((s) => s.doc);
  const ui = useSiteUi();
  const site = useMemo(() => getSite(doc), [doc]);
  const m = useMemo(() => siteMetrics(doc), [doc]);
  const cost = useMemo(() => siteCost(doc), [doc]);
  const pieces = useMemo(() => sitePieces(), []);
  const edit = useDesign((s) => s.edit);
  const sel = ui.selection;
  const surface = sel ? site.surfaces.find((x) => x.id === sel) : undefined;
  const fence = sel ? site.fences.find((x) => x.id === sel) : undefined;
  const plant = sel ? site.plants.find((x) => x.id === sel) : undefined;

  const addDeck = () => {
    const out: string[] = [];
    edit((d) => deckAtDoor(d, { out }));
    if (out[0]) ui.select(out[0]);
  };

  return (
    <div style={box} data-site-panel>
      <div style={row}>
        <button style={btn(ui.show)} onClick={() => ui.set({ show: !ui.show })} aria-pressed={ui.show} title="Show the yard, the lot and the neighbours">
          Show site
        </button>
        <span style={{ color: '#5b6275', fontSize: 11.5, marginLeft: 4 }} id="site-frame-label">
          Zoom to
        </span>
        <div role="radiogroup" aria-labelledby="site-frame-label" data-site-frame style={{ display: 'inline-flex', border: '1px solid #d6d9e3', borderRadius: 8, padding: 2, background: '#f3f4f8' }}>
          {([false, true] as const).map((w) => {
            const on = ui.whole === w;
            const off = w && !hasLot(doc);
            return (
              <button
                key={String(w)}
                role="radio"
                aria-checked={on}
                disabled={off}
                onClick={() => ui.toggleWhole(w)}
                title={off ? 'Open the studio from a lot to see the lot' : w ? 'Zoom the views out to the whole lot' : 'Zoom the views in to the cottage'}
                style={{
                  font: 'inherit', fontSize: 12, padding: '4px 10px', borderRadius: 6, border: 'none', cursor: off ? 'not-allowed' : 'pointer',
                  background: on ? '#fff' : 'transparent', color: off ? '#9aa0b0' : on ? '#2b3a9e' : '#1f2433', fontWeight: on ? 600 : 400,
                  boxShadow: on ? '0 1px 2px rgba(20,24,40,.15)' : 'none',
                }}
              >
                {w ? 'Whole lot' : 'Cottage'}
              </button>
            );
          })}
        </div>
      </div>

      <section style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <p style={h}>Yard tools</p>
        <div style={row}>
          {TOOLS.map((t) => (
            <button key={t.id} style={btn(ui.tool === t.id)} onClick={() => ui.setTool(t.id)}>
              {t.label}
            </button>
          ))}
        </div>
        <div style={row}>
          <button style={btn()} onClick={addDeck}>
            + Deck with steps at the door
          </button>
          <button style={btn()} onClick={() => edit((d) => starterYard(d))} title="Deck, path, patio, bed, fence and plants, each where it fits on the lot">
            + Starter yard
          </button>
        </div>
        {ui.tool === 'plant' && (
          <select style={field} value={ui.plant} onChange={(e) => ui.set({ plant: e.target.value })} aria-label="Plant or furniture to drop">
            {pieces.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        )}
        {ui.tool === 'fence' && (
          <select style={field} value={ui.fence} onChange={(e) => ui.set({ fence: e.target.value as FenceStyle })} aria-label="Fence style">
            {FENCE_STYLES.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>
        )}
      </section>

      {(surface || fence || plant) && (
        <section style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: 10, border: '1px solid #e3e5ec', borderRadius: 10, background: '#fafbfd' }}>
          <p style={h}>Selected</p>
          {surface && (
            <>
              <div style={row}>
                <select style={field} value={surface.kind} onChange={(e) => edit((d) => patchSurface(d, surface.id, { kind: e.target.value as SurfaceKind }))} aria-label="Kind">
                  {(['deck', 'patio', 'path', 'lawn', 'gravel', 'garden'] as SurfaceKind[]).map((k) => (
                    <option key={k} value={k} disabled={k === 'path' && !surface.line}>
                      {k}
                    </option>
                  ))}
                </select>
                <select style={field} value={surfaceFinish(surface).id} onChange={(e) => edit((d) => patchSurface(d, surface.id, { finish: e.target.value }))} aria-label="Finish">
                  {finishesFor(surface.kind).map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </div>
              <div style={row}>
                <label>
                  {surface.kind === 'deck' ? 'Top below floor ' : 'Height '}
                  <input
                    style={{ ...field, width: 64 }}
                    type="number"
                    step={1}
                    value={Math.round(((surface.kind === 'deck' ? -(surface.elev ?? -0.05) : (surface.elev ?? 0)) / 0.0254) * 10) / 10}
                    onChange={(e) => {
                      const v = Number(e.target.value) * 0.0254;
                      if (Number.isFinite(v)) edit((d) => patchSurface(d, surface.id, { elev: surface.kind === 'deck' ? -v : v }));
                    }}
                  />{' '}
                  in
                </label>
                {surface.kind === 'path' && (
                  <label>
                    Width{' '}
                    <input
                      style={{ ...field, width: 56 }}
                      type="number"
                      step={0.5}
                      min={1}
                      value={Math.round(((surface.width ?? 1) / FT) * 10) / 10}
                      onChange={(e) => {
                        const v = Number(e.target.value) * FT;
                        if (v > 0.2) edit((d) => patchSurface(d, surface.id, { width: v }));
                      }}
                    />{' '}
                    ft
                  </label>
                )}
                {surface.kind === 'deck' && (
                  <button style={btn(!!surface.steps)} onClick={() => edit((d) => patchSurface(d, surface.id, { steps: surface.steps ? null : { edge: 2, t: 0.5, width: 1.2 } }))}>
                    Steps
                  </button>
                )}
                {surface.kind === 'deck' && surface.steps && (
                  <button style={btn()} onClick={() => edit((d) => patchSurface(d, surface.id, { steps: { ...surface.steps!, edge: (surface.steps!.edge + 1) % surface.ring.length } }))}>
                    Steps to next side
                  </button>
                )}
              </div>
              <div style={{ color: '#5b6275' }}>{sqft(areaOf(surface.ring))}</div>
            </>
          )}
          {fence && (
            <div style={row}>
              <select style={field} value={fence.style} onChange={(e) => edit((d) => patchFence(d, fence.id, { style: e.target.value as FenceStyle }))} aria-label="Fence style">
                {FENCE_STYLES.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
              <select style={field} value={fence.finish} onChange={(e) => edit((d) => patchFence(d, fence.id, { finish: e.target.value }))} aria-label="Fence finish">
                {SITE_FINISHES.filter((f) => f.kind === 'site.fence').map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
              <label>
                Height{' '}
                <input style={{ ...field, width: 56 }} type="number" step={0.5} value={Math.round((fence.height / FT) * 10) / 10} onChange={(e) => {
                  const v = Number(e.target.value) * FT;
                  if (v > 0.3) edit((d) => patchFence(d, fence.id, { height: v }));
                }} />{' '}
                ft
              </label>
            </div>
          )}
          {plant && (
            <div style={row}>
              <span>{pieces.find((p) => p.id === plant.type)?.name ?? plant.type}</span>
              <label>
                Spread{' '}
                <input style={{ ...field, width: 56 }} type="number" step={0.5} value={Math.round((plant.size.w / FT) * 10) / 10} onChange={(e) => {
                  const v = Number(e.target.value) * FT;
                  if (v > 0.1) edit((d) => patchPlant(d, plant.id, { size: { ...plant.size, w: v, d: v * (plant.size.d / plant.size.w) } }));
                }} />{' '}
                ft
              </label>
              <label>
                Height{' '}
                <input style={{ ...field, width: 56 }} type="number" step={0.5} value={Math.round((plant.size.h / FT) * 10) / 10} onChange={(e) => {
                  const v = Number(e.target.value) * FT;
                  if (v > 0.1) edit((d) => patchPlant(d, plant.id, { size: { ...plant.size, h: v } }));
                }} />{' '}
                ft
              </label>
              <button style={btn()} onClick={() => edit((d) => patchPlant(d, plant.id, { rot: plant.rot + Math.PI / 4 }))}>
                Turn 45°
              </button>
            </div>
          )}
          <div style={row}>
            <button style={btn()} onClick={() => {
              const out: string[] = [];
              edit((d) => duplicateSite(d, [sel!], { out }));
              if (out[0]) ui.select(out[0]);
            }}>
              Duplicate
            </button>
            <button style={btn()} onClick={() => {
              edit((d) => deleteSite(d, [sel!]));
              ui.select(null);
            }}>
              Delete
            </button>
          </div>
        </section>
      )}

      <section style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <p style={h}>Lot numbers</p>
        {m.lotM2 ? (
          <>
            <Line label="Lot" value={sqft(m.lotM2)} />
            <Line label="Buildings (cottage, house, others)" value={`${sqft(m.coverM2)} · ${pct(m.coverShare)}`} warn={m.coverOk === false} limit={m.maxCoverage !== null ? `max ${pct(m.maxCoverage)}` : null} />
            <Line label="Impervious (roofs, paving, gravel)" value={`${sqft(m.imperviousM2)} · ${pct(m.imperviousShare)}`} warn={m.imperviousOk === false} limit={m.maxImpervious !== null ? `max ${pct(m.maxImpervious)}` : 'no limit on file'} />
            {m.imperviousLeftM2 !== null && <Line label={m.imperviousLeftM2 >= 0 ? 'Room left to pave' : 'Over the limit by'} value={sqft(Math.abs(m.imperviousLeftM2))} warn={m.imperviousLeftM2 < 0} />}
          </>
        ) : (
          <div style={{ color: '#5b6275' }}>Open the studio from a lot to measure against it.</div>
        )}
        {(Object.entries(m.byKind) as [SurfaceKind, number][]).filter(([, a]) => a > 0).map(([k, a]) => (
          <Line key={k} label={k[0].toUpperCase() + k.slice(1)} value={sqft(a)} />
        ))}
        {m.fenceM > 0 && <Line label="Fence" value={ft(m.fenceM)} />}
        {m.notes.map((n) => (
          <div key={n} style={{ color: '#5b6275', fontSize: 11 }}>
            {n}
          </div>
        ))}
      </section>

      {cost.lines.length > 0 && (
        <section style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <p style={h}>Yard cost (installed, PA mid)</p>
          {cost.lines.map((l) => (
            <Line key={l.label} label={`${l.label} · ${l.qty.toLocaleString()} ${l.unit === 'each' ? '' : l.unit}`} value={usd(l.usd)} />
          ))}
          <Line label="Yard total" value={`${usd(cost.total)}  (${usd(cost.low)}–${usd(cost.high)})`} strong />
        </section>
      )}
    </div>
  );
}

function areaOf(r: Vec2[]) {
  let s = 0;
  for (let i = 0; i < r.length; i++) s += r[i].x * r[(i + 1) % r.length].y - r[(i + 1) % r.length].x * r[i].y;
  return Math.abs(s) / 2;
}

function Line({ label, value, warn, limit, strong }: { label: string; value: string; warn?: boolean; limit?: string | null; strong?: boolean }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontWeight: strong ? 700 : 400 }}>
      <span style={{ color: '#3b4152' }}>{label}</span>
      <span style={{ color: warn ? '#c92a2a' : '#1f2433', textAlign: 'right' }}>
        {value}
        {limit ? <span style={{ color: '#7a8194' }}>{`  ${limit}`}</span> : null}
      </span>
    </div>
  );
}

export default SitePanel;
