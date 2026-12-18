// Screenshots of the sample designs. Run from the repo root with the dev server up:
//   node app/src/tool/design/samples/__harness__/shoot.mjs [sample-id…]   (env STEPS=plan,blue,photo,walk)
// Writes PNGs to ~/musa-drive/qa/design/D17/ (or $OUT).
import { chromium } from '@playwright/test';
import { homedir } from 'node:os';
import { mkdirSync } from 'node:fs';

const OUT = process.env.OUT ?? `${homedir()}/musa-drive/qa/design/D17`;
const BASE = process.env.URL ?? 'http://127.0.0.1:5400/src/tool/design/samples/__harness__/index.html';
mkdirSync(OUT, { recursive: true });
const steps = new Set((process.env.STEPS ?? 'plan,blue,photo,walk').split(','));
const W = Number(process.env.W ?? 1600), Hh = Number(process.env.H ?? 1000);

const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: W, height: Hh }, deviceScaleFactor: 1 });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
page.on('console', (m) => m.type() === 'error' && console.log('[console.error]', m.text().slice(0, 200)));
await page.addInitScript(() => localStorage.setItem('bh-design-ui:tips-done', '1'));
await page.goto(BASE);
await page.waitForFunction(() => !!window.__d17, null, { timeout: 60000 });
await page.addStyleTag({ content: '[data-design-tips]{display:none!important}' });
await page.mouse.move(W / 2, Hh - 5);
await page.waitForTimeout(2500);
const ids = process.argv.slice(2).length ? process.argv.slice(2) : await page.evaluate(() => window.__d17.ids);
// Other lanes edit the studio while this runs, and Vite reloads the page; so every shot re-applies its whole state
// (sample, level, view, style, camera) and checks it is still there just before the picture is taken.
const apply = (st) =>
  page.evaluate(({ id, level, view, style, camera, panels }) => {
    const s = window.__d17;
    if (!s) return null;
    const d0 = s.design.getState();
    if (s.current !== id) { s.load(id); s.current = id; }
    const d = s.design.getState();
    s.studio.getState().set({ panel: null, catalogOpen: panels, inspectorOpen: panels });
    if (d.level !== level) d.setLevel(level);
    if (d.view !== view) d.setView(view);
    if (d.style !== style) d.setStyle(style);
    if (d.camera !== camera) d.setCamera(camera);
    document.activeElement?.blur?.();
    return d0.doc.id;
  }, st);
const ready = (st) => page.evaluate(({ id, level, view, style }) => {
  const s = window.__d17;
  if (!s || s.current !== id) return false;
  const d = s.design.getState();
  return d.level === level && d.view === view && d.style === style;
}, st);
const shot = async (name, st, wait) => {
  for (let k = 0; k < 4; k++) {
    await page.waitForFunction(() => !!window.__d17, null, { timeout: 60000 });
    await page.addStyleTag({ content: '[data-design-tips]{display:none!important}' }).catch(() => {});
    await apply(st);
    await page.waitForTimeout(wait);
    if (await ready(st).catch(() => false)) {
      await page.screenshot({ path: `${OUT}/${name}.png` });
      console.log('wrote', `${OUT}/${name}.png`);
      return;
    }
    console.log('page reloaded, retrying', name);
  }
  console.log('GAVE UP', name);
};
const panels = process.env.PANELS === '1';
for (const id of ids) {
  await apply({ id, level: 0, view: 'plan', style: 'blueprint', camera: 'axon', panels });
  const levels = await page.evaluate(() => (window.__d17.design.getState().doc.footprint.stories === 1 ? 1 : 2));
  for (let level = 0; level < levels; level++) {
    const sfx = levels > 1 ? `-L${level}` : '';
    const st = (view, style, camera = 'axon') => ({ id, level, view, style, camera, panels });
    if (steps.has('plan')) await shot(`${id}${sfx}-1-plan`, st('plan', 'blueprint'), 1500);
    if (steps.has('blue')) await shot(`${id}${sfx}-2-blueprint-axon`, st('3d', 'blueprint'), 3000);
    if (steps.has('photo')) await shot(`${id}${sfx}-3-photo-axon`, st('3d', 'photo'), 5000);
  }
  if (steps.has('walk')) {
    const pose = process.env.POSE ? JSON.parse(process.env.POSE) : null;
    await apply({ id, level: 0, view: '3d', style: 'photo', camera: 'axon', panels });
    await page.evaluate((pose) => {
      const s = window.__d17;
      const d = s.design.getState();
      if (pose) Object.assign(s.walker, { docId: d.doc.id, level: 0, pitch: 0, stairId: null, ...pose });
    }, pose);
    await shot(`${id}-4-walk`, { id, level: 0, view: '3d', style: 'photo', camera: 'walk', panels }, 5000);
  }
}
await browser.close();
