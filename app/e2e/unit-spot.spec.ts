// The site view's unit box keeps clear of the buildings, and a size with no spot is an honest miss (verdict.ts
// missRing, testState.ts siteData): 1404 Belasco Ave fits (the spot keeps clear of the house next door, which reaches
// over the lot line); 1316 N Sheridan Ave has no spot for a 20 x 30 ft cottage, so the badge says so instead of
// "Does not fit here" over a box on the house. Skips when the lot records are not there.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { lotDataDir } from '../devData';
import { expect, test, type Page } from '@playwright/test';

const LOTS = lotDataDir();
const BELASCO = { lot: '42003-0016P00062000000', tract: '42003191600' };
const SHERIDAN = { lot: '42003-0123J00082000000', tract: '42003110600' };
const has = [BELASCO, SHERIDAN].every((l) => existsSync(resolve(LOTS, 'pittsburgh/detail', `${l.tract}.json.gz`)));

const verdict = (page: Page) => page.locator('section[aria-label="Verdict"]').first();
const siteSection = (page: Page) => page.locator('section[aria-label="Aerial and site view"]').first();

async function open(page: Page, l: { lot: string; tract: string }) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/#/?view=test&ut=detached_new&lot=${l.lot}&tract=${l.tract}`);
  await expect(verdict(page)).toBeVisible();
  await siteSection(page).scrollIntoViewIfNeeded();
}

test.describe('the unit box in the site view', () => {
  test.skip(!has, `no lot records at ${LOTS}`);

  test('a lot where it fits shows the spot as a fit', async ({ page }) => {
    await open(page, BELASCO);
    await expect(siteSection(page).locator('[data-unit-badge]')).toHaveAttribute('data-unit-badge', 'fit');
    await expect(siteSection(page)).toContainText('Fits here');
  });

  test('a size with no spot is shown as a miss, not as a spot', async ({ page }) => {
    await open(page, SHERIDAN);
    await expect(siteSection(page).locator('[data-unit-badge]')).toHaveAttribute('data-unit-badge', 'no-spot');
    await expect(siteSection(page)).toContainText('No spot on this lot fits this size');
    await expect(siteSection(page)).not.toContainText('Fits here');
  });
});
