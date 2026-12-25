// The Design Studio, full screen, in one of two shells (ui/mode.ts):
//   Simple (the default): the drawing fills the screen with a few cards over it, as the rest of the tool does:
//   pick a layout, pick a look, add furniture, see the cost and the checks (ui/SimpleStudio.tsx).
//   Full ("All tools"): a drafting table. Top bar (tools, undo, views, menus), catalog on the left, Plan / 3D /
//   Split in the middle, the inspector on the right, the status line at the bottom.
// Opened from a tested lot (over the tool, design/ui/StudioMount.tsx) or on its own page (#/design, ui/DesignPage).
// Its own chunk: nothing here loads until it opens. Every other lane's part is optional (ui/lanes.ts): a missing
// one shows "coming soon" and the rest keeps working. Phones get the plan only, with the catalog in a sheet.
import { useEffect, useRef } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Plus, SlidersHorizontal, X } from 'lucide-react';
import { cx } from '../../lib/cx';
import { usePhone, SPRING_PANEL } from '../../components/primitives';
import { useDesign } from './store';
import { warmCore } from './ui/actions';
import { useAutosave } from './ui/autosave';
import { CatalogPanel } from './ui/CatalogPanel';
import { Centre } from './ui/Centre';
import { Inspector } from './ui/Inspector';
import { useStudioKeys } from './ui/keys';
import { Menus } from './ui/Menus';
import { useStudio } from './ui/shell';
import { useShellMode } from './ui/mode';
import { SimpleStudio } from './ui/SimpleStudio';
import { StatusBar } from './ui/StatusBar';
import { TopBar } from './ui/TopBar';
import { LaneSlot, SafeArea } from './ui/Slot';
import { present } from './ui/lanes';
import { useCatalog, usePlanCatalogBridge } from './ui/useCatalog';

