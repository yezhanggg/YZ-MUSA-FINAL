// "Design inside" buttons: one on Test Site's site view (next to Open full-screen 3D), one in the full-screen 3D
// view. Shown only for a new detached cottage with a box on the lot. Both open the studio for this lot.
// The 3D view belongs to the render lane, so its button is put in from here (a portal into the open overlay)
// rather than by editing that file. Small on purpose: this file is in the tool's main chunk.
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Loader2, PencilRuler } from 'lucide-react';
import { cx } from '../../../lib/cx';
import { GlassButton } from '../../../components/primitives';
import { useTool } from '../../store';
import type { LotRecord } from '../../../lib/lot/types';
import type { LotResult } from '../../test/useLotResult';
import { canDesign, openFromLot } from './entry';
import StudioMount from './StudioMount';
import { lotStudioWasOpen, useStudio } from './shell';

function useOpen(record: LotRecord, r: LotResult) {
  const [busy, setBusy] = useState(false);
  const go = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await openFromLot(record, r);
    } finally {
      setBusy(false);
    }
  };
  return { busy, go };
}

/** On the site view, under the Expand button. */
export function DesignInsideButton({ record, r, className }: { record: LotRecord; r: LotResult; className?: string }) {
  const { busy, go } = useOpen(record, r);
  if (!canDesign(r)) return null;
  return (
    <GlassButton onClick={() => void go()} aria-label="Design inside" title="Design the inside: plan and 3D" data-design-entry="site" aria-busy={busy} className={cx('h-8 w-auto gap-1.5 px-2.5 text-caption font-semibold text-slate-800 inline-flex items-center', className)}>
      {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden /> : <PencilRuler className="h-3.5 w-3.5 text-[#2b3a9e]" aria-hidden />}
      Design inside
    </GlassButton>
  );
}

/** Mount next to the render mount: the studio itself, and the button inside the full-screen 3D view while open. */
export function DesignEntryMount({ record, r }: { record: LotRecord; r: LotResult }) {
  const renderOpen = useTool((s) => s.renderOpen);
  const [host, setHost] = useState<HTMLElement | null>(null);
  const show = renderOpen && canDesign(r);
  // The studio was open on this lot when the page was reloaded: open it again (once per lot).
  const reopened = useRef<string | null>(null);
  const can = canDesign(r);
  useEffect(() => {
    const id = record.lot.id;
    if (!can || reopened.current === id || lotStudioWasOpen() !== id || useStudio.getState().open) return;
    reopened.current = id;
    void openFromLot(record, r);
  }, [record, r, can]);
  // The overlay mounts lazily: wait for its element.
  useEffect(() => {
    if (!show) return setHost(null);
    const find = () => document.querySelector<HTMLElement>('[data-render-overlay]');
    const now = find();
    if (now) return setHost(now);
    const mo = new MutationObserver(() => {
      const el = find();
      if (el) {
        setHost(el);
        mo.disconnect();
      }
    });
    mo.observe(document.body, { childList: true });
    return () => mo.disconnect();
  }, [show]);
  return (
    <>
      <StudioMount lotId={record.lot.id} />
      {show && host && host.isConnected && createPortal(<OverlayButton record={record} r={r} />, host)}
    </>
  );
}

function OverlayButton({ record, r }: { record: LotRecord; r: LotResult }) {
  const { busy, go } = useOpen(record, r);
  return (
    <div className="pointer-events-none absolute right-3 top-[60px] z-10">
      <GlassButton onClick={() => void go()} aria-label="Design inside" title="Design the inside: plan and 3D" data-design-entry="overlay" aria-busy={busy} className="pointer-events-auto h-10 w-10 sm:w-auto gap-1.5 px-0 sm:px-3 text-caption font-semibold text-slate-800 inline-flex items-center justify-center">
        {busy ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden /> : <PencilRuler className="h-4 w-4 text-[#2b3a9e]" aria-hidden />}
        {/* On a phone the title card needs the width: the button is its icon (the name stays its label). */}
        <span className="hidden sm:inline">Design inside</span>
      </GlassButton>
    </div>
  );
}
