// TEMPORARY: screenshots of the plan view harness. Run from the repo root with the dev server up:
//   node app/src/tool/design/plan/__harness__/shoot.mjs [step…]
// Writes PNGs to ~/musa-drive/qa/design/D2/ (or $OUT).
import { chromium } from '@playwright/test';
import { homedir } from 'node:os';
import { mkdirSync } from 'node:fs';

const OUT = process.env.OUT ?? `${homedir()}/musa-drive/qa/design/D2`;
const URL = process.env.URL ?? 'http://127.0.0.1:5400/src/tool/design/plan/__harness__/index.html';
mkdirSync(OUT, { recursive: true });
const only = new Set(process.argv.slice(2));
const want = (k) => only.size === 0 || only.has(k);

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
const errors = [];
page.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && console.log(`[console.${m.type()}]`, m.text()));
page.on('pageerror', (e) => {
  errors.push(e.message);
  console.log('[pageerror]', e.message);
});
await page.goto(URL);
await page.waitForSelector('svg[aria-label="Floor plan editor"]');
await page.waitForTimeout(1200);
const svg = page.locator('svg[aria-label="Floor plan editor"]');
const box = await svg.boundingBox();
const shot = async (name) => {
  await page.waitForTimeout(150);
  await page.screenshot({ path: `${OUT}/${name}.png` });
  console.log('wrote', `${OUT}/${name}.png`);
};
// plan metres → page pixels, read from the store-free view transform on the world group
const toScreen = async (x, y) =>
  page.evaluate(
    ([x, y]) => {
      const g = document.querySelector('svg[aria-label="Floor plan editor"] > g');
      const m = /translate\(([-\d.e]+) ([-\d.e]+)\) scale\(([-\d.e]+)\)/.exec(g.getAttribute('transform'));
      const r = g.ownerSVGElement.getBoundingClientRect();
      return { x: r.left + Number(m[1]) + x * Number(m[3]), y: r.top + Number(m[2]) + y * Number(m[3]) };
    },
    [x, y],
  );
const design = (fn, arg) => page.evaluate(fn, arg);

if (want('blueprint')) await shot('01-blueprint');

if (want('select')) {
  // click the sofa, drag it toward the wall
  const p = await toScreen(3.3, 1.8);
  await page.mouse.click(p.x, p.y);
  await shot('02-select-sofa');
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(p.x + i * 2.2, p.y + i * 6);
  await page.waitForTimeout(100);
  await shot('03-drag-sofa-guides');
  await page.mouse.up();
  await design(() => window.__design.getState().undo());
}

if (want('door')) {
  const ids = await design(() => window.__design.getState().doc.openings.map((o) => o.id));
  await design((id) => window.__design.getState().select([id]), ids[0]);
  await page.waitForTimeout(100);
  await shot('04-door-selected');
  await design(() => window.__design.getState().select([]));
}

if (want('wall')) {
  await design(() => window.__design.getState().select([window.__design.getState().doc.walls[4].id]));
  await shot('05-wall-selected');
  await design(() => window.__design.getState().select([]));
  await page.click('button[data-tool="wall"]');
  const a = await toScreen(0.15, 3.0);
  const b = await toScreen(1.3, 3.02);
  await page.mouse.click(a.x, a.y);
  await page.mouse.move(b.x, b.y, { steps: 5 });
  await shot('06-wall-tool');
  await page.keyboard.press('Escape');
  await page.click('button[data-tool="select"]');
}

if (want('measure')) {
  await page.click('button[data-tool="measure"]');
  const a = await toScreen(0.15, 2.5);
  const b = await toScreen(4.15, 2.5);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 8 });
  await page.mouse.up();
  await shot('07-measure');
  await page.click('button[data-tool="select"]');
}

if (want('place')) {
  await page.click('button[data-place="sofa.loveseat"]');
  const p = await toScreen(6.0, 3.3);
  await page.mouse.move(p.x, p.y, { steps: 4 });
  await shot('08-place-ghost');
  await page.keyboard.press('Escape');
  await page.click('button[data-place="window.casement"]');
  const q = await toScreen(7.2, 4.6);
  await page.mouse.move(q.x, q.y, { steps: 4 });
  await shot('09-place-window-ghost');
  await page.keyboard.press('Escape');
}