const reduced = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export default function Studio({ onClose, modal = true }: { onClose: () => void; modal?: boolean }) {
  const phone = usePhone();
  const root = useRef<HTMLDivElement>(null);
  const catalogOpen = useStudio((s) => s.catalogOpen);
  const inspectorOpen = useStudio((s) => s.inspectorOpen);
  const sheet = useStudio((s) => s.sheet);
  const toast = useStudio((s) => s.toast);
  const nSel = useDesign((s) => s.selection.length);
  const nItems = useDesign((s) => s.doc.items.length);
  const nOpenings = useDesign((s) => s.doc.openings.length);
  const placingNow = useDesign((s) => !!s.placing);
  const accessible = useStudio((s) => s.accessible);
  // Phones keep the full shell's own layout (the plan, an Add button, a sheet): it is already plain.
  const simple = useShellMode((s) => s.mode === 'simple') && !phone;
  // A menu or a sheet asked for from outside (the start screen's "Import a plan image") lives in the full shell.
  const wantsFull = useStudio((s) => !!s.panel || !!s.overlay);
  useEffect(() => {
    if (simple && wantsFull) useShellMode.getState().set('full');
  }, [simple, wantsFull]);

  useAutosave();
  useStudioKeys(root, onClose, { phone, simple });
  usePlanCatalogBridge(useCatalog().byId);
  // A modal studio: what is behind it (the tool, the map) is inert, so screen readers and Tab stay in the studio.
  useEffect(() => {
    const el = root.current;
    if (!modal || !el) return;
    let host: Element = el;
    while (host.parentElement && host.parentElement !== document.body) host = host.parentElement;
    if (host.parentElement !== document.body) return;
    const behind = [...document.body.children].filter((c): c is HTMLElement => c !== host && c instanceof HTMLElement && !c.inert && c.tagName !== 'SCRIPT' && c.tagName !== 'STYLE');
    const was = behind.map((c) => c.getAttribute('aria-hidden'));
    behind.forEach((c) => {
      c.inert = true;
      c.setAttribute('aria-hidden', 'true');
    });
    return () =>
      behind.forEach((c, i) => {
        c.inert = false;
        if (was[i] === null) c.removeAttribute('aria-hidden');
        else c.setAttribute('aria-hidden', was[i]!);
      });
  }, [modal]);
  useEffect(() => {
    warmCore();
    // Focus the close button; again two frames later, after anything closing underneath (the full-screen 3D view)
    // has put its own focus back.
    const focus = () => {
      if (!root.current?.contains(document.activeElement)) root.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus({ preventScroll: true });
    };
    focus();
    requestAnimationFrame(() => requestAnimationFrame(focus));
    const body = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = body;
      const s = useDesign.getState();
      s.setPlacing(null);
      if (s.pending) s.commit();
    };
  }, []);

  return (
    <div
      ref={root}
      role={modal ? 'dialog' : 'main'}
      aria-modal={modal || undefined}
      aria-label="Design studio"
      data-design-studio
      data-items={nItems}
      data-openings={nOpenings}
      data-accessible={accessible || undefined}
      data-shell={simple ? 'simple' : 'full'}
      className={cx('fixed inset-0 z-[2100] flex flex-col overflow-hidden bg-[#f4f4f0] font-sans text-slate-900', !reduced() && 'animate-[bh-fade_160ms_ease-out]')}
    >
      <style>{`[data-design-studio] :is(button,a,[role=radio],[role=separator],summary,[tabindex]:not(svg):not(input)):focus-visible{outline:2px solid #2b3a9e;outline-offset:1px;border-radius:8px}[data-design-studio] [role=dialog] :is(button):focus-visible{outline-offset:0}@keyframes bh-fade{from{opacity:0}to{opacity:1}}@keyframes bh-pop{from{opacity:0;transform:translateY(-4px) scale(.98)}to{opacity:1;transform:none}}@keyframes bh-shake{0%,100%{transform:none}25%{transform:translateX(-3px)}75%{transform:translateX(3px)}}`}</style>
      {simple ? (
        <SimpleStudio onClose={onClose} />
      ) : (
        <>
      <TopBar onClose={onClose} phone={phone} />
      <div className="relative flex min-h-0 flex-1">
        <AnimatePresence initial={false}>
          {!phone && catalogOpen && (
            <SidePanel key="catalog" side="left">
              <SafeArea title="Catalog">
                <CatalogPanel className="h-full w-[232px] shrink-0 border-r border-stone-200/80 min-[1440px]:w-[264px] min-[1800px]:w-[312px]" />
              </SafeArea>
            </SidePanel>
          )}
        </AnimatePresence>
        <SafeArea title="Drawing">
          <Centre phone={phone} />
        </SafeArea>
        <AnimatePresence initial={false}>
          {!phone && inspectorOpen && (
            <SidePanel key="inspector" side="right">
              <SafeArea title="Inspector">
                <Inspector className="h-full w-[284px] shrink-0 border-l border-stone-200/80 min-[1440px]:w-[300px] min-[1800px]:w-[340px]" />
              </SafeArea>
            </SidePanel>
          )}
        </AnimatePresence>
        {phone && <PhoneBar nSel={nSel} />}
      </div>
      <StatusBar phone={phone} />
      <Menus />
      <SheetOverlay />
        </>
      )}

      {/* Phone: the catalog (or the inspector for a selection) in a sheet from the bottom. */}
      <AnimatePresence>
        {phone && sheet && (
          <motion.div
            key="sheet"
            initial={reduced() ? { opacity: 0 } : { y: '100%' }}
            animate={reduced() ? { opacity: 1 } : { y: 0 }}
            exit={reduced() ? { opacity: 0 } : { y: '100%' }}
            transition={SPRING_PANEL}
            className="absolute inset-x-0 bottom-0 z-40 flex h-[min(72vh,560px)] flex-col overflow-hidden rounded-t-2xl bg-white shadow-[0_-12px_40px_-12px_rgba(15,23,42,0.4)] ring-1 ring-stone-200"
            role="dialog"
            aria-label={nSel ? 'Inspector' : 'Catalog'}
          >
            <div className="relative flex h-11 shrink-0 items-start justify-center border-b border-stone-100 pt-2">
              <span className="h-1 w-10 rounded-full bg-stone-300" aria-hidden />
              <button type="button" onClick={() => useStudio.getState().set({ sheet: false })} aria-label="Close the sheet" className="tap absolute right-1.5 top-1 grid h-9 w-9 place-items-center rounded-lg text-slate-500 hover:bg-stone-100">
                <X className="h-4 w-4" aria-hidden />
              </button>
            </div>
            {nSel ? <Inspector className="min-h-0 flex-1" /> : <CatalogPanel className="min-h-0 flex-1" onPicked={() => useStudio.getState().set({ sheet: false })} />}
          </motion.div>
        )}
      </AnimatePresence>

      <div aria-live="polite" className={cx('pointer-events-none absolute inset-x-0 z-50 flex justify-center', placingNow ? 'bottom-[96px]' : simple ? 'bottom-[60px]' : 'bottom-[52px]', phone && 'bottom-[76px]')}>
        <AnimatePresence>
          {toast && (
            <motion.span
              key={toast}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: reduced() ? 0 : 0.16 }}
              className="rounded-full bg-slate-900/90 px-3.5 py-1.5 text-caption font-semibold text-white shadow-lg"
              data-design-toast
            >
              {toast}
            </motion.span>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}

