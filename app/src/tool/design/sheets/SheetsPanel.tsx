// Drawing sheets panel: thumbnails of the five sheets, a large preview of the chosen one, and the exports
// (print / save as PDF for the set, SVG and PNG per sheet). Live: follows the studio's doc (or a `doc` prop).
// Works standalone (no studio shell): give it a doc, or it reads the design store.
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { DesignDoc } from '../model';
import { useDesign } from '../store';
import { downloadBlob, downloadSheetSvg, printSheets, sheetPng } from './exporter';
import { INK } from './kit';
import { buildSheets, type SheetId } from './sheets';

export interface SheetsPanelProps {
  /** The design; default = the studio store's doc. */
  doc?: DesignDoc;
  onClose?: () => void;
  /** Sheet shown first. */
  initial?: SheetId;
  /** Fill the parent (default) or a compact column of thumbnails only. */
  compact?: boolean;
}

const blobToDataUrl = (b: Blob) =>
  new Promise<string>((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(r.error);
    r.readAsDataURL(b);
  });

const fileBase = (doc: DesignDoc) => (doc.name || 'cottage').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'cottage';

export function SheetsPanel({ doc: docProp, onClose, initial = 'A1', compact }: SheetsPanelProps) {
  const storeDoc = useDesign((s) => s.doc);
  const picker3d = useDesign((s) => s.pickers['3d']);
  const doc = useDeferredValue(docProp ?? storeDoc);
  const [active, setActive] = useState<SheetId>(initial);
  const [axon, setAxon] = useState<'auto' | 'drawn' | '3d'>('auto');
  const [snapshot, setSnapshot] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const thumbsRef = useRef<HTMLDivElement>(null);

  const sheets = useMemo(() => {
    try {
      return buildSheets(doc, { uid: 't', snapshot, axon });
    } catch (e) {
      console.warn('[sheets] build failed', e);
      return [];
    }
  }, [doc, snapshot, axon]);
  const preview = useMemo(() => {
    if (compact) return null;
    try {
      return buildSheets(doc, { uid: 'p', snapshot, axon }).find((s) => s.id === active) ?? null;
    } catch {
      return null;
    }
  }, [doc, snapshot, axon, active, compact]);

  const capture3d = useCallback(async () => {
    const p = useDesign.getState().pickers['3d'];
    if (!p?.snapshot) return;
    setBusy('3d');
    try {
      const blob = await p.snapshot({ scale: 2 });
      setSnapshot(await blobToDataUrl(blob));
      setAxon('3d');
      setErr(null);
    } catch (e) {
      setErr(`3D picture failed: ${(e as Error).message}`);
    } finally {
      setBusy(null);
    }
  }, []);
  // Take the 3D picture once when the 3D view is there and A4 is opened.
  useEffect(() => {
    if (active === 'A4' && picker3d?.snapshot && !snapshot) void capture3d();
  }, [active, picker3d, snapshot, capture3d]);

  const svgOf = (id: SheetId) => thumbsRef.current?.querySelector<SVGSVGElement>(`svg[data-sheet="${id}"]`) ?? null;
  const allSvgs = () => sheets.map((s) => svgOf(s.id)).filter((x): x is SVGSVGElement => !!x);

  const doPrint = async () => {
    setBusy('print');
    try {
      await printSheets(allSvgs(), `${doc.name || 'Cottage'} — drawing set`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const doSvg = (id: SheetId) => {
    const s = svgOf(id);
    if (s) downloadSheetSvg(s, `${fileBase(doc)}-${id}.svg`);
  };
  const doPng = async (id: SheetId) => {
    const s = svgOf(id);
    if (!s) return;
    setBusy(`png-${id}`);
    try {
      downloadBlob(await sheetPng(s, 150), `${fileBase(doc)}-${id}.png`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div style={root} data-testid="sheets-panel">
      <div style={bar}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, minWidth: 0 }}>
          <span style={eyebrow}>DRAWING SET</span>
          <span style={{ fontWeight: 600, fontSize: 14, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{doc.name || 'Cottage'}</span>
          <span style={{ fontSize: 12, color: 'rgba(43,58,158,0.65)' }}>Tabloid 11 × 17 · 5 sheets</span>
        </div>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
          <button style={btnPrimary} onClick={doPrint} disabled={!!busy || !sheets.length} title="Opens the print dialog: choose Save as PDF">
            {busy === 'print' ? 'Preparing…' : 'Print / Save PDF'}
          </button>
          <button style={btn} onClick={() => doSvg(active)} disabled={!sheets.length}>SVG {active}</button>
          <button style={btn} onClick={() => doPng(active)} disabled={!!busy || !sheets.length}>{busy === `png-${active}` ? 'PNG…' : `PNG ${active}`}</button>
          {onClose && (
            <button style={btn} onClick={onClose} aria-label="Close drawing set">
              Close
            </button>
          )}
        </div>
      </div>
      {err && (
        <div style={{ padding: '6px 16px', fontSize: 12, color: '#b42318', background: '#fff4f2' }} role="alert">
          {err}
        </div>
      )}
      <div style={{ display: 'flex', flex: 1, minHeight: 0 }}>
        <div ref={thumbsRef} style={{ ...thumbCol, ...(compact ? { width: '100%', borderRight: 'none' } : null) }}>
          {sheets.map((s) => (
            <button key={s.id} onClick={() => setActive(s.id)} style={{ ...thumb, ...(s.id === active ? thumbOn : null) }} aria-pressed={s.id === active} title={`${s.id} ${s.title}`}>
              <div style={thumbSvg}>{s.node}</div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, marginTop: 6 }}>
                <span style={{ fontWeight: 700, letterSpacing: '0.06em' }}>{s.id}</span>
                <span style={{ color: 'rgba(43,58,158,0.75)' }}>{s.title}</span>
              </div>
            </button>
          ))}
          {!sheets.length && <div style={{ fontSize: 12, padding: 12 }}>The sheets could not be drawn for this design.</div>}
        </div>
        {!compact && (
          <div style={previewCol}>
            {active === 'A4' && (
              <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 10, fontSize: 12 }}>
                <span style={eyebrow}>AXONOMETRIC</span>
                {(['auto', 'drawn', '3d'] as const).map((m) => (
                  <button key={m} style={{ ...chip, ...(axon === m ? chipOn : null) }} onClick={() => setAxon(m)}>
                    {m === 'auto' ? 'Auto' : m === 'drawn' ? 'Drawn from plan' : '3D view picture'}
                  </button>
                ))}
                <button style={chip} onClick={capture3d} disabled={!picker3d?.snapshot || busy === '3d'} title={picker3d?.snapshot ? 'Take a new picture of the 3D view' : 'Open the 3D view to use its picture'}>
                  {busy === '3d' ? 'Capturing…' : 'Capture 3D view'}
                </button>
              </div>
            )}
            <div style={sheetBox}>{preview?.node}</div>
          </div>
        )}
      </div>
    </div>
  );
}

const root: CSSProperties = {
  display: 'flex', flexDirection: 'column', width: '100%', height: '100%', background: '#f4f5fa', color: INK,
  fontFamily: "'DM Sans', ui-sans-serif, system-ui, sans-serif",
};
const bar: CSSProperties = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '10px 16px', background: '#fff', borderBottom: '1px solid rgba(43,58,158,0.15)' };
const eyebrow: CSSProperties = { fontSize: 10.5, fontWeight: 700, letterSpacing: '0.2em', color: INK };
const btn: CSSProperties = {
  font: 'inherit', fontSize: 12.5, fontWeight: 600, color: INK, background: '#fff', border: '1px solid rgba(43,58,158,0.3)', borderRadius: 8, padding: '6px 11px', cursor: 'pointer',
};
const btnPrimary: CSSProperties = { ...btn, background: INK, color: '#fff', borderColor: INK };
const chip: CSSProperties = { ...btn, fontSize: 11.5, padding: '4px 9px', borderRadius: 999 };
const chipOn: CSSProperties = { background: INK, color: '#fff', borderColor: INK };
const thumbCol: CSSProperties = { width: 248, flex: 'none', overflowY: 'auto', padding: 12, display: 'flex', flexDirection: 'column', gap: 10, borderRight: '1px solid rgba(43,58,158,0.12)', background: '#fafbfe' };
const thumb: CSSProperties = { font: 'inherit', color: INK, textAlign: 'left', background: '#fff', border: '1px solid rgba(43,58,158,0.15)', borderRadius: 10, padding: 8, cursor: 'pointer' };
const thumbOn: CSSProperties = { borderColor: INK, boxShadow: `0 0 0 2px ${INK}22` };
const thumbSvg: CSSProperties = { width: '100%', aspectRatio: '17 / 11', overflow: 'hidden', lineHeight: 0 };
const previewCol: CSSProperties = { flex: 1, minWidth: 0, padding: 18, overflow: 'auto', display: 'flex', flexDirection: 'column' };
const sheetBox: CSSProperties = { width: '100%', maxWidth: 1400, aspectRatio: '17 / 11', background: '#fff', boxShadow: '0 1px 3px rgba(20,30,90,0.12), 0 10px 30px rgba(20,30,90,0.08)', lineHeight: 0, margin: '0 auto' };

export default SheetsPanel;
