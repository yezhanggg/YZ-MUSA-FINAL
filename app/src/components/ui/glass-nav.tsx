// The glass pill of page links shared by Home, the slides, the Method page and the tool. The active page is a dark
// chip. In the tool the pill folds to icons once the map is in use (mini) and opens again on hover or focus.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { BookOpen, Home as HomeIcon, Map as MapIcon, Presentation } from 'lucide-react';
import { HOME_HREF, METHOD_HREF, REPO_HREF, SLIDES_HREF, TOOL_HREF } from '../../lib/router';

/** The gradient, the serif and the glass pill. Pages put it in a <style> tag. */
export const NAV_CSS = `
.bh-grad{background:radial-gradient(70% 60% at 18% 12%,#c9d6ff 0%,rgba(201,214,255,0) 70%),radial-gradient(60% 55% at 85% 22%,#f3d4f5 0%,rgba(243,212,245,0) 70%),radial-gradient(80% 60% at 55% 100%,#fde3cf 0%,rgba(253,227,207,0) 70%),linear-gradient(180deg,#eef1fb,#f7f3f4)}
.bh-sans{font-family:'DM Sans',system-ui,sans-serif;-webkit-font-smoothing:antialiased;letter-spacing:-.01em;color:#141414}
.bh-serif{font-family:Newsreader,'Times New Roman',serif;font-variation-settings:'opsz' 72;font-weight:450;letter-spacing:-.035em}
.bh-pill{display:flex;gap:4px;padding:5px;border-radius:999px;background:rgba(255,255,255,.38);border:1px solid rgba(255,255,255,.7);backdrop-filter:blur(18px) saturate(1.5);-webkit-backdrop-filter:blur(18px) saturate(1.5);box-shadow:0 8px 30px -14px rgba(60,50,120,.35),inset 0 1px 0 rgba(255,255,255,.6);font-family:'DM Sans',system-ui,sans-serif;letter-spacing:-.01em;line-height:normal}
.bh-pill.solid{background:rgba(255,255,255,.78)}
.bh-pb{height:42px;padding:0 17px;border-radius:999px;display:flex;align-items:center;gap:7px;font-size:13.5px;font-weight:500;color:#1b1b22;cursor:pointer;transition:background .25s,color .25s,transform .2s,box-shadow .25s,padding .3s,gap .3s;white-space:nowrap;text-decoration:none}
.bh-pb:hover{background:rgba(255,255,255,.75);box-shadow:0 2px 10px -4px rgba(60,50,120,.3);transform:translateY(-1px)}
.bh-pb:active{transform:translateY(0) scale(.97)}
.bh-pb:focus-visible{outline:2px solid var(--violet,#7c3aed);outline-offset:2px}
.bh-pb.on{background:rgba(20,18,30,.88);color:#fff}
.bh-pb.on:hover{background:rgba(20,18,30,.95)}
.bh-pb svg{flex:none}
.bh-pb .lbl{display:inline-block;overflow:hidden;max-width:90px;transition:max-width .3s ease,opacity .25s ease}
.bh-float{position:fixed;left:0;right:0;z-index:50;display:flex;justify-content:center;pointer-events:none}
.bh-float .bh-pill{pointer-events:auto}
.bh-pill.mini .bh-pb{padding:0 13px;gap:0}
.bh-pill.mini .bh-pb .lbl{max-width:0;opacity:0}
.bh-pill.mini:hover .bh-pb,.bh-pill.mini:focus-within .bh-pb{padding:0 17px;gap:7px}
.bh-pill.mini:hover .bh-pb .lbl,.bh-pill.mini:focus-within .bh-pb .lbl{max-width:90px;opacity:1}
`;

export type NavPage = 'home' | 'slides' | 'tool' | 'method';

