// TEMPORARY: drives the 3D harness with the mouse and checks the store. Run from the repo root (dev server up):
//   node app/src/tool/design/three/__harness__/interact.mjs
// Screenshots → ~/musa-drive/qa/design/D3/ (or $OUT). Exits 1 if a check fails.
import { chromium } from '@playwright/test';
import { homedir } from 'node:os';
import { mkdirSync } from 'node:fs';

const OUT = process.env.OUT ?? `${homedir()}/musa-drive/qa/design/D3`;
const URL = process.env.URL ?? 'http://127.0.0.1:5400/src/tool/design/three/__harness__/index.html';
mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
page.on('console', (m) => m.type() === 'error' && console.log('[console.error]', m.text().slice(0, 300)));
await page.goto(URL);
await page.waitForFunction(() => !!window.__d3?.api, null, { timeout: 30000 });
await page.waitForTimeout(1500);

let fails = 0;
const check = (ok, what, extra = '') => {
  console.log(ok ? 'ok  ' : 'FAIL', what, extra);
  if (!ok) fails++;
};
const shot = async (name, wait = 300) => {
  await page.waitForTimeout(wait);
  await page.screenshot({ path: `${OUT}/${name}.png` });
  console.log('wrote', `${OUT}/${name}.png`);
};
const st = (fn, arg) => page.evaluate(fn, arg);
const item = (id) => st((id) => window.__d3.store.getState().doc.items.find((i) => i.id === id), id);
const scr = (x, y, z) => st(([x, y, z]) => window.__d3.api.toScreen(x, y, z), [x, y, z]);

// Use the small harness doc: known ids. (A page reload from another lane's hot update can put the sample back.)
for (let i = 0; i < 5; i++) {
  await page.waitForFunction(() => !!window.__d3?.api, null, { timeout: 30000 });
  await st(() => window.__d3.store.getState().load(window.__d3.docs.small()));
  await page.waitForTimeout(1500);
  if (await st(() => !!window.__d3?.store.getState().doc.items.find((i) => i.id === 'table'))) break;
}

