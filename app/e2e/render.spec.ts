// The full-screen 3D view (tool/render/RenderOverlay.tsx): the site view's Expand button opens it, the three.js
// canvas draws the lot (not a blank canvas), Esc closes it and the focus goes back to Expand, and the Rendered tab
// only shows for a lot with a Blender still. Screenshots of the three showcase lots go to
// test-results/render-compare/phase2c/ for a look by eye. Needs the lot records; skips when they are not there.
import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { lotDataDir } from '../devData';
import { expect, test, type Page } from '@playwright/test';

const LOTS = lotDataDir();
const BEACON = { lot: '42003-0086N00208000000', tract: '42003141300', name: 'beacon' }; // 5459 Beacon St
const STEEP = { lot: '42003-0116K00029000000', tract: '42003260700', name: 'venture-steep' }; // 405 Venture St
const ALICE = { lot: '42003-0033F00236000000', tract: '42003300100', name: 'alice' }; // 305 Alice St
const has = existsSync(resolve(LOTS, 'pittsburgh/detail', `${BEACON.tract}.json.gz`));
const SHOTS = resolve(process.cwd(), 'test-results/render-compare/phase2c');

const expand = (page: Page) => page.getByRole('button', { name: 'Open full-screen 3D' });
const overlay = (page: Page) => page.getByRole('dialog', { name: /Full-screen 3D view/ });

async function open(page: Page, l: { lot: string; tract: string }) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/#/?view=test&ut=detached_new&lot=${l.lot}&tract=${l.tract}`);
  await expect(page.locator('section[aria-label="Verdict"]').first()).toBeVisible();
  await page.locator('section[aria-label="Aerial and site view"]').first().scrollIntoViewIfNeeded();
}

/** How many distinct colours (in 4-bit steps) a screenshot of the canvas holds: a blank canvas has one or two. */
async function colours(page: Page): Promise<number> {
  const png = await overlay(page).locator('canvas').first().screenshot();
  return page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = 160;
    c.height = 100;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0, 160, 100);
    const d = ctx.getImageData(0, 0, 160, 100).data;
    const seen = new Set<number>();
    for (let i = 0; i < d.length; i += 4) seen.add(((d[i] >> 4) << 8) | ((d[i + 1] >> 4) << 4) | (d[i + 2] >> 4));
    return seen.size;
  }, png.toString('base64'));
}

/** Wait until the scene has its photo and has drawn it. */
async function settled(page: Page) {
  await expect(overlay(page).locator('[data-render-live] canvas').first()).toBeVisible({ timeout: 60_000 });
  await expect(overlay(page).getByText('Loading the aerial photo')).toHaveCount(0, { timeout: 90_000 });
  await expect.poll(() => colours(page), { timeout: 90_000, intervals: [2000] }).toBeGreaterThan(40);
}

test.describe('full-screen 3D view', () => {
  test.skip(!has, `no lot records at ${LOTS}`);

  test('Expand opens it, the canvas draws, Esc closes it and focus returns to Expand', async ({ page }) => {
    await open(page, BEACON);
    await expand(page).click();
    await expect(overlay(page)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Close full-screen 3D' })).toBeFocused();
    await settled(page);
    // The size and the fit come from the tested unit.
    await expect(overlay(page)).toContainText(/\d+(\.\d+)? × \d+(\.\d+)? ft/);
    await expect(overlay(page)).toContainText(/Fits here|Does not fit here/);
    await page.keyboard.press('Escape');
    await expect(overlay(page)).toHaveCount(0);
    await expect(expand(page)).toBeFocused();
  });

  test('the close button closes it; no Rendered tab for a lot without a still', async ({ page }) => {
    await page.route('**/renders/**', (r) => r.fulfill({ status: 404, body: '' }));
    await open(page, ALICE);
    await expand(page).click();
    await expect(overlay(page)).toBeVisible();
    await expect(overlay(page).getByRole('radio', { name: 'Rendered' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Close full-screen 3D' }).click();
    await expect(overlay(page)).toHaveCount(0);
  });

  test('a lot whose still is listed in renders/index.json gets the Rendered tab', async ({ page }) => {
    test.skip(!existsSync(resolve(LOTS, 'pittsburgh/renders/index.json')), 'no stills index');
    await open(page, ALICE);
    await expand(page).click();
    const rendered = overlay(page).getByRole('radio', { name: 'Rendered' });
    await expect(rendered).toBeVisible();
    await rendered.click();
    await expect(overlay(page).getByRole('img', { name: /Rendered view of/ })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(overlay(page)).toHaveCount(0);
  });

  test('screenshots of the showcase lots', async ({ page }) => {
    test.setTimeout(420_000);
    mkdirSync(SHOTS, { recursive: true });
    for (const l of [BEACON, STEEP, ALICE]) {
      await open(page, l);
      await expand(page).click();
      await settled(page);
      await page.waitForTimeout(2500);
      await page.screenshot({ path: resolve(SHOTS, `${l.name}.png`) });
      await page.keyboard.press('Escape');
      await expect(overlay(page)).toHaveCount(0);
    }
  });
});