if (want('marquee')) {
  const a = await toScreen(4.4, 1.0);
  const b = await toScreen(7.0, 2.6);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 6 });
  await shot('10-marquee');
  await page.mouse.up();
  await shot('11-marquee-done');
  await design(() => window.__design.getState().select([]));
}

if (want('photo')) {
  await page.click('button:text-is("photo")');
  await shot('12-photo');
  await page.click('button:text-is("blueprint")');
}

if (want('zoom')) {
  const p = await toScreen(5.0, 4.5);
  await page.mouse.move(p.x, p.y);
  for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -100);
  await shot('13-zoom-bath');
  await page.keyboard.press('f');
}

if (want('stress')) {
  await page.click('button:text-is("200 items")');
  await page.waitForTimeout(600);
  await page.locator('svg[aria-label="Floor plan editor"]').focus();
  await page.keyboard.press('f');
  await shot('14-stress-200');
  // time a drag of one item across 60 frames
  const ids = await design(() => window.__design.getState().doc.items.map((i) => i.id));
  const it = await design((id) => window.__design.getState().doc.items.find((i) => i.id === id), ids[150]);
  const p = await toScreen(it.pos.x, it.pos.y);
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  const t0 = Date.now();
  for (let i = 1; i <= 60; i++) await page.mouse.move(p.x + i * 3, p.y + i * 1.5);
  const ms = Date.now() - t0;
  await page.mouse.up();
  console.log(`drag of 60 moves with 200 items: ${ms} ms (${(ms / 60).toFixed(1)} ms/move)`);
  await shot('15-stress-after-drag');
}

if (want('snapshot')) {
  await page.click('button:text-is("sample")');
  await page.waitForTimeout(300);
  const b64 = await page.evaluate(async () => {
    const blob = await window.__design.getState().pickers.plan.snapshot({ scale: 2 });
    const buf = new Uint8Array(await blob.arrayBuffer());
    let s = '';
    for (let i = 0; i < buf.length; i++) s += String.fromCharCode(buf[i]);
    return btoa(s);
  });
  const { writeFileSync } = await import('node:fs');
  writeFileSync(`${OUT}/16-snapshot-export.png`, Buffer.from(b64, 'base64'));
  console.log('wrote', `${OUT}/16-snapshot-export.png`);
}

if (want('levels')) {
  // two storeys: level 1 shows level 0's walls dashed underneath
  await design(() => {
    const S = window.__design.getState();
    const d = window.__docs.sampleDoc();
    d.footprint = { ...d.footprint, stories: 2 };
    const up = d.walls.filter((w) => w.kind === 'exterior').map((w) => ({ ...w, id: w.id + 'u', level: 1 }));
    up.push({ id: 'u1', level: 1, a: { x: 3.4, y: 0.075 }, b: { x: 3.4, y: 6.025 }, thickness: 0.1, kind: 'interior' });
    d.walls.push(...up);
    d.rooms.push({ id: 'ru1', level: 1, name: 'Loft bedroom', kind: 'bedroom', seed: { x: 1.7, y: 3 } }, { id: 'ru2', level: 1, name: 'Study', kind: 'office', seed: { x: 5.3, y: 3 } });
    d.items.push({ id: 'ub', type: 'bed.queen', level: 1, pos: { x: 1.7, y: 1.25 }, rot: 0, size: { w: 1.6, d: 2.18, h: 1.1 }, elev: 0 });
    S.load(d);
    S.setLevel(1);
  });
  await page.waitForTimeout(400);
  await shot('17-level-1-over-0');
  await design(() => window.__design.getState().setLevel(0));
}

if (want('empty')) {
  // no walls, unknown catalog ids: still draws
  await design(() => {
    const d = window.__docs.blankDoc();
    d.walls = [];
    d.rooms = [];
    d.items = [{ id: 'x1', type: 'mystery.thing', level: 0, pos: { x: 2, y: 2 }, rot: 0.3, size: { w: 1.2, d: 0.6, h: 0.5 }, elev: 0 }];
    window.__design.getState().load(d);
  });
  await page.waitForTimeout(400);
  await shot('18-empty-doc');
  await design(() => window.__design.getState().load(window.__docs.blankDoc()));
  await page.waitForTimeout(400);
  await shot('19-blank-doc');
}

console.log(errors.length ? `PAGE ERRORS: ${errors.length}` : 'no page errors');
await browser.close();