if (process.env.TRACE) {
  await st(() => window.__d3.store.subscribe((s, p) => { if (s.selection !== p.selection) console.log('SEL ' + JSON.stringify(s.selection) + ' ' + new Error().stack.split('\n').slice(3, 9).map((l) => l.trim().replace(/https?:\/\/[^ ]+\/src\//, '').replace(/\?[^:]*/, '')).join(' < ')); }));
  page.on('console', (m) => m.text().startsWith('SEL') && console.log(m.text().slice(0, 700)));
}
// Points on an item's top a little toward the back, so the cut front wall does not cover them.
const top = (it, back = 0.2) => scr(it.pos.x, it.size.h + it.elev, it.pos.y - back);

// 1. Hover then click the coffee table.
let t = await item('table');
let p = await top(t);
await page.mouse.move(p.x, p.y);
await page.waitForTimeout(250);
check((await st(() => window.__d3.store.getState().hover)) === 'table', 'hover sets store.hover');
await page.mouse.down();
await page.mouse.up();
await page.waitForTimeout(200);
check(JSON.stringify(await st(() => window.__d3.store.getState().selection)) === '["table"]', 'click selects');
await shot('10-select-ring');

// 2. Drag the table 1 m toward +x (floor plane), one undo step.
const past0 = await st(() => window.__d3.store.getState().past.length);
const a = await scr(t.pos.x, t.size.h, t.pos.y - 0.2);
const b = await scr(t.pos.x + 1, t.size.h, t.pos.y - 0.2);
await page.mouse.move(a.x, a.y);
await page.mouse.down();
for (let i = 1; i <= 12; i++) await page.mouse.move(a.x + ((b.x - a.x) * i) / 12, a.y + ((b.y - a.y) * i) / 12);
await shot('11-dragging', 100);
await page.mouse.up();
await page.waitForTimeout(200);
const t2 = await item('table');
check(Math.abs(t2.pos.x - t.pos.x - 1) < 0.15 && Math.abs(t2.pos.y - t.pos.y) < 0.15, 'drag moves ~1 m in x', JSON.stringify(t2.pos));
check((await st(() => window.__d3.store.getState().past.length)) === past0 + 1, 'drag = one undo step');
check((await st(() => window.__d3.store.getState().pending)) === null, 'drag committed');

// 3. Esc during a drag puts it back.
const c = await top(t2);
await page.mouse.move(c.x, c.y);
await page.mouse.down();
for (let i = 1; i <= 6; i++) await page.mouse.move(c.x - i * 15, c.y + i * 10);
await page.keyboard.press('Escape');
await page.mouse.move(c.x - 120, c.y + 90);
await page.mouse.up();
await page.waitForTimeout(150);
const t3 = await item('table');
check(Math.abs(t3.pos.x - t2.pos.x) < 1e-6 && Math.abs(t3.pos.y - t2.pos.y) < 1e-6, 'Esc cancels the drag', JSON.stringify(t3.pos));

// 4. Rotate ring: grab the knob (front of the item) and swing it to the item's +x side.
await page.mouse.click(c.x, c.y);
await page.waitForTimeout(200);
const R = Math.hypot(t3.size.w, t3.size.d) / 2 + 0.2;
const k = await scr(t3.pos.x - Math.sin(t3.rot) * R, 0.015, t3.pos.y + Math.cos(t3.rot) * R);
const side = await scr(t3.pos.x + R, 0.015, t3.pos.y);
await page.mouse.move(k.x, k.y);
await page.mouse.down();
for (let i = 1; i <= 10; i++) await page.mouse.move(k.x + ((side.x - k.x) * i) / 10, k.y + ((side.y - k.y) * i) / 10);
await shot('12-rotating', 100);
await page.mouse.up();
const t4 = await item('table');
check(Math.abs(Math.abs(t4.rot) - Math.PI / 2) < 0.05, 'ring turns the item to face +x (rot = -90°)', String(t4.rot));

// 5. Double-click a wall selects it.
const wall = await st(() => window.__d3.store.getState().doc.walls.find((w) => w.id === 'wi1'));
const wm = await scr((wall.a.x + wall.b.x) / 2 + 0.06, 0.8, (wall.a.y + wall.b.y) / 2 + 0.6);
await page.mouse.dblclick(wm.x, wm.y);
await page.waitForTimeout(200);
check(JSON.stringify(await st(() => window.__d3.store.getState().selection)) === '["wi1"]', 'double-click selects the wall', JSON.stringify(await st(() => window.__d3.store.getState().selection)));
await shot('13-wall-selected');

// 6. Click on empty paper clears the selection.
await page.mouse.click(1380, 860);
await page.waitForTimeout(200);
check((await st(() => window.__d3.store.getState().selection.length)) === 0, 'click on paper clears');

// 7. Picker: screenToPlan at the bed's floor point; frame; snapshot.
const bed = await item('bed');
const bs = await scr(bed.pos.x, 0, bed.pos.y);
const pp = await st(([x, y]) => window.__d3.store.getState().pickers['3d']?.screenToPlan(x, y), [bs.x, bs.y]);
check(pp && Math.abs(pp.x - bed.pos.x) < 0.02 && Math.abs(pp.y - bed.pos.y) < 0.02, 'picker screenToPlan', JSON.stringify(pp));
check((await st(() => window.__d3.store.getState().pickers['3d']?.screenToPlan(-50, -50))) === null, 'picker: off the view = null');
await st(() => window.__d3.store.getState().pickers['3d'].frame(['bed']));
await shot('14-frame-bed', 1100);
const size = await st(async () => {
  const b = await window.__d3.store.getState().pickers['3d'].snapshot({ scale: 2 });
  return b.size;
});
check(size > 20000, 'snapshot PNG', `${size} bytes`);
await st(() => window.__d3.store.getState().setCamera('top'));
await page.waitForTimeout(1000);
await st(() => window.__d3.store.getState().setCamera('axon'));
await page.waitForTimeout(1000);

// 8. Delete with the view focused (no shell here).
const n0 = await st(() => window.__d3.store.getState().doc.items.length);
const pl = await item('plant');
const ps = await scr(pl.pos.x, pl.size.h * 0.85, pl.pos.y);
await page.mouse.click(ps.x, ps.y);
await page.waitForTimeout(150);
const selNow = await st(() => window.__d3.store.getState().selection);
await page.keyboard.press('Delete');
await page.waitForTimeout(150);
check((await st(() => window.__d3.store.getState().doc.items.length)) === n0 - 1, 'Delete removes the selection', JSON.stringify(selNow));
await shot('15-after-delete');

// 9. Door slides along its wall.
const door = await st(() => window.__d3.store.getState().doc.openings.find((o) => o.id === 'o5'));
const dw = await st(() => window.__d3.store.getState().doc.walls.find((w) => w.id === 'wi2'));
if (!dw) console.log('walls now', await st(() => window.__d3.store.getState().doc.walls.map((w) => w.id).join(',')), await st(() => window.__d3.store.getState().doc.name));
const dx = dw.a.x + door.t, dy = dw.a.y;
const d0 = await scr(dx, 0.6, dy);
const d1 = await scr(dx + 0.8, 0.6, dy);
await page.mouse.move(d0.x, d0.y);
await page.mouse.down();
for (let i = 1; i <= 10; i++) await page.mouse.move(d0.x + ((d1.x - d0.x) * i) / 10, d0.y + ((d1.y - d0.y) * i) / 10);
await page.mouse.up();
const door2 = await st(() => window.__d3.store.getState().doc.openings.find((o) => o.id === 'o5'));
check(Math.abs(door2.t - door.t - 0.8) < 0.15, 'door slides along its wall', `${door.t} → ${door2.t}`);

console.log(fails ? `${fails} FAILED` : 'all ok');
await browser.close();
process.exit(fails ? 1 : 0);
