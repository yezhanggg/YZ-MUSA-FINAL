// The unit box on the main map: one press-and-drag moves it, the site view follows on every frame, and the link
// gains at=. Deselecting: the same lot again, or Esc. Testable lots: select, deselect, zoom out, the squares stay.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { lotDataDir } from '../devData';
import { openCard } from './cards';

const LOTS = lotDataDir();
const LOT = '42003-0086N00208000000';
const TRACT = '42003141300';
const has = existsSync(resolve(LOTS, 'pittsburgh/detail', `${TRACT}.json.gz`));
const verdict = (page: Page) => page.locator('section[aria-label="Verdict"]').first();
const title = (page: Page) => page.locator('aside[aria-label="Ask and report"] h2');
const main = (page: Page) => page.locator('[aria-label^="Map of Pennsylvania"]');

/** Main map state the app writes for tests (MapCanvas.tsx): still and drawn, at what zoom, the unit box's centre. */
const mapState = (page: Page) =>
  main(page).evaluate((n) => {
    const d = (n as HTMLElement).dataset;
    return { idle: d.idle === '1', zoom: Number(d.zoom ?? 0), unit: d.unitPx ?? null };
  });

/** Wait until the main map has landed and drawn: still at lot zoom or closer, and the same over two reads 400 ms apart
 *  (a flight to a lot can start up to 120 ms after the lot opens, frame.ts). With `unit`, the unit box is drawn too. */
async function settled(page: Page, o: { unit?: boolean } = {}) {
  let last = '';
  await expect
    .poll(
      async () => {
        const s = await mapState(page);
        const key = JSON.stringify(s);
        const ok = s.idle && s.zoom >= 14 && (!o.unit || !!s.unit) && key === last;
        last = key;
        return ok;
      },
      { intervals: [400], timeout: 60_000 },
    )
    .toBe(true);
}

/** The unit box on the main map, from where the app drew it: the point the cursor turns to "grab" over. */
async function findBox(page: Page) {
  await settled(page, { unit: true });
  const canvas = main(page).locator('canvas').first();
  const m = (await main(page).boundingBox())!;
  const [ux, uy] = (await mapState(page)).unit!.split(',').map(Number);
  for (const [dx, dy] of [[0, 0], [4, 0], [-4, 0], [0, 4], [0, -4], [8, 8], [-8, -8]]) {
    await page.mouse.move(m.x + ux + dx, m.y + uy + dy);
    if ((await canvas.evaluate((n) => (n as HTMLElement).style.cursor)) === 'grab') return { x: m.x + ux + dx, y: m.y + uy + dy, canvas };
  }
  return null;
}

test.describe('linked views and selection', () => {
  test.skip(!has, `no lot records at ${LOTS}`);

  test('one press-and-drag moves the box on the main map, the site view follows, the link gains at=', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/#/?view=test&lot=${LOT}&tract=${TRACT}`);
    await expect(verdict(page)).toBeVisible();
    const box = await findBox(page); // waits for the fly to the lot to land
    expect(box, 'unit box under the cursor').not.toBeNull();
    await page.mouse.down();
    const seen: (string | null)[] = [];
    // Each move is drawn on the next animation frame: wait for that frame, not a fixed pause (slow software WebGL).
    for (let i = 1; i <= 5; i++) {
      const prev = seen[seen.length - 1] ?? null;
      await page.mouse.move(box!.x - i * 3, box!.y + i * 2);
      await expect.poll(() => main(page).getAttribute('data-unit-at')).not.toBe(prev);
      seen.push(await main(page).getAttribute('data-unit-at'));
    }
    // During the drag: the main map moved the box several times, and the site view drew the same box.
    expect(new Set(seen.filter(Boolean)).size).toBeGreaterThan(1);
    const site = page.locator('section[aria-label="Aerial and site view"] .maplibregl-map').first();
    expect(await site.getAttribute('data-unit-at')).toBe(seen[seen.length - 1]);
    await page.mouse.up();
    await expect.poll(() => new URL(page.url()).hash).toContain('at=');
    await expect(title(page)).toHaveText('5459 Beacon St'); // the drag did not pick another lot
  });

  test('deselect: Esc, and a second click on the same lot', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/#/?view=test&lot=${LOT}&tract=${TRACT}`);
    await expect(verdict(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(title(page)).toHaveText('Details');
    // A lot picked on the map, then the same lot again: the map centres the picked point in the open map, so the
    // second click goes to that centre.
    await openCard(page, 'Testable Lots');
    await page.locator('[data-place="pittsburgh"]').click();
    await settled(page); // the fly to Pittsburgh has landed and the lots are drawn
    const l = (await page.locator('aside[aria-label="Search and map controls"]').boundingBox())!;
    const r = (await page.locator('aside[aria-label="Ask and report"]').boundingBox())!;
    const xs = [0.5, 0.35, 0.65].map((f) => l.x + l.width + 12 + (r.x - l.x - l.width - 24) * f);
    let opened = false;
    for (const y of [290, 330, 690, 250]) {
      for (const x of xs) {
        await page.mouse.click(x, y);
        opened = await verdict(page).isVisible({ timeout: 6000 }).catch(() => false);
        if (!opened) opened = await verdict(page).waitFor({ timeout: 6000 }).then(() => true, () => false);
        if (opened) break;
      }
      if (opened) break;
    }
    expect(opened, 'a lot opened').toBe(true);
    const picked = await title(page).innerText();
    await settled(page); // the fly to the lot ends with the clicked point in the middle
    const r2 = (await page.locator('aside[aria-label="Ask and report"]').boundingBox())!;
    const cx = (l.x + l.width + r2.x) / 2;
    // The unit box may sit at the centre: a press there is a drag, not a pick. Step off it inside the same lot.
    const canvas = main(page).locator('canvas').first();
    const cy = 472; // middle of the padded map (layout.ts mapPadding: top 84, bottom 40 at 900 px)
    let spot: [number, number] = [cx, cy];
    for (const dy of [0, 6, -6, 12, -12, 18, -18]) {
      await page.mouse.move(cx, cy + dy);
      if ((await canvas.evaluate((n) => (n as HTMLElement).style.cursor)) === 'pointer') {
        spot = [cx, cy + dy];
        break;
      }
    }
    expect(picked).not.toBe('Details');
    await page.mouse.click(spot[0], spot[1]);
    await expect(title(page)).toHaveText('Details');
  });

  test('testable lots: select, deselect and zoom out, the squares are still there', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/#/?view=test');
    const sw = page.getByRole('switch', { name: 'Testable Lots' });
    await sw.click();
    await expect(main(page)).toHaveAttribute('data-testable', /parcels-pgh-overview/);
    await page.evaluate(([l, t]) => (window.location.hash = `#/?view=test&lot=${l}&tract=${t}`), [LOT, TRACT]);
    await expect(verdict(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(title(page)).toHaveText('Details');
    for (let i = 0; i < 4; i++) await page.getByRole('button', { name: 'Zoom out', exact: true }).click();
    await expect(main(page)).toHaveAttribute('data-testable', /parcels-pgh-overview/);
    await expect(page.getByRole('group', { name: 'Testable lots legend' })).toContainText('Squares: most common answer');
  });
});
