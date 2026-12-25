// The Design Studio's simple shell, the default (app/src/tool/design/ui/SimpleStudio.tsx): the drawing full screen
// with the tool's cards over it. Opens a sample, switches the view (3D, Plan, Walk; inside and outside; photo and
// blue line), puts in a layout and a look and sees the cost follow, adds and deletes a piece from the Furniture step,
// goes to "All tools" and back, and checks the narrower layouts. The lot part needs the lot records and skips
// without them. The full shell's own checks are in design.spec.ts and design-qa.spec.ts.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { lotDataDir } from '../devData';
import { expect, test, type Page } from '@playwright/test';

const LOTS = lotDataDir();
const BEACON = { lot: '42003-0086N00208000000', tract: '42003141300' };
const hasLots = existsSync(resolve(LOTS, 'pittsburgh/detail', `${BEACON.tract}.json.gz`));

const studio = (page: Page) => page.locator('[data-design-studio]');
const planPane = (page: Page) => page.locator('[data-design-pane="plan"]');
const threePane = (page: Page) => page.locator('[data-design-pane="3d"]');
const steps = (page: Page) => page.locator('[data-design-steps]');
const summary = (page: Page) => page.locator('[data-design-summary]');
const items = async (page: Page) => Number(await studio(page).getAttribute('data-items'));
const view = (page: Page, name: string) => page.getByRole('radiogroup', { name: 'View' }).getByRole('radio', { name, exact: true });

/** A fresh visit (no saved designs, no remembered shell or folds), then the Garden studio sample. */
async function openSample(page: Page, id = 'garden-studio') {
  await page.goto('/#/design');
  await page.evaluate(() => {
    for (const k of Object.keys(localStorage)) if (k.startsWith('bh-design') || k.startsWith('bh.design.')) localStorage.removeItem(k);
    sessionStorage.clear();
  });
  await page.reload();
  const card = page.locator(`[data-sample="${id}"]`);
  await expect(card).toHaveAttribute('data-sample-ready', '');
  await card.click();
  await expect(studio(page)).toBeVisible();
  await expect(studio(page)).toHaveAttribute('data-shell', 'simple');
  await expect.poll(() => items(page)).toBeGreaterThan(10);
  await expect(page.locator('[data-three-waiting]')).toHaveCount(0);
}

