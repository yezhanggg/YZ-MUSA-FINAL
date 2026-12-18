import { chromium } from '@playwright/test';
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
p.on('pageerror', (e) => console.log('ERR', e.message));
await p.goto('http://127.0.0.1:5400/src/tool/design/sheets/__harness__/index.html');
await p.waitForSelector('[data-testid="sheets-panel"] svg');
const r = await p.evaluate(async () => {
  const m = await import('/src/tool/design/sheets/exporter.ts');
  const svgs = [...document.querySelectorAll('[data-testid="sheets-panel"] svg[data-sheet]')].slice(0, 5);
  const png = await m.sheetPng(svgs[0], 150);
  const txt = m.sheetSvgText(svgs[1]);
  const bmp = await createImageBitmap(png);
  return { n: svgs.length, png: png.size, w: bmp.width, h: bmp.height, svgLen: txt.length, head: txt.slice(0, 120) };
});
console.log(r);
// PDF via the print pipeline: render the print document and save with Chromium's PDF.
const html = await p.evaluate(async () => {
  const m = await import('/src/tool/design/sheets/exporter.ts');
  const svgs = [...document.querySelectorAll('[data-testid="sheets-panel"] svg[data-sheet]')].slice(0, 5);
  return m.printHtml(svgs.map((s) => m.sheetSvgText(s, { fonts: false })), 'Set');
});
const q = await b.newPage();
await q.setContent(html);
await q.waitForTimeout(800);
await q.pdf({ path: process.env.HOME + '/musa-drive/qa/design/D13/drawing-set.pdf', preferCSSPageSize: true, printBackground: true });
console.log('pdf ok');
await b.close();
