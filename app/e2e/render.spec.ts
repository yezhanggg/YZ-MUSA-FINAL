// The full-screen 3D view (tool/render/RenderOverlay.tsx): the site view's Expand button opens it, the three.js
// canvas draws the lot (not a blank canvas), Esc closes it and the focus goes back to Expand, and the Rendered tab
// only shows for a lot with a Blender still. Screenshots of the three showcase lots go to
// test-results/render-compare/phase2c/ for a look by eye. Needs the lot records; skips when they are not there.
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { lotDataDir } from '../devData';
import { expect, test, type Page } from '@playwright/test';

const LOTS = lotDataDir();
const BEACON = { lot: '42003-0086N00208000000', tract: '42003141300', name: 'beacon', address: '5459 Beacon St' };
const STEEP = { lot: '42003-0116K00029000000', tract: '42003260700', name: 'venture-steep', address: '405 Venture St' };
const ALICE = { lot: '42003-0033F00236000000', tract: '42003300100', name: 'alice', address: '305 Alice St' };
const has = existsSync(resolve(LOTS, 'pittsburgh/detail', `${BEACON.tract}.json.gz`));
const SHOTS = resolve(process.cwd(), 'test-results/render-compare/phase2c');
const EXTRAS = resolve(process.cwd(), 'test-results/render-compare/extras');

const expand = (page: Page) => page.getByRole('button', { name: 'Open full-screen 3D' });
const overlay = (page: Page) => page.getByRole('dialog', { name: /Full-screen 3D view/ });

