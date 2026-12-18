// Dev harness for the sample designs (lane D17): the full studio with one sample loaded, for screenshots.
//   http://127.0.0.1:5400/src/tool/design/samples/__harness__/index.html?s=garden-studio
// window.__d17 = { design, studio, walker, load(id) } (shoot.mjs drives it).
import '../../../../index.css';
import { createRoot } from 'react-dom/client';
import Studio from '../../Studio';
import { useDesign } from '../../store';
import { useStudio } from '../../ui/shell';
import { walkerMemo } from '../../walk/actions';
import { BUILDS } from '../build';

const load = (id: string) => {
  const b = BUILDS.find((x) => x.id === id) ?? BUILDS[0];
  useDesign.getState().load(b.build());
  useStudio.getState().set({ accessible: !!b.accessible });
  return b.id;
};

const w = window as unknown as { __d17?: { current?: string }; __d17root?: ReturnType<typeof createRoot> };
let first: string | undefined;
if (!w.__d17root) {
  first = load(new URLSearchParams(location.search).get('s') ?? BUILDS[0].id);
  useStudio.getState().openStudio({ origin: 'page' });
  w.__d17root = createRoot(document.getElementById('root')!);
}
// `current` is the sample shoot.mjs last loaded (kept across hot updates of this module).
w.__d17 = { design: useDesign, studio: useStudio, walker: walkerMemo, load, ids: BUILDS.map((b) => b.id), current: first ?? w.__d17?.current } as typeof w.__d17;
w.__d17root.render(<Studio modal={false} onClose={() => undefined} />);
