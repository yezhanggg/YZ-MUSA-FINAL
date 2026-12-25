// Design Studio integration checks across lanes (plan, 3D, rules, shell, persistence): the things that break when
// two lanes disagree on a contract. Reads the studio's own store in the page to compare views with the document.
// The lot part needs the lot records and skips when they are not there.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { lotDataDir } from '../devData';
import { expect, test, type Page } from '@playwright/test';


// These checks drive the full shell ("All tools"); the simple shell, the default, has its own in design-simple.spec.ts.
// Set before every page loads (a second tab too), so it survives the storage wipes below.
test.beforeEach(async ({ context }) => {
  await context.addInitScript(() => {
    try {
      localStorage.setItem('bh-design-ui:mode', 'full');
    } catch {
      /* no storage: the test will say so */
    }
  });
});

const LOTS = lotDataDir();
const BEACON = { lot: '42003-0086N00208000000', tract: '42003141300' };
const hasLots = existsSync(resolve(LOTS, 'pittsburgh/detail', `${BEACON.tract}.json.gz`));

const studio = (page: Page) => page.locator('[data-design-studio]');
const planPane = (page: Page) => page.locator('[data-design-pane="plan"]');

interface Snap { items: { id: string; type: string; x: number; y: number }[]; walls: number; openings: number; w: number; d: number; name: string }

/** The studio's store, as the page loaded it (the dev server may serve it with a ?t= stamp). */
const snap = (page: Page): Promise<Snap> =>
  page.evaluate(async () => {
    const url = performance.getEntriesByType('resource').map((e) => e.name).filter((u) => /\/src\/tool\/design\/store\.ts/.test(u)).pop() ?? '/src/tool/design/store.ts';
    const { useDesign } = await import(/* @vite-ignore */ url);
    const d = useDesign.getState().doc;
    return { items: d.items.map((i: { id: string; type: string; pos: { x: number; y: number } }) => ({ id: i.id, type: i.type, x: i.pos.x, y: i.pos.y })), walls: d.walls.length, openings: d.openings.length, w: d.footprint.w, d: d.footprint.d, name: d.name };
  });

/** Screen point of a plan point in a view, found through the view's picker (works for plan and 3D). */
const toScreen = (page: Page, view: 'plan' | '3d', pt: { x: number; y: number }) =>
  page.evaluate(
    async ({ view, pt }) => {
      const url = performance.getEntriesByType('resource').map((e) => e.name).filter((u) => /\/src\/tool\/design\/store\.ts/.test(u)).pop() ?? '/src/tool/design/store.ts';
      const { useDesign } = await import(/* @vite-ignore */ url);
      const pk = useDesign.getState().pickers[view];
      const pane = document.querySelector(`[data-design-pane="${view}"]`);
      if (!pk || !pane) return null;
      const r = pane.getBoundingClientRect();
      let best: { x: number; y: number; d: number } | null = null;
      const test = (x: number, y: number) => {
        const q = pk.screenToPlan(x, y);
        if (!q) return;
        const d = Math.hypot(q.x - pt.x, q.y - pt.y);
        if (!best || d < best.d) best = { x, y, d };
      };
      for (let i = 0; i <= 40; i++) for (let j = 0; j <= 40; j++) test(r.left + (r.width * i) / 40, r.top + (r.height * j) / 40);
      let step = Math.max(r.width, r.height) / 40;
      while (best && step > 0.5) {
        const b: { x: number; y: number; d: number } = best;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) test(b.x + dx * step, b.y + dy * step);
        if (best === b) step /= 2;
      }
      return best as { x: number; y: number; d: number } | null;
    },
    { view, pt },
  );

async function openTemplate(page: Page, layout: string) {
  await page.goto('/#/design');
  await page.evaluate(() => {
    for (const k of Object.keys(localStorage)) if (k.startsWith('bh-design')) localStorage.removeItem(k);
  });
  await page.reload();
  await page.locator('[data-more-starts] > summary').click();
  await page.locator('[data-preset="One-bed"]').click();
  await expect(studio(page)).toBeVisible();
  await page.getByRole('button', { name: 'Templates', exact: true }).click();
  await page.locator('[data-design-popover] ul[aria-label="Layouts"] button').filter({ hasText: layout }).first().click();
  await expect.poll(async () => (await snap(page)).items.length).toBeGreaterThan(5);
}

