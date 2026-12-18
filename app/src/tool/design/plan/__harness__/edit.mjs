// TEMPORARY: drives the plan view harness through its edits and checks the store after each one.
//   node app/src/tool/design/plan/__harness__/edit.mjs
import { chromium } from '@playwright/test';
import { homedir } from 'node:os';

const OUT = process.env.OUT ?? `${homedir()}/musa-drive/qa/design/D2`;
const URL = process.env.URL ?? 'http://127.0.0.1:5400/src/tool/design/plan/__harness__/index.html';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(URL);
await page.waitForSelector('svg[aria-label="Floor plan editor"]');
await page.waitForTimeout(1000);

let fails = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${msg}`);
  if (!cond) fails++;
};
const st = (fn, arg) => page.evaluate(fn, arg);
const shot = (name) => page.screenshot({ path: `${OUT}/${name}.png` }).then(() => console.log('     wrote', `${OUT}/${name}.png`));
const center = async (sel) => {
  const b = await page.locator(sel).first().boundingBox();
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};
const drag = async (from, to, steps = 8, opts = {}) => {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps });
  if (opts.before) await opts.before();
  await page.mouse.up();
  await page.waitForTimeout(60);
};
const itemOf = (type) => st((t) => window.__design.getState().doc.items.find((i) => i.type === t), type);
const pastLen = () => st(() => window.__design.getState().past.length);

const pt = (x, y) =>
  page.evaluate(([x, y]) => {
    const g = document.querySelector('svg[aria-label="Floor plan editor"] > g');
    const m = /translate\(([-\d.e]+) ([-\d.e]+)\) scale\(([-\d.e]+)\)/.exec(g.getAttribute('transform'));
    const r = g.ownerSVGElement.getBoundingClientRect();
    return { x: r.left + Number(m[1]) + x * Number(m[3]), y: r.top + Number(m[2]) + y * Number(m[3]) };
  }, [x, y]);
// ---------------------------------------------------------------- resize
let sofa = await itemOf('sofa.3');
await st((id) => window.__design.getState().select([id]), sofa.id);
await page.waitForTimeout(80);
let p0 = await pastLen();
// sofa is turned 90°: its local +x handle sits below it on screen
let h = await center(`[data-h="rs:${sofa.id}:1:0"]`);
await drag(h, { x: h.x, y: h.y + 60 });
let sofa2 = await itemOf('sofa.3');
ok(sofa2.size.w > sofa.size.w + 0.2 && sofa2.size.w <= 3.2 + 1e-9, `resize widens the sofa (${sofa.size.w.toFixed(3)} → ${sofa2.size.w.toFixed(3)} m, max 3.2)`);
ok(Math.abs(sofa2.pos.y - sofa.pos.y - (sofa2.size.w - sofa.size.w) / 2) < 1e-6, 'resize keeps the opposite end fixed');
ok((await pastLen()) === p0 + 1, 'resize is one undo step');
// past the catalog max
h = await center(`[data-h="rs:${sofa.id}:1:0"]`);
await drag(h, { x: h.x, y: h.y + 600 });
ok(Math.abs((await itemOf('sofa.3')).size.w - 3.2) < 1e-9, 'resize clamps to the catalog max');
await st(() => window.__design.getState().undo());
await st(() => window.__design.getState().undo());
ok(Math.abs((await itemOf('sofa.3')).size.w - sofa.size.w) < 1e-9, 'undo restores the size');

// ---------------------------------------------------------------- rotate (15° steps)
await page.waitForTimeout(80);
const knob = await center(`[data-h="rot:${sofa.id}"]`);
const c = await page.evaluate(([x, y]) => {
  const g = document.querySelector('svg[aria-label="Floor plan editor"] > g');
  const m = /translate\(([-\d.e]+) ([-\d.e]+)\) scale\(([-\d.e]+)\)/.exec(g.getAttribute('transform'));
  const r = g.ownerSVGElement.getBoundingClientRect();
  return { x: r.left + Number(m[1]) + x * Number(m[3]), y: r.top + Number(m[2]) + y * Number(m[3]) };
}, [sofa.pos.x, sofa.pos.y]);
const rr = Math.hypot(knob.x - c.x, knob.y - c.y);
const a0 = Math.atan2(knob.y - c.y, knob.x - c.x);
const a1 = a0 + (37 * Math.PI) / 180;
await drag(knob, { x: c.x + Math.cos(a1) * rr, y: c.y + Math.sin(a1) * rr }, 10, { before: () => shot('20-rotate-drag') });
sofa2 = await itemOf('sofa.3');
const turned = ((sofa2.rot - sofa.rot) * 180) / Math.PI;
ok(Math.abs(turned - 30) < 1e-6 || Math.abs(turned - 45) < 1e-6, `rotate snaps to 15° (turned ${turned.toFixed(2)}°)`);
await shot('21-rotated-selection');
await st(() => window.__design.getState().undo());

// ---------------------------------------------------------------- Esc cancels a drag
sofa = await itemOf('sofa.3');
p0 = await pastLen();
const sp = c;
await page.mouse.move(sp.x, sp.y);
await page.mouse.down();
await page.mouse.move(sp.x + 80, sp.y + 30, { steps: 6 });
await page.waitForTimeout(50);
const mid = await itemOf('sofa.3');
await page.keyboard.press('Escape');
await page.mouse.move(sp.x + 120, sp.y + 60, { steps: 3 });
await page.mouse.up();
const after = await itemOf('sofa.3');
ok(mid.pos.x !== sofa.pos.x, 'drag moves the sofa live');
ok(after.pos.x === sofa.pos.x && after.pos.y === sofa.pos.y, 'Esc puts it back');
ok((await pastLen()) === p0, 'a cancelled drag adds no undo step');

// ---------------------------------------------------------------- doors
const door = await st(() => window.__design.getState().doc.openings.find((o) => o.type === 'door.single'));
await st((id) => window.__design.getState().select([id]), door.id);
await page.waitForTimeout(80);
await page.click(`[data-h="flip:${door.id}"]`);
let door2 = await st((id) => window.__design.getState().doc.openings.find((o) => o.id === id), door.id);
ok(door2.swingLeft === !door.swingLeft, 'flip button swaps the swing side');
await shot('22-door-flipped');
await page.click(`[data-h="hinge:${door.id}"]`);
door2 = await st((id) => window.__design.getState().doc.openings.find((o) => o.id === id), door.id);
ok(door2.hinge !== door.hinge, 'hinge button swaps the hinge end');
await page.locator('svg[aria-label="Floor plan editor"]').focus();
await page.keyboard.press('x');
door2 = await st((id) => window.__design.getState().doc.openings.find((o) => o.id === id), door.id);
ok(door2.swingLeft === door.swingLeft, 'X flips the swing back');
// slide along the wall
const dc = await center(`[data-h="ow:${door.id}:-1"]`);
const dc2 = await center(`[data-h="ow:${door.id}:1"]`);
const mid2 = { x: (dc.x + dc2.x) / 2, y: (dc.y + dc2.y) / 2 };
await drag(mid2, { x: mid2.x + 90, y: mid2.y + 4 });
door2 = await st((id) => window.__design.getState().doc.openings.find((o) => o.id === id), door.id);
ok(door2.wallId === door.wallId && Math.abs(door2.t - door.t) > 0.2, `door slides along its wall (t ${door.t.toFixed(2)} → ${door2.t.toFixed(2)})`);
// widen from one end
const we = await center(`[data-h="ow:${door.id}:1"]`);
await drag(we, { x: we.x - 30, y: we.y });
const door3 = await st((id) => window.__design.getState().doc.openings.find((o) => o.id === id), door.id);
ok(Math.abs(door3.width - door2.width) > 0.1, `width handle resizes the door (${door2.width.toFixed(3)} → ${door3.width.toFixed(3)} m)`);
await shot('23-door-moved-widened');
await st(() => window.__design.getState().select([]));

// ---------------------------------------------------------------- room label
const room = await st(() => window.__design.getState().doc.rooms.find((r) => r.name === 'Bedroom'));
const lab = await center(`[data-h="room:${room.id}"]`);
await drag(lab, { x: lab.x - 40, y: lab.y + 30 });
const room2 = await st((id) => window.__design.getState().doc.rooms.find((r) => r.id === id), room.id);
ok(room2.seed.x < room.seed.x && room2.seed.y > room.seed.y, 'room label drags its seed');
ok(await st((id) => window.__design.getState().selection.includes(id), room.id), 'room is selected');

// ---------------------------------------------------------------- click empty floor selects the room, nudge keys
const floor = await pt(6.0, 3.1);
await page.mouse.click(floor.x, floor.y);
const sel = await st(() => window.__design.getState().selection);
ok(sel.length === 1 && sel[0] === room.id, 'click on the bedroom floor selects the bedroom');
const chair = await itemOf('chair.arm');
await st((id) => window.__design.getState().select([id]), chair.id);
await page.locator('svg[aria-label="Floor plan editor"]').focus();
await page.keyboard.press('ArrowRight');
await page.keyboard.press('Shift+ArrowDown');
const chair2 = await itemOf('chair.arm');
ok(Math.abs(chair2.pos.x - chair.pos.x - 0.0254) < 1e-9 && Math.abs(chair2.pos.y - chair.pos.y - 0.3048) < 1e-9, 'arrows nudge 1" and Shift 1 ft');

// ---------------------------------------------------------------- shift-click toggles
const bed = await itemOf('bed.queen');
await st((id) => window.__design.getState().select([id]), chair.id);
const bedPt = await page.evaluate(([x, y]) => {
  const g = document.querySelector('svg[aria-label="Floor plan editor"] > g');
  const m = /translate\(([-\d.e]+) ([-\d.e]+)\) scale\(([-\d.e]+)\)/.exec(g.getAttribute('transform'));
  const r = g.ownerSVGElement.getBoundingClientRect();
  return { x: r.left + Number(m[1]) + x * Number(m[3]), y: r.top + Number(m[2]) + y * Number(m[3]) };
}, [bed.pos.x, bed.pos.y + 0.5]);
await page.keyboard.down('Shift');
await page.mouse.click(bedPt.x, bedPt.y);
ok((await st(() => window.__design.getState().selection.length)) === 2, 'shift-click adds');
await page.mouse.click(bedPt.x, bedPt.y);
await page.keyboard.up('Shift');
const sel2 = await st(() => window.__design.getState().selection);
ok(sel2.length === 1 && sel2[0] === chair.id, 'shift-click again removes');

// ---------------------------------------------------------------- wall tool: draw two walls, then they make a room
await page.click('button:text-is("sample")');
await page.waitForTimeout(200);
await page.click('button[data-tool="wall"]');
const nW = await st(() => window.__design.getState().doc.walls.length);
const w1 = await pt(0.075, 2.6);
const w2 = await pt(1.6, 2.62);
const w3 = await pt(1.6, 0.075);
await page.mouse.click(w1.x, w1.y);
await page.mouse.move(w2.x, w2.y, { steps: 4 });
await page.mouse.click(w2.x, w2.y);
await page.mouse.move(w3.x, w3.y, { steps: 4 });
await page.mouse.click(w3.x, w3.y);
await page.waitForTimeout(80);
const walls = await st((n) => window.__design.getState().doc.walls.slice(n), nW);
ok(walls.length === 2, `wall tool adds two walls (${walls.length})`);
ok(walls.length === 2 && Math.abs(walls[0].a.y - walls[0].b.y) < 1e-9, 'first wall snapped level (90°)');
ok(walls.length === 2 && Math.abs(walls[1].b.y - 0.075) < 1e-6, 'second wall ends on the top wall line');
await page.click('button[data-tool="room"]');
const rp = await pt(0.8, 1.2);
await page.mouse.click(rp.x, rp.y);
const rooms = await st(() => window.__design.getState().doc.rooms);
ok(rooms.length === 5, 'room tool adds a room in the new closed corner');
await shot('24-new-walls-room');
await page.click('button[data-tool="select"]');

console.log(errors.length ? `PAGE ERRORS: ${errors.join(' | ')}` : 'no page errors');
console.log(fails ? `${fails} FAILED` : 'all passed');
await browser.close();
process.exit(fails ? 1 : 0);
