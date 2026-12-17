// Three pages: Home (#/ or no hash: two buttons), Slides (#/slides, #/slides/3) and the tool (anything else:
// #/tool, #/?view=test..., #/?research=6950). The tool always writes a query, so its links never land on Home.
// Four pages: Home, Slides, the tool and Method (#/method). Older Research links (#/?research=6950,
// #/research/6950) open Method. The ADU scenario lives in the tool's query.
import { useSyncExternalStore } from 'react';

/** The one Research page: MUSA 6950. MUSA 5500 has its own site at /5500/ (musa5500/web), so older ?research=5500
 *  links open nothing here. */
export type Course = '6950';

const asCourse = (v: string | null | undefined): Course | null => (v === '6950' ? v : null);

/** Which Research page is open, if any. */
export function researchOf(hash: string): Course | null {
  const [path, query] = hash.replace(/^#\/?/, '').split('?');
  const q = new URLSearchParams(query ?? '');
  if (q.has('research')) return asCourse(q.get('research'));
  const [page, course] = path.split('/').filter(Boolean);
  return page === 'research' ? (asCourse(course) ?? '6950') : null;
}

const subscribe = (cb: () => void) => {
  window.addEventListener('hashchange', cb);
  return () => window.removeEventListener('hashchange', cb);
};

/** Which tool the top bar has picked: lot-level testing (default) or tract and town projections. */
export type ToolView = 'test' | 'project';
export const VIEW_LABEL: Record<ToolView, string> = {
  test: 'Test Site',
  project: 'Explore',
};

/** The tool is Test Site only. Explore (view=project) moved to the MUSA 5500 repository (YZMUSA5500) on Nov 22, 2026,
 *  so older view=project links open Test Site. */
export const viewOf = (_hash: string): ToolView => 'test';

export function useView(): ToolView {
  return viewOf(useSyncExternalStore(subscribe, () => window.location.hash, () => ''));
}

/** Switch the tool. The tool page follows the hash (hashchange), the rest of the query is kept. */
export function openView(v: ToolView) {
  const q = new URLSearchParams(window.location.hash.split('?')[1] ?? '');
  q.set('view', v);
  q.delete('research'); // picking a mode also closes a Research page
  window.location.hash = `#/?${q.toString()}`;
}

/** Which page the hash shows. Old tool links (#/?view=..., #/research/6950) keep opening the tool.
 *  #/design is the Design Studio on its own (#/design?doc=... opens a shared design). */
export type Page = 'home' | 'slides' | 'tool' | 'method' | 'design';

export function pageOf(hash: string): Page {
  const h = hash.replace(/^#/, '');
  if (h === '' || h === '/') return 'home';
  const path = h.replace(/^\//, '').split('?')[0];
  if (path === 'slides' || path.startsWith('slides/')) return 'slides';
  if (path === 'design' || path.startsWith('design/')) return 'design';
  // The Method page; older Research links (#/?research=6950, #/research/6950) open it too.
  if (path === 'method' || researchOf(hash)) return 'method';
  return 'tool';
}

export function usePage(): Page {
  return pageOf(useSyncExternalStore(subscribe, () => window.location.hash, () => ''));
}

/** Slide number from #/slides/3 (1-based in the address, 0-based here). */
export function slideOf(hash: string): number {
  const m = /^#\/?slides\/(\d+)/.exec(hash);
  return m ? Math.max(0, Number(m[1]) - 1) : 0;
}

export const TOOL_HREF = '#/?view=test';
export const SLIDES_HREF = '#/slides';
export const HOME_HREF = '#/';
/** The public repository and the Method page, linked from the glass nav pill. */
export const REPO_HREF = 'https://github.com/yezhanggg/YZ-MUSA-FINAL';
export const METHOD_HREF = '#/method';
export const DESIGN_HREF = '#/design';