test.describe('design studio, integration', () => {
  // Software WebGL (SwiftShader) keeps the main thread busy with the 3D view: give each check room.
  test.describe.configure({ timeout: 300_000 });
  test.beforeEach(async ({ page }) => page.setViewportSize({ width: 1440, height: 900 }));

  test('every template lays out walls, openings and pieces with finite numbers', async ({ page }) => {
    await openTemplate(page, '1 bedroom');
    for (const layout of ['Studio', '1 bedroom', '2 bedrooms', 'Accessible 1 bedroom']) {
      const menu = page.getByRole('button', { name: 'Templates', exact: true });
      await menu.click();
      const row = page.locator('[data-design-popover] ul[aria-label="Layouts"] button').filter({ hasText: layout }).first();
      if (await row.isDisabled()) {
        await menu.click(); // shut the menu again
        await expect(page.locator('[data-design-popover]')).toHaveCount(0);
        continue;
      }
      await row.click();
      // Picking a layout shuts the menu by itself. (No Esc here: with nothing to step back from, two Esc presses
      // within two seconds close the studio, so a fast machine closed it on the second layout.)
      await expect(page.locator('[data-design-popover]')).toHaveCount(0);
      const s = await snap(page);
      expect(s.walls, layout).toBeGreaterThan(4);
      expect(s.openings, layout).toBeGreaterThan(1);
      for (const i of s.items) expect(Number.isFinite(i.x) && Number.isFinite(i.y), `${layout} ${i.type}`).toBe(true);
    }
  });

  test('a plan drag moves the piece with the cursor, and the 3D view puts it in the same place', async ({ page }) => {
    await openTemplate(page, '1 bedroom');
    const s0 = await snap(page);
    const bed = s0.items.find((i) => i.type.startsWith('bed.')) ?? s0.items[0];
    const a = await toScreen(page, 'plan', bed);
    expect(a && a.d).toBeLessThan(0.05);
    await page.mouse.move(a!.x, a!.y);
    await page.mouse.down();
    await page.mouse.move(a!.x - 40, a!.y - 20, { steps: 8 });
    await page.mouse.up();
    const moved = (await snap(page)).items.find((i) => i.id === bed.id)!;
    expect(Math.hypot(moved.x - bed.x, moved.y - bed.y)).toBeGreaterThan(0.1);
    if ((await page.locator('[data-design-pane="3d"] canvas').count()) === 0) return;
    // The 3D view's floor point under the piece maps back to the same plan point.
    const b = await toScreen(page, '3d', moved);
    expect(b && b.d).toBeLessThan(0.05);
  });

  test('undo x10 then redo x10 gives back the same design', async ({ page }) => {
    await openTemplate(page, '2 bedrooms');
    const s0 = await snap(page);
    await page.locator('[data-design-status]').click();
    const t = await page.locator('[data-catalog-id]').first();
    const box = (await planPane(page).boundingBox())!;
    for (let i = 0; i < 4; i++) await t.dragTo(planPane(page), { targetPosition: { x: box.width * (0.4 + i * 0.05), y: box.height * 0.5 } });
    const s1 = await snap(page);
    expect(s1.items.length).toBe(s0.items.length + 4);
    for (let i = 0; i < 10; i++) await page.keyboard.press('ControlOrMeta+z');
    for (let i = 0; i < 10; i++) await page.keyboard.press('ControlOrMeta+Shift+z');
    const s2 = await snap(page);
    expect(s2.items.map((i) => i.id).sort()).toEqual(s1.items.map((i) => i.id).sort());
  });

  test('a share link opens the same design in a new tab', async ({ page, context }) => {
    await openTemplate(page, '1 bedroom');
    const s0 = await snap(page);
    await page.getByRole('button', { name: 'Export', exact: true }).click();
    await page.locator('[data-design-popover] button').filter({ hasText: /share|link/i }).first().click();
    const link = await page.getByRole('textbox', { name: 'Share link' }).inputValue();
    expect(link).toContain('#/design');
    const p2 = await context.newPage();
    await p2.goto(link);
    await expect(studio(p2)).toBeVisible();
    const s2 = await snap(p2);
    expect([s2.items.length, s2.walls, s2.openings]).toEqual([s0.items.length, s0.walls, s0.openings]);
  });

  test('"Design inside" from a tested lot opens a real, finite cottage sized to the lot', async ({ page }) => {
    test.skip(!hasLots, 'lot records not on this machine');
    await page.goto(`/#/?view=test&ut=detached_new&lot=${BEACON.lot}&tract=${BEACON.tract}`);
    await page.evaluate(() => {
      for (const k of Object.keys(localStorage)) if (k.startsWith('bh-design')) localStorage.removeItem(k);
    });
    await page.reload();
    const btn = page.getByRole('button', { name: /Design inside/i }).first();
    await btn.click({ timeout: 60_000 });
    await expect(studio(page)).toBeVisible();
    const s = await snap(page);
    expect(Number.isFinite(s.w) && s.w > 3).toBe(true);
    expect(Number.isFinite(s.d) && s.d > 3).toBe(true);
    await expect(page.locator('[data-design-inspector]')).not.toContainText('NaN');
    await expect(page.locator('[data-design-status]')).not.toContainText('NaN');
  });
});