test.describe('design studio, simple shell', () => {
  // Software WebGL keeps the main thread busy with the 3D view: give each check room.
  test.describe.configure({ timeout: 180_000 });
  test.beforeEach(async ({ page }) => page.setViewportSize({ width: 1440, height: 900 }));

  test('the start screen asks one thing, and the other ways in are folded away', async ({ page }) => {
    await page.goto('/#/design');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Design a backyard cottage.');
    await expect(page.locator('[data-sample]')).toHaveCount(8);
    const more = page.locator('[data-more-starts]');
    await expect(more).not.toHaveAttribute('open', /.*/);
    await expect(page.locator('[data-start-blank]')).toBeHidden();
    await more.locator('> summary').click();
    await expect(page.locator('[data-start-blank]')).toBeVisible();
    await expect(page.locator('[data-preset]')).toHaveCount(4);
  });

  test('opens on the 3D view with the steps and the summary, and none of the drafting tools', async ({ page }) => {
    await openSample(page);
    await expect(threePane(page)).toBeVisible();
    await expect(planPane(page)).toHaveCount(0);
    await expect(steps(page)).toBeVisible();
    await expect(summary(page)).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Design name' })).toHaveValue('Garden studio');
    await expect(steps(page).locator('[data-floor-area]')).toHaveText('384 sq ft');
    // The three steps, in order; Furniture starts folded.
    for (const title of ['1. Layout', '2. Look', '3. Furniture']) await expect(steps(page).getByRole('button', { name: title })).toBeVisible();
    await expect(steps(page).getByRole('button', { name: '3. Furniture' })).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('[data-design-catalog]')).toHaveCount(0);
    // The cost and the checks, answer first.
    await expect(summary(page).locator('[data-cost]')).toHaveText(/^\$\d/);
    await expect(summary(page).locator('[data-verdict]')).toBeVisible();
    // Nothing of the full shell: its top bar, inspector, status line, tools and menus.
    for (const sel of ['[data-design-topbar]', '[data-design-inspector]', '[data-design-status]', '[data-design-tips]']) await expect(page.locator(sel)).toHaveCount(0);
    for (const name of ['Draw walls', 'Measure']) await expect(page.getByRole('radio', { name })).toHaveCount(0);
    for (const name of ['Templates', 'AI furnish', 'Import', 'Export']) await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0);
    // The photo style by default, walls cut to see in.
    await expect(page.getByRole('radiogroup', { name: 'Style' }).getByRole('radio', { name: 'Photo' })).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByRole('radiogroup', { name: 'Show' }).getByRole('radio', { name: 'Inside' })).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('body')).not.toContainText('NaN');
  });

  test('3D, Plan and Walk are one view at a time; inside and outside, photo and blue line redraw the 3D view', async ({ page }) => {
    await openSample(page);
    await page.waitForTimeout(2500);
    const inside = await threePane(page).screenshot({ animations: 'disabled' });
    await page.getByRole('radiogroup', { name: 'Show' }).getByRole('radio', { name: 'Outside' }).click();
    await page.waitForTimeout(2500);
    const outside = await threePane(page).screenshot({ animations: 'disabled' });
    expect(outside.equals(inside)).toBe(false);
    await page.getByRole('radiogroup', { name: 'Style' }).getByRole('radio', { name: 'Blue line' }).click();
    await page.waitForTimeout(2500);
    expect((await threePane(page).screenshot({ animations: 'disabled' })).equals(outside)).toBe(false);

    await view(page, 'Plan').click();
    await expect(planPane(page)).toBeVisible();
    await expect(threePane(page)).toHaveCount(0);
    // The plan shows no 3D-only choices.
    await expect(page.getByRole('radiogroup', { name: 'Show' })).toHaveCount(0);
    await expect(page.getByRole('radiogroup', { name: 'Style' })).toHaveCount(0);
    // It keeps clear of both cards.
    const pane = (await planPane(page).boundingBox())!;
    const left = (await steps(page).boundingBox())!;
    const right = (await summary(page).boundingBox())!;
    expect(pane.x).toBeGreaterThanOrEqual(left.x + left.width);
    expect(pane.x + pane.width).toBeLessThanOrEqual(right.x);

    await view(page, 'Walk').click();
    await expect(threePane(page)).toBeVisible();
    await expect(view(page, 'Walk')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByRole('radiogroup', { name: 'Show' })).toHaveCount(0);
    // Esc leaves the walk for the turning 3D view (not the full shell's drawing camera), still one view.
    await page.keyboard.press('Escape');
    await expect(view(page, '3D')).toHaveAttribute('aria-checked', 'true');
    await expect(planPane(page)).toHaveCount(0);
  });

  test('a layout and a look go in with one click each, the cost follows, and undo takes them back', async ({ page }) => {
    await openSample(page);
    const before = await items(page);
    const cost0 = await summary(page).locator('[data-cost]').innerText();
    // Layouts that do not fit this size are there but off, with the reason.
    const layouts = steps(page).locator('[data-template]');
    await expect(layouts.first()).toBeVisible();
    expect(await layouts.count()).toBeGreaterThanOrEqual(3);
    const off = steps(page).locator('[data-template]:disabled').first();
    await expect(off).toHaveAttribute('title', /.+/);
    await steps(page).locator('[data-template]:enabled').filter({ hasText: '1 bedroom' }).click();
    await expect(page.locator('[data-design-toast]')).toContainText('1 bedroom layout in');
    await expect.poll(() => items(page)).not.toBe(before);
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect.poll(() => items(page)).toBe(before);

    // The look: six of them, one on at most (a sample may wear a mix of finishes: then none is). Brick costs more.
    await expect(steps(page).locator('[data-look]')).toHaveCount(6);
    const brick = steps(page).locator('[data-look="brick"]');
    await expect(brick).toHaveAttribute('aria-pressed', 'false');
    await brick.click();
    await expect(brick).toHaveAttribute('aria-pressed', 'true');
    await expect(steps(page).locator('[data-look][aria-pressed="true"]')).toHaveCount(1);
    await expect(summary(page).locator('[data-cost]')).not.toHaveText(cost0);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(brick).toHaveAttribute('aria-pressed', 'false');
    await expect(summary(page).locator('[data-cost]')).toHaveText(cost0);
    // A layout picked after a look keeps the look (it is laid out from the design as it is now).
    await brick.click();
    await expect(brick).toHaveAttribute('aria-pressed', 'true');
    await steps(page).locator('[data-template]:enabled').filter({ hasText: 'Studio' }).click();
    await expect(page.locator('[data-design-toast]')).toContainText('Studio layout in');
    await expect(brick).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('body')).not.toContainText('NaN');
  });

  test('the Furniture step places a piece; the bar under the drawing copies and deletes it', async ({ page }) => {
    await openSample(page);
    await view(page, 'Plan').click();
    await expect(planPane(page)).toBeVisible();
    const before = await items(page);
    await steps(page).getByRole('button', { name: '3. Furniture' }).click();
    await expect(page.locator('[data-design-catalog]')).toBeVisible();
    await page.getByRole('searchbox', { name: 'Search the catalog' }).fill('armchair');
    const tile = page.locator('[data-catalog-id]').first();
    await expect(tile).toHaveAttribute('aria-label', /armchair/i);
    await tile.click();
    await expect(tile).toHaveAttribute('aria-pressed', 'true');
    const box = (await planPane(page).boundingBox())!;
    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
    await expect.poll(() => items(page)).toBe(before + 1);
    const bar = page.locator('[data-selection-bar]');
    await expect(bar).toBeVisible();
    await expect(bar).toContainText(/armchair/i);
    await bar.getByRole('button', { name: 'Copy' }).click();
    await expect.poll(() => items(page)).toBe(before + 2);
    await bar.getByRole('button', { name: 'Delete' }).click();
    await expect.poll(() => items(page)).toBe(before + 1);
    await expect(bar).toHaveCount(0);
    // The drafting keys are off here: W picks no wall tool, 3 opens no split view.
    await page.keyboard.press('w');
    await page.keyboard.press('3');
    await expect(planPane(page)).toBeVisible();
    await expect(threePane(page)).toHaveCount(0);
    // (the studio's store as the page loaded it: the dev server may serve it with a ?t= stamp)
    const tool = await page.evaluate(async () => {
      const url = performance.getEntriesByType('resource').map((e) => e.name).filter((u) => /\/src\/tool\/design\/store\.ts/.test(u)).pop() ?? '/src/tool/design/store.ts';
      const { useDesign } = await import(/* @vite-ignore */ url);
      return useDesign.getState().tool as string;
    });
    expect(tool).toBe('select');
  });

  test('"All tools" opens the full shell and "Simple" comes back; the choice is kept', async ({ page }) => {
    await openSample(page);
    // A change, saved, so a reload has a design to come back to.
    await steps(page).locator('[data-look="sage"]').click();
    await expect(steps(page).locator('[data-save-state]')).toHaveAttribute('data-save-state', 'saved');
    await page.locator('[data-shell-full]').click();
    await expect(studio(page)).toHaveAttribute('data-shell', 'full');
    await expect(page.locator('[data-design-topbar]')).toBeVisible();
    await expect(page.getByRole('radio', { name: 'Draw walls' })).toBeVisible();
    await expect(steps(page)).toHaveCount(0);
    // Kept across a reload (the page reopens the design that was open).
    await page.reload();
    await expect(studio(page)).toHaveAttribute('data-shell', 'full');
    await page.locator('[data-shell-simple]').click();
    await expect(studio(page)).toHaveAttribute('data-shell', 'simple');
    await expect(steps(page)).toBeVisible();
    await expect(planPane(page).or(threePane(page))).toHaveCount(1);
    await page.reload();
    await expect(studio(page)).toHaveAttribute('data-shell', 'simple');
  });

  test('a narrower window puts the cost and the checks in the left card; a phone keeps its own plain layout', async ({ page }) => {
    await page.setViewportSize({ width: 1000, height: 760 });
    await openSample(page);
    await expect(summary(page)).toHaveCount(0);
    await expect(steps(page).locator('[data-summary]')).toBeVisible();
    await expect(steps(page).locator('[data-cost]')).toHaveText(/^\$\d/);
    // The view choices sit under the actions row, not on top of it.
    const bar = (await page.locator('[data-design-viewbar]').boundingBox())!;
    const actions = (await page.locator('[data-design-actions]').boundingBox())!;
    expect(bar.y).toBeGreaterThanOrEqual(actions.y + actions.height);

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(studio(page)).toHaveAttribute('data-shell', 'full');
    await expect(steps(page)).toHaveCount(0);
    await expect(planPane(page)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add' })).toBeVisible();
  });
});

