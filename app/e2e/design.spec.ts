// The Design Studio (app/src/tool/design): the standalone page #/design and the "Design inside" entry from a tested
// lot. Places a piece by click-to-place and sees it in the plan and the 3D view, undoes it, switches Blueprint /
// Photo, drags a piece in, checks the keys, the phone layout, and opening from a showcase lot (5459 Beacon St).
// The lot part needs the lot records and skips when they are not there. The 3D checks skip while the 3D view is
// not there yet (its lane shows "coming soon").
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { lotDataDir } from '../devData';
import { expect, test, type Locator, type Page } from '@playwright/test';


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
const threePane = (page: Page) => page.locator('[data-design-pane="3d"]');
const items = async (page: Page) => Number(await studio(page).getAttribute('data-items'));

async function openBlank(page: Page) {
  await page.goto('/#/design');
  await page.evaluate(() => {
    for (const k of Object.keys(localStorage)) if (k.startsWith('bh-design:') || k.startsWith('bh.design.')) localStorage.removeItem(k);
    sessionStorage.clear();
  });
  await page.reload();
  // The size card's "start" makes an empty box (the preset cards open furnished layouts).
  await page.locator('[data-more-starts] > summary').click();
  await page.locator('[data-start-blank]').click();
  await expect(studio(page)).toBeVisible();
  await expect(planPane(page)).toBeVisible();
  await expect.poll(() => items(page)).toBe(0);
  // The 3D view starts once the plan is up (it waits for an idle moment beside the plan).
  await expect(page.locator('[data-three-waiting]')).toHaveCount(0);
}

/** A catalog tile by search (the catalog lane's ids may differ from the starter set's; the name is what counts). */
async function tile(page: Page, search: string): Promise<Locator> {
  await page.getByRole('searchbox', { name: 'Search the catalog' }).fill(search);
  const t = page.locator('[data-catalog-id]').first();
  // The list filters a beat after typing: wait until the first tile is the thing searched for.
  await expect(t).toHaveAttribute('aria-label', new RegExp(search.split(' ')[0], 'i'));
  return t;
}

/** Esc steps back (menus, the selection, the tool) and, with nothing left, closes on the second press (one says so). */
async function escClose(page: Page) {
  for (let i = 0; i < 4 && (await studio(page).count()); i++) await page.keyboard.press('Escape');
  await expect(studio(page)).toHaveCount(0);
}

/** A screenshot of a pane, as bytes (to see that the drawing changed). */
const shot = (l: Locator) => l.screenshot({ animations: 'disabled' });

