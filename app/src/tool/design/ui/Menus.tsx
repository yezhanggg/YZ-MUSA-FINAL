// The top bar's menus, as cards under it: Templates (rules lane, plus "walls only" and "start over from the lot"),
// AI furnish and Import (AI lane panels), Export (plan PNG, 3D PNG, JSON, share link) and the key list.
// Click outside or Esc closes them.
import { useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { Check, FileJson, FileText, Presentation, FolderOpen, ImageDown, Link2, Loader2, MapPin, RotateCcw, Square, X } from 'lucide-react';
import { cx } from '../../../lib/cx';
import { blankDoc, type DesignDoc } from '../model';
import { useDesign } from '../store';
import { replaceDoc, validated } from './actions';
import { loadLane, pick, present } from './lanes';
import { docForLot } from './entry';
import { useTemplates } from './derived';
import { SHORTCUT_GROUPS } from './keys';
import { Keys } from './Tip';
import { asDoc, download, shareLink, slug } from './saved';
import { ComingSoon, LaneSlot, SafeArea } from './Slot';
import { useLane } from './useLane';
import { useStudio, type Panel } from './shell';
import { useCatalog } from './useCatalog';

const ROW = 'tap flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-small text-slate-800 transition-colors hover:bg-stone-50 focus-visible:outline-2 focus-visible:outline-[#2b3a9e] disabled:opacity-45 disabled:hover:bg-transparent';

export function Menus() {
  const panel = useStudio((s) => s.panel);
  const close = () => useStudio.getState().set({ panel: null });
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!panel) return;
    const on = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (!t || ref.current?.contains(t) || t.closest('[aria-haspopup], [aria-label="Keyboard shortcuts"]')) return;
      close();
    };
    window.addEventListener('pointerdown', on);
    // Focus the card so keyboard users land in it.
    requestAnimationFrame(() => ref.current?.querySelector<HTMLElement>('button, input, [tabindex="0"]')?.focus({ preventScroll: true }));
    return () => window.removeEventListener('pointerdown', on);
  }, [panel]);
  if (!panel) return null;
  const wide = panel === 'ai' || panel === 'import' || panel === 'templates';
  const wider = panel === 'help';
  return (
    <div
      ref={ref}
      role="dialog"
      aria-label={TITLE[panel]}
      data-design-popover={panel}
      className={cx(
        'absolute right-2 top-[58px] z-40 flex max-h-[calc(100%-110px)] flex-col overflow-hidden rounded-2xl bg-white shadow-[0_18px_50px_-18px_rgba(15,23,42,0.45),0_2px_6px_rgba(15,23,42,0.08)] ring-1 ring-stone-200 motion-safe:animate-[bh-pop_140ms_ease-out]',
        wider ? 'w-[min(560px,calc(100vw-16px))]' : wide ? 'w-[min(420px,calc(100vw-16px))]' : 'w-[min(320px,calc(100vw-16px))]',
      )}
    >
      <div className="flex shrink-0 items-center justify-between border-b border-stone-200/70 py-2 pl-3.5 pr-1.5">
        <h2 className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-slate-500">{TITLE[panel]}</h2>
        <button type="button" onClick={close} aria-label={`Close ${TITLE[panel]}`} className="tap grid h-7 w-7 place-items-center rounded-lg text-slate-500 hover:bg-stone-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-[#2b3a9e]">
          <X className="h-4 w-4" aria-hidden />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5">
        {panel === 'templates' && <Templates />}
        {panel === 'export' && <Export />}
        {panel === 'help' && <Help />}
        {panel === 'ai' && (
          <AiBody close={close} />
        )}
        {panel === 'import' && <ImportBody />}
      </div>
    </div>
  );
}

const TITLE: Record<Exclude<Panel, null>, string> = { templates: 'Templates', ai: 'AI furnish', import: 'Import', export: 'Export', help: 'Keyboard shortcuts' };

/** What a lane hands back (a doc, or { doc }), checked and put in as one undo step. */
const applied = (what: string) => async (out: unknown) => {
  const d = out && typeof out === 'object' && 'doc' in (out as object) ? (out as { doc: unknown }).doc : out;
  const { doc, error } = await validated(d, asDoc);
  if (!doc) return useStudio.getState().say(error ?? 'That design could not be read.');
  replaceDoc(doc);
  useStudio.getState().say(`${what} in. Undo (⌘Z) to go back.`);
  useStudio.getState().set({ panel: null });
};