test.describe('design studio, simple shell from a lot', () => {
  test.describe.configure({ timeout: 240_000 });
  test.skip(!hasLots, 'needs the lot records');

  test('"Design inside" opens the simple shell with the lot\'s answer in the summary', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/#/design');
    await page.evaluate(() => {
      for (const k of Object.keys(localStorage)) if (k.startsWith('bh-design') || k.startsWith('bh.design.')) localStorage.removeItem(k);
      sessionStorage.clear();
    });
    await page.goto(`/#/?view=test&ut=detached_new&lot=${BEACON.lot}&tract=${BEACON.tract}`);
    await page.locator('[data-design-entry="site"]').click();
    await expect(page.getByRole('dialog', { name: 'Design studio' })).toBeVisible();
    await expect(studio(page)).toHaveAttribute('data-shell', 'simple');
    await expect(page.getByRole('textbox', { name: 'Design name' })).toHaveValue(/Beacon/i);
    await expect(steps(page)).toContainText(/Beacon/i);
    await expect(summary(page).locator('[data-lot-fit]')).toBeVisible();
    await expect(summary(page).locator('[data-cost]')).toHaveText(/^\$\d/);
    await expect(page.locator('body')).not.toContainText('NaN');
    await page.getByRole('button', { name: 'Close the design studio' }).click();
    await expect(studio(page)).toHaveCount(0);
    await expect(page.locator('[data-design-entry="site"]')).toBeFocused();
  });
});