test.describe('design studio, standalone', () => {
  test.beforeEach(async ({ page }) => page.setViewportSize({ width: 1440, height: 900 }));

  test('start screen opens a blank cottage with the plan, the 3D slot, catalog, inspector and status', async ({ page }) => {
    await openBlank(page);
    await expect(page.getByRole('textbox', { name: 'Design name' })).toHaveValue('My cottage');
    await expect(threePane(page)).toBeVisible();
    await expect(page.locator('[data-design-catalog]')).toBeVisible();
    await expect(page.locator('[data-design-inspector]')).toContainText('Footprint');
    await expect(page.locator('[data-floor-area]')).toHaveText('480 sq ft');
    expect(await items(page)).toBe(0);
  });

  test('start from a sample: cards with plan thumbnails open a furnished copy; the accessible one turns its checks on', async ({ page }) => {
    await page.goto('/#/design');
    await page.evaluate(() => sessionStorage.clear());
    await page.reload();
    const cards = page.locator('[data-sample]');
    await expect(cards).toHaveCount(8);
    // The plans draw lazily as the cards come into view.
    const garden = page.locator('[data-sample="garden-studio"]');
    await expect(garden).toHaveAttribute('data-sample-ready', '');
    await expect(garden.locator('svg[role="img"] line').first()).toBeAttached();
    await expect(garden).toContainText('24 × 16 ft');
    await garden.click();
    await expect(studio(page)).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Design name' })).toHaveValue('Garden studio');
    await expect.poll(() => items(page)).toBeGreaterThan(10);
    await expect(studio(page)).not.toHaveAttribute('data-accessible', /.*/);
    await escClose(page);
    const suite = page.locator('[data-sample="grandparent-suite"]');
    await suite.scrollIntoViewIfNeeded();
    await suite.click();
    await expect(studio(page)).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Design name' })).toHaveValue(/Grandparent suite/);
    await expect(studio(page)).toHaveAttribute('data-accessible', 'true');
  });

  test('click-to-place puts a bed in the plan and the 3D view; undo takes it out; Blueprint / Photo switch', async ({ page }) => {
    await openBlank(page);
    const has3d = (await threePane(page).locator('canvas').count()) > 0;
    // Let the views settle before the "before" pictures.
    await page.waitForTimeout(has3d ? 2500 : 500);
    const plan0 = await shot(planPane(page));
    const three0 = has3d ? await shot(threePane(page)) : null;

    const bed = await tile(page, 'queen bed');
    await bed.click();
    await expect(bed).toHaveAttribute('aria-pressed', 'true');
    const box = (await planPane(page).boundingBox())!;
    await page.mouse.click(box.x + box.width * 0.42, box.y + box.height * 0.45);
    await expect.poll(() => items(page)).toBe(1);
    // Selected: the inspector shows the piece.
    await expect(page.locator('[data-design-inspector]')).toContainText(/bed/i);
    await expect(bed).toHaveAttribute('aria-pressed', 'false');
    await page.waitForTimeout(has3d ? 2000 : 300);
    expect((await shot(planPane(page))).equals(plan0)).toBe(false);
    if (three0) expect((await shot(threePane(page))).equals(three0)).toBe(false);
    else test.info().annotations.push({ type: 'skip-3d', description: 'the 3D view is not there yet' });

    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(() => items(page)).toBe(0);
    await expect(page.locator('[data-design-inspector]')).toContainText('Footprint');
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect.poll(() => items(page)).toBe(1);
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect.poll(() => items(page)).toBe(0);

    const photo = page.getByRole('radio', { name: 'Photo' });
    await photo.click();
    await expect(photo).toHaveAttribute('aria-checked', 'true');
    if (has3d) {
      const blue = await shot(threePane(page));
      await page.getByRole('radio', { name: 'Blueprint' }).click();
      await expect(page.getByRole('radio', { name: 'Blueprint' })).toHaveAttribute('aria-checked', 'true');
      await page.waitForTimeout(1500);
      expect((await shot(threePane(page))).equals(blue)).toBe(false);
    }
  });

  test('drag a piece from the catalog onto the plan; delete, duplicate and nudge by keys', async ({ page }) => {
    await openBlank(page);
    const sofa = await tile(page, 'sofa');
    const box = (await planPane(page).boundingBox())!;
    await sofa.dragTo(planPane(page), { targetPosition: { x: box.width * 0.5, y: box.height * 0.5 } });
    await expect.poll(() => items(page)).toBe(1);
    await expect(page.locator('[data-design-inspector]')).toContainText(/sofa/i);
    // Cmd-D duplicates, Delete removes the copy.
    await page.locator('[data-design-status]').click(); // focus off the search box
    await page.keyboard.press('ControlOrMeta+d');
    await expect.poll(() => items(page)).toBe(2);
    await page.keyboard.press('Delete');
    await expect.poll(() => items(page)).toBe(1);
  });

  test('keys: tools, views, help; Esc steps back and then, pressed twice, closes', async ({ page }) => {
    await openBlank(page);
    await page.locator('[data-design-status]').click();
    await page.keyboard.press('w');
    await expect(page.getByRole('radio', { name: 'Draw walls' })).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('v');
    await expect(page.getByRole('radio', { name: 'Select' })).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('1');
    await expect(threePane(page)).toHaveCount(0);
    await page.keyboard.press('3');
    await expect(threePane(page)).toBeVisible();
    await page.keyboard.press('Shift+?');
    await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toHaveCount(0);
    // Typing in a field is not a shortcut.
    const name = page.getByRole('textbox', { name: 'Design name' });
    await name.click();
    await name.press('End');
    await page.keyboard.type(' w');
    await expect(page.getByRole('radio', { name: 'Select' })).toHaveAttribute('aria-checked', 'true');
    await name.press('Enter');
    await expect(name).toHaveValue('My cottage w');
    // With nothing to step back from, one Esc only says how to close; the second closes.
    await page.keyboard.press('Escape');
    await expect(page.getByText('Press Esc again to close the studio')).toBeVisible();
    await expect(studio(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(studio(page)).toHaveCount(0);
    // Autosaved: the start screen offers to continue.
    await expect(page.locator('[data-continue]')).toContainText('My cottage w');
  });

  test('every menu opens, even before its lane is there', async ({ page }) => {
    await openBlank(page);
    for (const name of ['Templates', 'AI furnish', 'Import', 'Export']) {
      await page.getByRole('button', { name, exact: true }).click();
      await expect(page.locator('[data-design-popover]')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.locator('[data-design-popover]')).toHaveCount(0);
    }
  });

  test('phone: the plan only, the catalog in a sheet', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openBlank(page);
    await expect(threePane(page)).toHaveCount(0);
    await expect(page.locator('[data-design-catalog]')).toHaveCount(0);
    await page.getByRole('button', { name: 'Add' }).click();
    await expect(page.locator('[data-design-catalog]')).toBeVisible();
    await (await tile(page, 'bed')).click();
    await expect(page.locator('[data-design-catalog]')).toHaveCount(0);
    const box = (await planPane(page).boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect.poll(() => items(page)).toBe(1);
  });
});

test.describe('design studio, from a lot', () => {
  test.skip(!hasLots, `no lot records at ${LOTS}`);

  test('"Design inside" on the site view opens the studio for 5459 Beacon St; Esc brings the focus back', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/#/?view=test&ut=detached_new&lot=${BEACON.lot}&tract=${BEACON.tract}`);
    await expect(page.locator('section[aria-label="Verdict"]').first()).toBeVisible({ timeout: 90_000 });
    await page.locator('section[aria-label="Aerial and site view"]').first().scrollIntoViewIfNeeded();
    const entry = page.locator('[data-design-entry="site"]');
    await entry.click();
    await expect(page.getByRole('dialog', { name: 'Design studio' })).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Design name' })).toHaveValue(/Beacon/i);
    // The cottage is the tested unit's size (or what the lot link fits there).
    await expect(page.locator('[data-floor-area]')).toHaveText(/\d+ sq ft/);
    // From a lot the plan pane and the inspector switch to the yard: the site plan and the yard panel.
    await page.locator('[data-yard-switch]').getByRole('radio', { name: 'Yard' }).click();
    await expect(page.locator('[data-site-plan]')).toBeVisible();
    await expect(page.locator('[data-design-inspector] [data-site-panel]')).toBeVisible();
    await page.locator('[data-inspector-tab="cottage"]').click();
    await expect(page.locator('[data-site-plan]')).toHaveCount(0);
    await page.getByRole('button', { name: 'Close the design studio' }).click();
    await expect(studio(page)).toHaveCount(0);
    await expect(entry).toBeFocused();
  });

  test('"Design inside" in the full-screen 3D view closes it and opens the studio', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/#/?view=test&ut=detached_new&lot=${BEACON.lot}&tract=${BEACON.tract}`);
    await expect(page.locator('section[aria-label="Verdict"]').first()).toBeVisible({ timeout: 90_000 });
    await page.locator('section[aria-label="Aerial and site view"]').first().scrollIntoViewIfNeeded();
    await page.getByRole('button', { name: 'Open full-screen 3D' }).click();
    const inOverlay = page.locator('[data-render-overlay] [data-design-entry="overlay"]');
    await inOverlay.click();
    // Software WebGL (SwiftShader) can hold the main thread for tens of seconds compiling the lot view's shaders, and
    // the studio's modules load behind it: give the studio time to come up.
    await expect(page.getByRole('dialog', { name: 'Design studio' })).toBeVisible({ timeout: 90_000 });
    await expect(page.locator('[data-render-overlay]')).toHaveCount(0);
  });
});
