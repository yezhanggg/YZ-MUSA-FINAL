// Where the studio opens over the tool (from a tested lot). Loaded only when opened; closed again when the lot
// changes or the results go away. Closing puts the focus back on the button that opened it.
import { lazy, Suspense, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Loader2 } from 'lucide-react';
import { useStudio } from './shell';

const Studio = lazy(() => import('../Studio'));

export default function StudioMount({ lotId }: { lotId: string }) {
  const open = useStudio((s) => s.open && s.origin === 'lot');
  const opener = useRef<Element | null>(null);
  useEffect(() => {
    if (open) opener.current = document.activeElement;
  }, [open]);
  // A different lot (or none): the studio for the old one closes.
  useEffect(() => () => {
    const s = useStudio.getState();
    if (s.open && s.origin === 'lot' && s.lot?.record.lot.id === lotId) s.closeStudio();
  }, [lotId]);
  if (!open) return null;
  const close = () => {
    useStudio.getState().closeStudio();
    const back = opener.current instanceof HTMLElement && opener.current.isConnected ? opener.current : document.querySelector<HTMLElement>('[data-design-entry]');
    requestAnimationFrame(() => back?.focus({ preventScroll: true }));
  };
  return createPortal(
    <Suspense
      fallback={
        <div className="fixed inset-0 z-[2100] grid place-items-center bg-[#f4f4f0]" role="status">
          <span className="inline-flex items-center gap-2 rounded-full bg-white px-3.5 py-1.5 text-caption font-semibold text-slate-700 shadow-sm ring-1 ring-stone-200">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-[#2b3a9e] motion-reduce:animate-none" aria-hidden /> Opening the design studio
          </span>
        </div>
      }
    >
      <Studio onClose={close} />
    </Suspense>,
    document.body,
  );
}
