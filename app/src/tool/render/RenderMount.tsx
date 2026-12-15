// Where the full-screen 3D view mounts: next to the site view, loaded only when opened (RenderOverlay and the
// three.js scene are their own chunks, so the main bundle does not grow). Closed again when the lot changes or the
// site view goes away.
import { lazy, Suspense, useEffect } from 'react';
import { useTool } from '../store';
import type { LotRecord } from '../../lib/lot/types';
import type { LotResult } from '../test/useLotResult';

const RenderOverlay = lazy(() => import('./RenderOverlay'));

export default function RenderMount({ record, r }: { record: LotRecord; r: LotResult }) {
  const open = useTool((s) => s.renderOpen);
  const setOpen = useTool((s) => s.setRenderOpen);
  const id = record.lot.id;
  useEffect(() => () => setOpen(false), [id, setOpen]);
  if (!open) return null;
  return (
    <Suspense fallback={null}>
      <RenderOverlay record={record} r={r} />
    </Suspense>
  );
}