async function open(page: Page, l: { lot: string; tract: string; address: string }) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/#/?view=test&ut=detached_new&lot=${l.lot}&tract=${l.tract}`);
  // A second lot in the same page is a hash change: wait for this lot's results, not the last lot's verdict.
  await expect(page.getByRole('complementary', { name: 'Ask and report' }).getByRole('heading', { level: 2 })).toHaveText(l.address, { timeout: 60_000 });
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
    // Save in the Rendered tab downloads the still with the caption.
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), overlay(page).getByRole('button', { name: 'Save image' }).click()]);
    expect(dl.suggestedFilename()).toMatch(/alice.*-3d\.png$/);
    mkdirSync(EXTRAS, { recursive: true });
    await dl.saveAs(resolve(EXTRAS, 'saved-alice-rendered-3d.png'));
    // T goes back to Live.
    await page.keyboard.press('t');
    await expect(overlay(page).locator('[data-render-live]')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(overlay(page)).toHaveCount(0);
  });

  test('measurements: the toggle draws them and lists the panel numbers; keys M and ?', async ({ page }) => {
    test.setTimeout(300_000);
    await open(page, BEACON);
    // The panel's own Distance from the house number.
    await expand(page).click();
    await settled(page);
    const toggle = overlay(page).getByRole('button', { name: 'Show measurements' });
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await expect(overlay(page).locator('[data-measurements]')).toHaveCount(0);
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    const card = overlay(page).locator('[data-measurements]');
    await expect(card).toBeVisible();
    await expect(card).toContainText(/Nearest .*lot line\s*\d+\.\d ft/);
    await expect(card).toContainText(/Main house\s*(\d+\.\d ft|touching)/);
    await expect(card).toContainText(/Ridge\s*\d+(\.\d)? ft/);
    mkdirSync(EXTRAS, { recursive: true });
    await page.waitForTimeout(1500);
    await page.screenshot({ path: resolve(EXTRAS, 'beacon-measurements.png') });
    // M turns them off, ? lists the keys, Esc closes the list first and then the view.
    await page.keyboard.press('m');
    await expect(card).toHaveCount(0);
    await page.keyboard.press('?');
    await expect(overlay(page).getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(overlay(page).getByRole('dialog', { name: 'Keyboard shortcuts' })).toHaveCount(0);
    await expect(overlay(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(overlay(page)).toHaveCount(0);
    await expect(expand(page)).toBeFocused();
  });

  test('Save image downloads <address>-3d.png, larger than the screen, with the caption', async ({ page }) => {
    test.setTimeout(300_000);
    await open(page, BEACON);
    await expand(page).click();
    await settled(page);
    await overlay(page).getByRole('button', { name: 'Show measurements' }).click();
    await page.waitForTimeout(800);
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), overlay(page).getByRole('button', { name: 'Save image' }).click()]);
    expect(dl.suggestedFilename()).toMatch(/^[a-z0-9-]+-3d\.png$/);
    expect(dl.suggestedFilename()).toContain('beacon');
    mkdirSync(EXTRAS, { recursive: true });
    const saved = resolve(EXTRAS, 'saved-beacon-3d.png');
    await dl.saveAs(saved);
    // At least 2400 px wide (twice the canvas, capped).
    const size = await page.evaluate(async (url) => {
      const img = new Image();
      img.src = url;
      await img.decode();
      return { w: img.naturalWidth, h: img.naturalHeight };
    }, `data:image/png;base64,${readFileSync(saved).toString('base64')}`);
    expect(size.w).toBeGreaterThanOrEqual(2400);
    await expect(overlay(page).getByText(/Saved .*-3d\.png/)).toBeVisible();
    // S saves too.
    const [dl2] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), page.keyboard.press('s')]);
    expect(dl2.suggestedFilename()).toBe(dl.suggestedFilename());
    await page.keyboard.press('Escape');
    await expect(overlay(page)).toHaveCount(0);
    await expect(expand(page)).toBeFocused();
  });

  test('the opening fly-in: a frame mid-way, then it lands; input stops it', async ({ page }) => {
    test.setTimeout(300_000);
    // Slowed down so a frame mid-way can be caught here (software WebGL draws a frame in about a second).
    await page.addInitScript(() => Object.assign(window, { __bhFlySeconds: 40, __bhFlyWaitMs: 600_000 }));
    await open(page, STEEP);
    await expand(page).click();
    const canvas = overlay(page).locator('[data-render-live] canvas').first();
    await expect(canvas).toBeVisible({ timeout: 60_000 });
    // The camera waits high up for the photo, then flies down (data-flying while it moves).
    await expect(canvas).toHaveAttribute('data-flying', '1', { timeout: 90_000 });
    await expect(overlay(page).getByText('Loading the aerial photo')).toHaveCount(0, { timeout: 120_000 });
    await page.waitForTimeout(12_000);
    mkdirSync(EXTRAS, { recursive: true });
    await page.screenshot({ path: resolve(EXTRAS, 'venture-fly-in-mid.png') });
    // A drag stops it where it is.
    const box = (await canvas.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.up();
    await expect(canvas).not.toHaveAttribute('data-flying', '1', { timeout: 30_000 });
    await page.keyboard.press('Escape');
    await expect(overlay(page)).toHaveCount(0);
  });

  test('reduced motion: no fly-in', async ({ page }) => {
    test.setTimeout(300_000);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await open(page, ALICE);
    await expand(page).click();
    await settled(page);
    await expect(overlay(page).locator('[data-render-live] canvas').first()).not.toHaveAttribute('data-flying', '1');
    await page.keyboard.press('Escape');
  });

  test('screenshots of the showcase lots', async ({ page }) => {
    // Three lots, each with its photo and three.js scene: 6.8 min in a --workers=1 run (Dec 16, 2026), so 7 min was
    // too tight on a loaded machine.
    test.setTimeout(600_000);
    mkdirSync(SHOTS, { recursive: true });
    for (const l of [BEACON, STEEP, ALICE]) {
      await open(page, l);
      // The click can land while the hash change still swaps the lot in (the overlay closes when the lot changes,
      // RenderMount): click again until the dialog is there.
      await expect(async () => {
        if (!(await overlay(page).count())) await expand(page).click();
        await expect(overlay(page)).toBeVisible({ timeout: 5_000 });
      }).toPass({ timeout: 60_000 });
      await settled(page);
      await page.waitForTimeout(2500);
      await page.screenshot({ path: resolve(SHOTS, `${l.name}.png`) });
      await page.keyboard.press('Escape');
      await expect(overlay(page)).toHaveCount(0);
    }
  });
});
