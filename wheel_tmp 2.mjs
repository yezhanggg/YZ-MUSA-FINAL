import { chromium } from 'playwright';
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
await p.goto('http://localhost:4179/#/?view=test&lot=42003-0033F00236000000'); await p.waitForTimeout(9000);
const info = await p.evaluate(() => {
  const maps = [...document.querySelectorAll('.maplibregl-map')];
  const site = maps.find((m) => m.closest('aside, [class*=overflow-y-auto]') && m.getBoundingClientRect().width < 900);
  if (!site) return { maps: maps.length };
  let sc = site.parentElement; while (sc && getComputedStyle(sc).overflowY !== 'auto') sc = sc.parentElement;
  const r = site.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, h: r.height, scH: sc?.scrollHeight, scC: sc?.clientHeight };
});
console.log(info);
if (info.x) {
  const st = () => p.evaluate(() => { const s=[...document.querySelectorAll('.maplibregl-map')].find(m=>m.getBoundingClientRect().width<900); let sc=s.parentElement; while(sc && getComputedStyle(sc).overflowY!=='auto') sc=sc.parentElement; return sc.scrollTop; });
  await p.screenshot({ path: process.argv[2] + '/wheel_before.png' });
  await p.mouse.move(info.x, info.y);
  const before = await st();
  for (let k = 0; k < 6; k++) { await p.mouse.wheel(0, -120); await p.waitForTimeout(120); }
  await p.waitForTimeout(800);
  console.log('panel scroll on map: before', before, 'after', await st());
  await p.screenshot({ path: process.argv[2] + '/wheel_after.png' });
  await p.mouse.move(info.x, info.y - info.h / 2 - 60);
  for (let k = 0; k < 4; k++) { await p.mouse.wheel(0, 150); await p.waitForTimeout(120); }
  await p.waitForTimeout(500);
  console.log('panel scroll off map:', await st());
}
await b.close();
