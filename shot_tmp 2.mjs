import { chromium } from 'playwright';
const out = process.argv[2];
const b = await chromium.launch();
for (const [name, vp] of [['laptop', { width: 1366, height: 768 }], ['proj', { width: 1280, height: 720 }], ['phone', { width: 390, height: 844 }]]) {
  const p = await b.newPage({ viewport: vp });
  await p.goto('http://localhost:4179/#/slides/5'); await p.waitForTimeout(1500);
  await p.screenshot({ path: `${out}/slide5_${name}.png`, fullPage: false });
  const over = await p.evaluate(() => { const els=[...document.querySelectorAll('main *')]; const sc=els.find(e=>e.scrollHeight>e.clientHeight+2 && getComputedStyle(e).overflowY!='visible'); return {scroller: sc? [sc.scrollHeight, sc.clientHeight]: null, w:[document.documentElement.scrollWidth, window.innerWidth]}; });
  console.log(name, over);
}
await b.close();
