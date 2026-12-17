// The place's tree tiles in the full-screen 3D view (tool/render/trees.ts): a Pittsburgh lot without a still of its
// own gets trees from <lot data>/pittsburgh/trees/, asks only for the tiles the index lists (no 404s), and says so in
// the credits. Screenshots of three such lots go to test-results/render-compare/trees-city/ for a look by eye.
// Needs the lot records and the tree tiles (tools/blender/lot_trees.py --place pittsburgh); skips without them.
import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { lotDataDir } from '../devData';
import { expect, test, type Page } from '@playwright/test';

const LOTS = lotDataDir();
const has = existsSync(resolve(LOTS, 'pittsburgh/trees/index.json'));
const SHOTS = resolve(process.cwd(), 'test-results/render-compare/trees-city');
const CITY = [
  { lot: '42003-0016P00062000000', tract: '42003191600', name: 'belasco-1404' },
  { lot: '42003-0084N00213000000', tract: '42003070500', name: 'walnut-5731a' },
  { lot: '42003-0123J00082000000', tract: '42003110600', name: 'n-sheridan-1316' },
];

const overlay = (page: Page) => page.getByRole('dialog', { name: /Full-screen 3D view/ });

test.describe('trees for every Pittsburgh lot', () => {
  test.skip(!has, `no tree tiles at ${LOTS}/pittsburgh/trees`);

  for (const l of CITY)
    test(`${l.name}: place trees, quietly`, async ({ page }) => {
      test.setTimeout(360_000);
      mkdirSync(SHOTS, { recursive: true });
      const tiles: string[] = [];
      const bad: string[] = [];
      page.on('response', (r) => {
        const u = r.url();
        if (/\/trees\/\d+\/\d+\/\d+\.bin$/.test(u)) tiles.push(u);
        if (/\/(trees|renders)\//.test(u) && r.status() >= 400) bad.push(`${r.status()} ${u}`);
      });
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(`/#/?view=test&ut=detached_new&lot=${l.lot}&tract=${l.tract}`);
      await expect(page.locator('section[aria-label="Verdict"]').first()).toBeVisible();
      await page.locator('section[aria-label="Aerial and site view"]').first().scrollIntoViewIfNeeded();
      await page.getByRole('button', { name: 'Open full-screen 3D' }).click();
      const canvas = overlay(page).locator('[data-render-live] canvas').first();
      await expect(canvas).toBeVisible({ timeout: 90_000 });
      // the photo is in: no loading note and the photo's credit shown (the note can still be on its way at first)
      await expect
        .poll(async () => (await overlay(page).getByText('Loading the aerial photo').count()) === 0 && /Aerial PEMA|Esri/.test((await overlay(page).textContent()) ?? ''), {
          timeout: 240_000,
          intervals: [2000],
        })
        .toBe(true);
      await expect(canvas).not.toHaveAttribute('data-flying', '1', { timeout: 60_000 });
      await expect(overlay(page)).toContainText('Trees from land cover, positions approx.', { timeout: 30_000 });
      await page.waitForTimeout(3000);
      await page.screenshot({ path: resolve(SHOTS, `${l.name}.png`) });
      expect(tiles.length).toBeGreaterThan(0);
      expect(bad).toEqual([]);
    });
});
