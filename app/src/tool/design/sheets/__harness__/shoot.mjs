// TEMPORARY: screenshots of the drawing sheets. Run from the repo root with the dev server up:
//   node app/src/tool/design/sheets/__harness__/shoot.mjs [query]   (OUT=dir to change the folder)
import { chromium } from '@playwright/test';
import { homedir } from 'node:os';
import { mkdirSync } from 'node:fs';

const OUT = process.env.OUT ?? `${homedir()}/musa-drive/qa/design/D13`;
const BASE = process.env.URL ?? 'http://127.0.0.1:5400/src/tool/design/sheets/__harness__/index.html';
const extra = process.argv[2] ?? '';
const prefix = process.env.PREFIX ?? '';
mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1224, height: 792 }, deviceScaleFactor: 2 });
page.on('console', (m) => m.type() === 'error' && console.log('[console.error]', m.text()));
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
const sheets = (process.env.SHEETS ?? 'A1,A2,A3,A4,A5').split(',');
const names = { A1: 'plans', A2: 'elevations', A3: 'sections', A4: 'axon', A5: 'schedules' };
for (const s of sheets) {
  await page.goto(`${BASE}?sheet=${s}${extra ? '&' + extra : ''}`);
  await page.waitForSelector('#sheet svg');
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
  const path = `${OUT}/${prefix}${s}-${names[s]}.png`;
  await page.locator('#sheet').screenshot({ path });
  console.log('wrote', path);
}
if (!process.env.SHEETS) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${BASE}${extra ? '?' + extra : ''}`);
  await page.waitForSelector('[data-testid="sheets-panel"] svg');
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}/${prefix}panel.png` });
  console.log('wrote', `${OUT}/${prefix}panel.png`);
}
await browser.close();