/** A side panel that slides its width open and shut (the drawing in the middle follows); instant with reduced motion. */
function SidePanel({ side, children }: { side: 'left' | 'right'; children: React.ReactNode }) {
  const reduce = useReducedMotion();
  return (
    <motion.div
      initial={{ width: 0, opacity: 0 }}
      animate={{ width: 'auto', opacity: 1 }}
      exit={{ width: 0, opacity: 0 }}
      transition={reduce ? { duration: 0 } : { duration: 0.2, ease: [0.2, 0.8, 0.2, 1] }}
      className={cx('relative flex min-h-0 shrink-0 overflow-hidden', side === 'right' ? 'justify-end' : 'justify-start')}
      data-side-panel={side}
    >
      {children}
    </motion.div>
  );
}

/** Export's full-screen sheets: the drawing set (D13) and the presentation board (D4b), over the whole studio. */
function SheetOverlay() {
  const overlay = useStudio((s) => s.overlay);
  const reduce = useReducedMotion();
  const close = () => useStudio.getState().set({ overlay: null });
  return (
    <AnimatePresence>
      {overlay && (
        <motion.div
          key={overlay}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduce ? 0 : 0.16 }}
          className="absolute inset-0 z-[60] flex flex-col bg-[#f4f4f0]"
          role="dialog"
          aria-modal
          aria-label={overlay === 'sheets' ? 'Drawing set' : 'Presentation board'}
          data-design-overlay={overlay}
        >
          {/* Both panels draw their own Close; this one only stands in while a panel is missing. */}
          {!present(overlay) && <button type="button" onClick={close} aria-label="Back to the design" className="tap absolute right-2 top-2 z-10 grid h-8 w-8 place-items-center rounded-lg bg-white/90 text-slate-600 shadow-sm ring-1 ring-stone-200 hover:text-slate-900">
            <X className="h-4 w-4" aria-hidden />
          </button>}
          <div className="min-h-0 flex-1 overflow-auto">
            {overlay === 'sheets' ? (
              <LaneSlot lane="sheets" names={['SheetsPanel', 'default']} title="Drawing set" props={{ onClose: close }} />
            ) : (
              <LaneSlot lane="board" names={['BoardPanel', 'default']} title="Presentation board" note="One page with the plan, the 3D views and the finishes." props={{ onClose: close }} />
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** Phone: two big buttons over the plan: add a piece, edit the selection. */
function PhoneBar({ nSel }: { nSel: number }) {
  const set = useStudio((s) => s.set);
  return (
    <div className="pointer-events-none absolute bottom-[60px] right-3 z-30 flex justify-end gap-2">
      <button type="button" onClick={() => (useDesign.getState().select([]), set({ sheet: true }))} className="tap pointer-events-auto inline-flex h-11 items-center gap-2 rounded-full bg-[#2b3a9e] px-4 text-small font-semibold text-white shadow-[0_8px_24px_-10px_rgba(43,58,158,0.8)]">
        <Plus className="h-4 w-4" aria-hidden /> Add
      </button>
      {nSel > 0 && (
        <button type="button" onClick={() => set({ sheet: true })} className="tap pointer-events-auto inline-flex h-11 items-center gap-2 rounded-full bg-white px-4 text-small font-semibold text-slate-800 shadow-[0_8px_24px_-12px_rgba(15,23,42,0.5)] ring-1 ring-stone-200">
          <SlidersHorizontal className="h-4 w-4" aria-hidden /> Edit
        </button>
      )}
    </div>
  );
}