// ------------------------------------------------------------------------------------------- templates
function Templates() {
  const fp = useDesign((s) => s.doc.footprint);
  const list = useTemplates(fp);
  const lot = useStudio((s) => s.lot);
  // Each layout as it would come out for this footprint (the thumbnails; reused when one is picked).
  const previews = useMemo(() => {
    const m = new Map<string, DesignDoc | null>();
    const doc = useDesign.getState().doc;
    for (const t of list ?? []) if (!t.why) m.set(t.id, t.make(doc));
    return m;
  }, [list]);
  const [busy, setBusy] = useState(false);
  const keep = (next: DesignDoc, what: string) => {
    replaceDoc(next);
    useStudio.getState().say(`${what}. Undo (⌘Z) to go back.`);
    useStudio.getState().set({ panel: null });
  };
  const wallsOnly = () => {
    const d = useDesign.getState().doc;
    const b = blankDoc({ ...d.footprint }, d.name);
    keep({ ...b, id: d.id, finishes: d.finishes, meta: { ...d.meta } }, 'Back to the empty box');
  };
  const fromLot = async () => {
    if (!lot) return;
    setBusy(true);
    const d = await docForLot(lot.record, lot.r, true);
    setBusy(false);
    keep({ ...d, id: useDesign.getState().doc.id }, 'Started over from the lot');
  };
  return (
    <div className="space-y-1">
      {list === null ? (
        <ComingSoon compact title="Layouts" note="Studio, one-bedroom, two-bedroom and an accessible one-bedroom, fitted to any size." className="p-1" />
      ) : list.length === 0 ? (
        <p className="px-2.5 py-2 text-caption text-slate-500">No layouts yet.</p>
      ) : (
        <ul aria-label="Layouts">
          {list.map((t) => (
            <li key={t.id}>
              <button
                type="button"
                className={ROW}
                disabled={!!t.why}
                title={t.why}
                data-template={t.id}
                onClick={() => {
                  const next = previews.get(t.id) ?? t.make(useDesign.getState().doc);
                  if (!next) return useStudio.getState().say(`The ${t.name} layout does not fit this size.`);
                  useStudio.getState().set({ accessible: /accessible/i.test(t.id) });
                  keep(next, `${t.name} layout in`);
                }}
              >
                <TemplateThumb doc={previews.get(t.id) ?? null} name={t.name} />
                <span className="min-w-0">
                  <span className="block font-semibold">{t.name}</span>
                  <span className="block text-caption leading-snug text-slate-500">{t.why ?? t.note}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="mx-2 border-t border-stone-200/70" />
      <button type="button" className={ROW} onClick={wallsOnly}>
        <RotateCcw className="h-4 w-4 text-slate-500" aria-hidden />
        <span>
          <span className="block font-semibold">Empty box</span>
          <span className="block text-caption text-slate-500">Keep the size, clear walls, rooms and pieces</span>
        </span>
      </button>
      {lot && (
        <button type="button" className={ROW} onClick={() => void fromLot()} disabled={busy}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin text-slate-500" aria-hidden /> : <MapPin className="h-4 w-4 text-slate-500" aria-hidden />}
          <span className="min-w-0">
            <span className="block font-semibold">Start over from the lot</span>
            <span className="block truncate text-caption text-slate-500">{lot.address}: the size that fits there</span>
          </span>
        </button>
      )}
    </div>
  );
}

/** A layout's mini plan (the AI lane's MiniPlan draws any doc); a plain square until it loads. */
function TemplateThumb({ doc, name }: { doc: DesignDoc | null; name: string }) {
  const { mod } = useLane('miniPlan');
  const cat = useCatalog();
  const Mini = pick<ComponentType<{ doc: DesignDoc; catalog?: Map<string, unknown>; className?: string; title?: string }>>(mod, ['MiniPlan']);
  return (
    <span className="grid h-[54px] w-[72px] shrink-0 place-items-center overflow-hidden rounded-lg bg-[#f4f5fb] ring-1 ring-[#2b3a9e]/10" data-template-thumb>
      {doc && Mini ? (
        <SafeArea title="Thumbnail" compact>
          <Mini doc={doc} catalog={cat.fromLane ? cat.byId : undefined} className="h-full w-full p-1" title={`${name} layout`} />
        </SafeArea>
      ) : (
        <Square className="h-4 w-4 text-[#2b3a9e]" aria-hidden />
      )}
    </span>
  );
}

// ------------------------------------------------------------------------------------------- export
function Export() {
  const pickers = useDesign((s) => s.pickers);
  const name = useDesign((s) => s.doc.name);
  const [busy, setBusy] = useState<string | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const say = useStudio((s) => s.say);
  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    try {
      await fn();
    } catch (e) {
      console.warn('[design] export failed', e);
      say('That did not work. Try again.');
    } finally {
      setBusy(null);
    }
  };
  const png = (view: 'plan' | '3d') =>
    run(view, async () => {
      const p = useDesign.getState().pickers[view];
      if (!p?.snapshot) throw new Error('no snapshot');
      const blob = await p.snapshot({ scale: view === '3d' ? 3 : 2 });
      download(blob, `${slug(name)}-${view === 'plan' ? 'plan' : '3d'}.png`);
      say('Image saved');
    });
  const json = () =>
    run('json', async () => {
      const doc = useDesign.getState().doc;
      const mod = await loadLane('persist');
      const text = pick<(d: typeof doc, o?: { pretty?: boolean }) => string>(mod, ['exportJSON'])?.(doc, { pretty: true }) ?? JSON.stringify(doc, null, 2);
      download(new Blob([text], { type: 'application/json' }), `${slug(doc.name)}.design.json`);
      say('Design file saved');
    });
  const share = () =>
    run('link', async () => {
      const doc = useDesign.getState().doc;
      const mod = await loadLane('persist');
      const core = pick<(d: typeof doc) => Promise<string>>(mod, ['shareURL']);
      const url = core ? await core(doc) : await shareLink(doc);
      setLink(url);
      try {
        await navigator.clipboard.writeText(url);
        say('Link copied');
      } catch {
        say('Copy the link below');
      }
    });
  const Icon = ({ k, children }: { k: string; children: ReactNode }) => (busy === k ? <Loader2 className="h-4 w-4 animate-spin text-slate-500" aria-hidden /> : <>{children}</>);
  return (
    <div className="space-y-0.5">
      <button type="button" className={ROW} disabled={!pickers.plan?.snapshot || !!busy} onClick={() => void png('plan')} title={pickers.plan?.snapshot ? undefined : 'Show the plan to save it'}>
        <Icon k="plan"><ImageDown className="h-4 w-4 text-slate-500" aria-hidden /></Icon>
        <span>
          <span className="block font-semibold">Plan drawing</span>
          <span className="block text-caption text-slate-500">PNG, twice screen size</span>
        </span>
      </button>
      <button type="button" className={ROW} disabled={!pickers['3d']?.snapshot || !!busy} onClick={() => void png('3d')} title={pickers['3d']?.snapshot ? undefined : 'Show the 3D view to save it'}>
        <Icon k="3d"><ImageDown className="h-4 w-4 text-slate-500" aria-hidden /></Icon>
        <span>
          <span className="block font-semibold">3D image</span>
          <span className="block text-caption text-slate-500">PNG of the 3D view, 3× size</span>
        </span>
      </button>
      <button type="button" className={ROW} onClick={() => void json()} disabled={!!busy}>
        <Icon k="json"><FileJson className="h-4 w-4 text-slate-500" aria-hidden /></Icon>
        <span>
          <span className="block font-semibold">Design file</span>
          <span className="block text-caption text-slate-500">JSON: open it here again later</span>
        </span>
      </button>
      <button type="button" className={ROW} onClick={() => void share()} disabled={!!busy}>
        <Icon k="link">{link ? <Check className="h-4 w-4 text-emerald-600" aria-hidden /> : <Link2 className="h-4 w-4 text-slate-500" aria-hidden />}</Icon>
        <span>
          <span className="block font-semibold">Share link</span>
          <span className="block text-caption text-slate-500">The whole design in the link, nothing uploaded</span>
        </span>
      </button>
      {link && <input readOnly value={link} aria-label="Share link" onFocus={(e) => e.currentTarget.select()} className="mx-2.5 mb-1 h-8 w-[calc(100%-20px)] rounded-lg bg-stone-50 px-2 text-caption text-slate-700 ring-1 ring-stone-200" />}
      <div className="mx-2 border-t border-stone-200/70" />
      <SheetRow kind="sheets" title="Drawing set (PDF)…" note="Plans, elevations, a section and schedules on 11 × 17 sheets" />
      <SheetRow kind="board" title="Presentation board…" note="One page with the plan, 3D views and finishes" />
      <div className="mx-2 border-t border-stone-200/70" />
      <OpenFile />
    </div>
  );
}

/** Export rows that open a full-screen sheet; a lane that is not there yet shows as "soon". */
function SheetRow({ kind, title, note }: { kind: 'sheets' | 'board'; title: string; note: string }) {
  const there = present(kind);
  return (
    <button type="button" className={ROW} disabled={!there} data-export-row={kind} onClick={() => useStudio.getState().set({ panel: null, overlay: kind })}>
      {kind === 'sheets' ? <FileText className="h-4 w-4 text-slate-500" aria-hidden /> : <Presentation className="h-4 w-4 text-slate-500" aria-hidden />}
      <span>
        <span className="block font-semibold">
          {title}
          {!there && <span className="ml-1.5 rounded-full bg-stone-100 px-1.5 py-[1px] text-[10px] font-semibold uppercase tracking-[0.1em] text-slate-500">Soon</span>}
        </span>
        <span className="block text-caption text-slate-500">{note}</span>
      </span>
    </button>
  );
}

/** Open a .design.json file (also offered under Import). */
export function OpenFile({ onOpened }: { onOpened?: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const say = useStudio((s) => s.say);
  return (
    <>
      <button type="button" className={ROW} onClick={() => input.current?.click()}>
        <FolderOpen className="h-4 w-4 text-slate-500" aria-hidden />
        <span>
          <span className="block font-semibold">Open a design file…</span>
          <span className="block text-caption text-slate-500">A .design.json saved from here</span>
        </span>
      </button>
      <input
        ref={input}
        type="file"
        accept=".json,application/json"
        className="hidden"
        aria-hidden
        tabIndex={-1}
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          try {
            const { doc, error } = await validated(JSON.parse(await f.text()), asDoc);
            if (!doc) return say(error ?? 'That file is not a design from here.');
            replaceDoc(doc);
            say(`Opened ${doc.name}`);
            useStudio.getState().set({ panel: null });
            onOpened?.();
          } catch {
            say('That file could not be read.');
          }
        }}
      />
    </>
  );
}

function ImportBody() {
  const cat = useCatalog();
  return (
    <div className="space-y-1">
      <LaneSlot
        lane="importPanel"
        names={['ImportPanel']}
        title="Plan image import"
        note="Upload a floor plan picture or PDF page; walls, doors and windows are traced, you set the scale."
        props={{ onClose: () => useStudio.getState().set({ panel: null }), onApply: applied('Imported plan'), catalog: cat.fromLane ? cat.items : undefined }}
      />
      <div className="mx-2 border-t border-stone-200/70" />
      <OpenFile />
    </div>
  );
}

function AiBody({ close }: { close: () => void }) {
  const cat = useCatalog();
  return (
    <LaneSlot
      lane="aiPanel"
      names={['AiPanel', 'AIPanel', 'FurnishPanel']}
      title="AI furnish"
      note="Describe how you live (“two people, works from home, loves to cook”) and get the rooms furnished, checked against the code."
      props={{ onClose: close, onApply: applied('AI layout'), catalog: cat.fromLane ? cat.items : undefined }}
    />
  );
}

function Help() {
  return (
    <div className="grid gap-x-5 gap-y-3 px-2 py-1.5 sm:grid-cols-2" data-shortcuts>
      {SHORTCUT_GROUPS.map((g) => (
        <section key={g.title} aria-label={g.title}>
          <h3 className="mb-1 px-0.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-[#2b3a9e]/80">{g.title}</h3>
          <dl className="space-y-0.5">
            {g.keys.map(([k, t]) => (
              <div key={k} className="flex items-center justify-between gap-3 rounded-md px-0.5 py-[3px] text-caption text-slate-700 hover:bg-stone-50">
                <dt className="min-w-0">{t}</dt>
                <dd className="shrink-0">
                  <Keys keys={k} />
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
      <p className="px-0.5 text-[11px] leading-snug text-slate-500 sm:col-span-2">
        Scroll or pinch to zoom, two-finger drag to pan. Keys never fire while you type in a field.
      </p>
    </div>
  );
}