function GithubMark({ size = 15 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">
      <path d="M12 .3a12 12 0 0 0-3.8 23.4c.6.1.8-.3.8-.6v-2c-3.3.7-4-1.6-4-1.6-.6-1.4-1.4-1.8-1.4-1.8-1-.7.1-.7.1-.7 1.2.1 1.8 1.2 1.8 1.2 1 1.8 2.8 1.3 3.5 1 0-.8.4-1.3.7-1.6-2.7-.3-5.5-1.3-5.5-5.9 0-1.3.5-2.4 1.2-3.2 0-.3-.5-1.5.2-3.2 0 0 1-.3 3.3 1.2a11.5 11.5 0 0 1 6 0C17.3 4.6 18.3 5 18.3 5c.7 1.7.2 2.9.1 3.2.8.8 1.2 1.9 1.2 3.2 0 4.6-2.8 5.6-5.5 5.9.5.4.9 1.1.9 2.2v3.3c0 .3.1.7.8.6A12 12 0 0 0 12 .3" />
    </svg>
  );
}

const LINKS: { page: NavPage; href: string; icon: ReactNode; label: string }[] = [
  { page: 'home', href: HOME_HREF, icon: <HomeIcon size={15} />, label: 'Home' },
  { page: 'slides', href: SLIDES_HREF, icon: <Presentation size={15} />, label: 'Slides' },
  { page: 'tool', href: TOOL_HREF, icon: <MapIcon size={15} />, label: 'Tool' },
  { page: 'method', href: METHOD_HREF, icon: <BookOpen size={15} />, label: 'Method' },
];

export function Nav({ active, mini = false, solid = false, className }: { active: NavPage; mini?: boolean; solid?: boolean; className?: string }) {
  const cls = ['bh-pill', mini && 'mini', solid && 'solid', className].filter(Boolean).join(' ');
  return (
    <nav className={cls} aria-label="Pages">
      {LINKS.map((l) =>
        l.page === active ? (
          <span key={l.page} className="bh-pb on" aria-current="page" title={l.label}>
            {l.icon}
            <span className="lbl">{l.label}</span>
          </span>
        ) : (
          <a key={l.page} className="bh-pb" href={l.href} title={l.label}>
            {l.icon}
            <span className="lbl">{l.label}</span>
          </a>
        ),
      )}
      <a className="bh-pb" href={REPO_HREF} target="_blank" rel="noreferrer" title="GitHub">
        <GithubMark />
        <span className="lbl">GitHub</span>
      </a>
    </nav>
  );
}

/** Where the floating bar sits, the same on Home and in the tool: centred, this far from the top of the window. */
export const NAV_TOP = 16;
/** The bar's height, and its width with labels (Home, Slides, Tool, Method, GitHub), for keeping panels clear of it. */
export const NAV_H = 54;
export const NAV_W = 504;
/** Where a panel must start so the bar does not cover it: under the bar when the panel reaches the bar's columns. */
export function clearOfNav(left: number, right: number, viewport: number, top: number): number {
  const a = viewport / 2 - NAV_W / 2 - 8;
  const b = viewport / 2 + NAV_W / 2 + 8;
  return right > a && left < b ? NAV_TOP + NAV_H + 8 : top;
}

/** True from the first use of the page outside `ref` (a click, a key, a wheel or a touch scroll). */
function useInUse(ref: React.RefObject<HTMLElement | null>): boolean {
  const [inUse, setInUse] = useState(false);
  useEffect(() => {
    if (inUse) return;
    const use = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) setInUse(true);
    };
    const kinds = ['pointerdown', 'wheel', 'keydown', 'touchmove'] as const;
    const opts = { capture: true, passive: true } as const;
    for (const t of kinds) window.addEventListener(t, use, opts);
    return () => {
      for (const t of kinds) window.removeEventListener(t, use, opts);
    };
  }, [inUse, ref]);
  return inUse;
}

/** The bar as Home and the tool show it: fixed, centred at NAV_TOP, with labels until the page is used, then icons
 *  (hover or focus opens it again). `mini` forces icons from the start (the tool on a phone). */
export function FloatingNav({ active, solid = false, mini = false, k }: { active: NavPage; solid?: boolean; mini?: boolean; k?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const inUse = useInUse(ref);
  return (
    <div ref={ref} className="bh-float" style={{ top: NAV_TOP }} data-k={k}>
      <style>{NAV_CSS}</style>
      <Nav active={active} solid={solid} mini={mini || inUse} />
    </div>
  );
}
