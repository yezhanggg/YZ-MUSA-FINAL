import { chromium } from 'playwright';
const out = process.argv[2];
const b = await chromium.launch();
for (const [name, vp] of [['laptop', { width: 1366, height: 768 }], ['wide', { width: 1920, height: 1080 }]]) {
  const p = await b.newPage({ viewport: vp });
  const box = async () => p.evaluate(() => { const r = document.querySelector('.bh-pill').getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height), Math.round(r.left + r.width / 2)]; });
  await p.goto('http://localhost:4179/#/'); await p.waitForTimeout(1500);
  console.log(name, 'home', await box());
  await p.screenshot({ path: `${out}/n_home_${name}.png` });
  await p.mouse.wheel(0, 900); await p.waitForTimeout(1200);
  console.log(name, 'home used', await box());
  await p.screenshot({ path: `${out}/n_home_used_${name}.png` });
  await p.goto('http://localhost:4179/#/?view=test'); await p.waitForTimeout(5000);
  console.log(name, 'tool', await box());
  await p.screenshot({ path: `${out}/n_tool_${name}.png` });
  await p.mouse.click(vp.width * 0.71, vp.height * 0.82); await p.waitForTimeout(1500);
  console.log(name, 'tool used', await box());
  await p.screenshot({ path: `${out}/n_tool_used_${name}.png` });
}
await b.close();
