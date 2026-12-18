// TEMPORARY: screenshots of the 3D view harness. Run from the repo root with the dev server up:
//   node app/src/tool/design/three/__harness__/shoot.mjs [step…]
// Writes PNGs to ~/musa-drive/qa/design/D3/ (or $OUT).
import { chromium } from '@playwright/test';
import { homedir } from 'node:os';
import { mkdirSync } from 'node:fs';

const OUT = process.env.OUT ?? `${homedir()}/musa-drive/qa/design/D3`;
const URL = process.env.URL ?? 'http://127.0.0.1:5400/src/tool/design/three/__harness__/index.html';
mkdirSync(OUT, { recursive: true });
const only = new Set(process.argv.slice(2));
const want = (k) => only.size === 0 || only.has(k);

const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
page.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && console.log(`[console.${m.type()}]`, m.text().slice(0, 300)));
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
page.on('response', (r) => r.status() >= 400 && console.log('[http]', r.status(), r.url()));
await page.goto(URL);
await page.waitForSelector('canvas');
await page.waitForFunction(() => !!window.__d3?.api, null, { timeout: 30000 });
await page.waitForTimeout(1500);
console.log('lanes', JSON.stringify(await page.evaluate(() => window.__d3.lanes())));

const shot = async (name, wait = 400) => {
  await page.waitForTimeout(wait);
  await page.screenshot({ path: `${OUT}/${name}.png` });
  console.log('wrote', `${OUT}/${name}.png`);
};
const set = (fn) => page.evaluate(fn);

if (want('axon')) {
  await shot('01-axon-blueprint', 1200);
}
if (want('photo')) {
  await set(() => window.__d3.store.getState().setStyle('photo'));
  await shot('02-axon-photo', 2500);
  await set(() => window.__d3.store.getState().setStyle('blueprint'));
}
if (want('full')) {
  await set(() => window.__d3.store.getState().setCutaway(null));
  await shot('03-axon-full-roof', 1200);
  await set(() => window.__d3.store.getState().setCutaway(1.2));
}
if (want('top')) {
  await set(() => window.__d3.store.getState().setCamera('top'));
  await shot('04-top', 1500);
}
if (want('orbit')) {
  await set(() => window.__d3.store.getState().setCamera('orbit'));
  await shot('05-orbit', 1500);
  await set(() => window.__d3.store.getState().setCamera('axon'));
  await page.waitForTimeout(1200);
}
if (want('two')) {
  await set(() => window.__d3.store.getState().load(window.__d3.docs.two()));
  await shot('20-two-level0-cut', 1500);
  await set(() => window.__d3.store.getState().setLevel(1));
  await shot('21-two-level1-cut', 1000);
  await set(() => window.__d3.store.getState().setCutaway(null));
  await shot('22-two-full-hip', 1000);
  await set(() => { const s = window.__d3.store.getState(); s.setCutaway(1.2); s.setLevel(0); s.load(window.__d3.docs.sample()); });
  await page.waitForTimeout(1200);
}
if (want('tween')) {
  await set(() => window.__d3.store.getState().setCamera('orbit'));
  await shot('30-tween-mid', 330);
  await page.waitForTimeout(900);
  await set(() => window.__d3.store.getState().setCamera('top'));
  await shot('31-tween-to-top-mid', 380);
  await page.waitForTimeout(900);
  await set(() => window.__d3.store.getState().setCamera('axon'));
  await page.waitForTimeout(1200);
}
if (want('walk')) {
  await set(() => window.__d3.store.getState().setCamera('walk'));
  await shot('40-walk', 3500);
  await set(() => window.__d3.store.getState().setCamera('axon'));
  await shot('41-back-from-walk', 1800);
}
if (want('photo2')) {
  await set(() => window.__d3.store.getState().setStyle('photo'));
  await shot('02-axon-photo', 3000);
  await set(() => window.__d3.store.getState().setCutaway(null));
  await shot('06-photo-full-roof', 2500);
  await set(() => { const s = window.__d3.store.getState(); s.setCutaway(1.2); s.setStyle('blueprint'); });
}
if (want('ghost')) {
  await set(() => window.__d3.store.getState().load(window.__d3.docs.small()));
  await page.waitForTimeout(1200);
  await set(() => window.__d3.store.getState().setPlacing('wardrobe'));
  const p = await page.evaluate(() => window.__d3.api.toScreen(5.2, 0, 4.6));
  await page.mouse.move(p.x - 30, p.y);
  await page.mouse.move(p.x, p.y);
  await shot('50-placing-ghost', 500);
  await set(() => window.__d3.store.getState().setPlacing(null));
}
if (want('doors')) {
  await set(() => window.__d3.store.getState().load(window.__d3.docs.sample()));
  await page.waitForTimeout(1200);
  await set(() => window.__d3.store.getState().setCamera('top'));
  await shot('51-top-doors', 1500);
  await set(() => window.__d3.store.getState().setCamera('axon'));
  await page.waitForTimeout(1200);
}
if (want('resize')) {
  await set(() => window.__d3.store.getState().load(window.__d3.docs.sample()));
  await page.waitForTimeout(1200);
  const root = (css) => page.evaluate((css) => Object.assign(document.getElementById('root').style, css), css);
  await root({ left: '700px' });
  await shot('60-split-narrow', 900);
  await root({ left: '0px' });
  await shot('61-full-again', 900);
  // The user zooms in: a resize keeps their view.
  await page.mouse.move(720, 500);
  for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -120);
  await page.waitForTimeout(500);
  await root({ left: '700px' });
  await shot('62-user-zoom-kept', 900);
  await root({ left: '0px' });
  await set(() => window.__d3.store.getState().setCamera('top'));
  await page.waitForTimeout(1000);
  await set(() => window.__d3.store.getState().setCamera('axon'));
  await page.waitForTimeout(1000);
}
await browser.close();
