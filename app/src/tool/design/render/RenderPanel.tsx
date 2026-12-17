// "Render in Blender": download the design as a GLB the photoreal renderer reads (tools/blender/render_design.py),
// with the command to run. The shell mounts <RenderPanel /> (reads the store's doc) or passes a `doc`.
import { useState } from 'react';
import { cx } from '../../../lib/cx';
import type { DesignDoc } from '../model';
import { useDesign } from '../store';
import { exportDesignGLB, renderSlug } from './exportGlb';

const INK = '#2b3a9e';

function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

const SHOTS = [
  ['Dollhouse', 'cut-away axonometric at golden hour'],
  ['Living + kitchen', 'eye level, lamps on, daylight through the windows'],
  ['Bedroom', 'eye level (a studio: the reverse angle of its main room)'],
  ['Bath', 'eye level'],
  ['Exterior', 'three-quarter view from the street'],
] as const;

export interface RenderPanelProps {
  doc?: DesignDoc;
  className?: string;
}

export function RenderPanel({ doc: given, className }: RenderPanelProps) {
  const stored = useDesign((s) => s.doc);
  const doc = given ?? stored;
  const [state, setState] = useState<{ busy: boolean; note?: string; error?: string }>({ busy: false });
  const name = renderSlug(doc);

  const run = async () => {
    setState({ busy: true });
    try {
      const { glb, ms } = await exportDesignGLB(doc);
      save(new Blob([glb], { type: 'model/gltf-binary' }), `${name}.glb`);
      setState({ busy: false, note: `${(glb.byteLength / 1e6).toFixed(1)} MB in ${(ms / 1000).toFixed(1)} s` });
    } catch (e) {
      setState({ busy: false, error: e instanceof Error ? e.message : String(e) });
    }
  };

  const cmd = `/Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup -P tools/blender/render_design.py -- --glb ~/Downloads/${name}.glb --out ~/musa-drive/renders/designs/${name}/ --samples 128`;

  return (
    <section className={cx('space-y-3 text-small text-slate-800', className)} aria-label="Photoreal render">
      <div>
        <h3 className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-slate-500">Photoreal render</h3>
        <p className="mt-1 text-slate-600">Download the design and render it in Blender: five pictures, about 2–4 minutes each.</p>
      </div>
      <ul className="space-y-1">
        {SHOTS.map(([t, d]) => (
          <li key={t} className="flex gap-2">
            <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full" style={{ background: INK }} aria-hidden />
            <span>
              <span className="font-semibold">{t}</span> <span className="text-slate-500">{d}</span>
            </span>
          </li>
        ))}
      </ul>
      <button
        type="button"
        onClick={run}
        disabled={state.busy}
        className="tap inline-flex min-h-10 items-center justify-center rounded-lg px-3.5 text-small font-semibold text-white transition-opacity focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-60"
        style={{ background: INK, outlineColor: INK }}
      >
        {state.busy ? 'Preparing…' : 'Download for render'}
      </button>
      <p aria-live="polite" className={cx('text-[12px]', state.error ? 'text-red-700' : 'text-slate-500')}>
        {state.error ? `Could not export: ${state.error}` : state.note ? `Saved ${name}.glb (${state.note}).` : ' '}
      </p>
      <details className="text-[12px] text-slate-600">
        <summary className="cursor-pointer select-none font-semibold text-slate-700">Command</summary>
        <code className="mt-1.5 block break-all rounded-md bg-stone-50 p-2 font-mono text-[11px] text-slate-700 ring-1 ring-stone-200">{cmd}</code>
      </details>
    </section>
  );
}

export default RenderPanel;
