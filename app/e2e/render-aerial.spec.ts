// The full-screen 3D view's aerial photo when PASDA (PEMA) is down, flaky or fine (render/aerialPolicy.ts): the
// scene is usable within seconds, each ground ring is one source (never PEMA and Esri mixed), and the credits name
// only what is shown. Screenshots of Beacon go to test-results/render-compare/aerial/ for a look by eye.
import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { lotDataDir } from '../devData';
import { expect, test, type Page } from '@playwright/test';

const LOTS = lotDataDir();
const BEACON = { lot: '42003-0086N00208000000', tract: '42003141300' }; // 5459 Beacon St
const has = existsSync(resolve(LOTS, 'pittsburgh/detail', `${BEACON.tract}.json.gz`));
const SHOTS = resolve(process.cwd(), 'test-results/render-compare/aerial');
const PASDA = '**/imagery.pasda.psu.edu/**';

type Ring = { source: 'pema' | 'fallback'; tiles: number; missing: number; pemaFailed: number; adjust: string | null };
const overlay = (page: Page) => page.getByRole('dialog', { name: /Full-screen 3D view/ });

async function openFull(page: Page): Promise<number> {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/#/?view=test&ut=detached_new&lot=${BEACON.lot}&tract=${BEACON.tract}`);
  await expect(page.locator('section[aria-label="Verdict"]').first()).toBeVisible();
  await page.locator('section[aria-label="Aerial and site view"]').first().scrollIntoViewIfNeeded();
  await page.getByRole('button', { name: 'Open full-screen 3D' }).click();
  await expect(overlay(page).locator('[data-render-live] canvas').first()).toBeVisible({ timeout: 60_000 });
  const t0 = Date.now();
  await expect(overlay(page).getByText('Loading the aerial photo')).toHaveCount(0, { timeout: 60_000 });
  return Date.now() - t0;
}

/** Both rings' final source (window.__bhAerial, set by ground.ts stitchAerial). */
async function rings(page: Page): Promise<{ z17: Ring; z20: Ring }> {
  await expect.poll(() => page.evaluate(() => Object.keys((window as { __bhAerial?: object }).__bhAerial ?? {}).length), { timeout: 40_000 }).toBe(2);
  return page.evaluate(() => (window as unknown as { __bhAerial: { z17: Ring; z20: Ring } }).__bhAerial);
}

const credits = (page: Page) => overlay(page).locator('div.text-right').first().innerText();

async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.waitForTimeout(3000);
  await page.screenshot({ path: resolve(SHOTS, name) });
}

test.describe('3D view aerial photo policy', () => {
  test.skip(!has, `no lot records at ${LOTS}`);
  test.setTimeout(180_000);

  test('PASDA down: usable within seconds, both rings Esri, credits say so', async ({ page }) => {
    await page.route(PASDA, (r) => r.abort());
    const waited = await openFull(page);
    const r = await rings(page);
    console.log('PASDA blocked: photo after', waited, 'ms', JSON.stringify(r));
    expect(r.z17.source).toBe('fallback');
    expect(r.z20.source).toBe('fallback');
    expect(r.z20.adjust).toBe('fixed');
    await expect.poll(() => credits(page)).toContain('Esri');
    expect(await credits(page)).not.toContain('PEMA');
    expect(await credits(page)).toContain('colour adjusted');
    // Seconds on a real GPU; the headless software renderer on a busy machine is much slower, so a loose bound.
    expect(waited).toBeLessThan(40_000);
    await shot(page, 'beacon-pasda-blocked.png');
  });

  test('PASDA flaky: no ring mixes sources, and the credits match the rings', async ({ page }) => {
    // About one tile in nine fails every time (its retries too): under the limit, so the rings should stay PEMA
    // with the gaps filled from PEMA's parent tiles (unless the live server drops more on top).
    await page.route(PASDA, (r) => {
      const m = r.request().url().match(/tile\/(\d+)\/(\d+)\/(\d+)/);
      return m && (Number(m[2]) * 3 + Number(m[3]) * 7) % 9 === 0 ? r.abort() : r.fallback();
    });
    await openFull(page);
    const r = await rings(page);
    console.log('PASDA flaky:', JSON.stringify(r));
    const text = await credits(page);
    const used = new Set([r.z17.source, r.z20.source]);
    expect(text.includes('PEMA')).toBe(used.has('pema'));
    expect(text.includes('Esri')).toBe(used.has('fallback'));
    for (const ring of [r.z17, r.z20]) if (ring.source === 'pema') expect(ring.pemaFailed / ring.tiles).toBeLessThanOrEqual(0.15);
  });

  test('PASDA up: screenshot, credits match the rings', async ({ page }) => {
    await openFull(page);
    const r = await rings(page);
    const text = await credits(page);
    expect(text.includes('PEMA')).toBe(r.z17.source === 'pema' || r.z20.source === 'pema');
    expect(text.includes('Esri')).toBe(r.z17.source === 'fallback' || r.z20.source === 'fallback');
    console.log('PASDA up:', JSON.stringify(r));
    await shot(page, 'beacon-pasda-live.png');
  });
});
