// The right panel: the Results tab stays short (word budget), the site view zooms, the panel resizes from its
// left edge and keeps that width after a reload, and the content reflows at any width with no sideways scroll.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { lotDataDir } from '../devData';
import { openCard } from './cards';

const LOTS = lotDataDir();
const PGH = { lot: '42003-0086N00208000000', tract: '42003141300', place: 'pittsburgh' };
const PHL = { lot: '42101-011000034', tract: '42101002702', place: 'philadelphia' };
const has = (l: typeof PGH) => existsSync(resolve(LOTS, l.place, 'detail', `${l.tract}.json.gz`));
const url = (l: typeof PGH) => `/#/?view=test&lot=${l.lot}&tract=${l.tract}`;
const WIDTH_KEY = 'bh.rightPanelWidth';
/** Words a person sees in the Results tab with a lot open and nothing opened. */
const WORD_BUDGET = 90;

const panel = (page: Page) => page.locator('aside[aria-label="Ask and report"]');
const body = (page: Page) => panel(page).locator('> div.scroll-quiet');
const verdict = (page: Page) => page.locator('section[aria-label="Verdict"]').first();
const panelWidth = (page: Page) => panel(page).evaluate((n) => Math.round(n.getBoundingClientRect().width));

const title = (page: Page) => panel(page).locator('h2').first();
const mainMap = (page: Page) => page.locator('[aria-label^="Map of Pennsylvania"]');

/** The main map has landed and drawn its tiles (data-idle, MapCanvas.tsx) at lot zoom, the same over two reads 400 ms
 *  apart (a flight to a lot can start up to 120 ms after the lot opens, frame.ts). */
async function mapSettled(page: Page) {
  let last = '';
  await expect
    .poll(
      async () => {
        const s = await mainMap(page).evaluate((n) => [(n as HTMLElement).dataset.idle, (n as HTMLElement).dataset.zoom].join(' '));
        const ok = s.startsWith('1 ') && Number(s.split(' ')[1]) >= 14 && s === last;
        last = s;
        return ok;
      },
      { intervals: [400], timeout: 60_000 },
    )
    .toBe(true);
}

async function open(page: Page, l: typeof PGH) {
  // A second lot in the same page is only a hash change: the last lot's answer stays on screen until the new record
  // loads. Wait for the panel to show the new lot, not just any answer, before reading or clicking in it.
  const shown = new URLSearchParams(new URL(page.url()).hash.split('?')[1] ?? '').get('lot');
  const before = shown && shown !== l.lot && (await verdict(page).count()) ? await title(page).innerText() : null;
  await page.goto(url(l));
  if (before) await expect(title(page)).not.toHaveText(before);
  await expect(verdict(page)).toBeVisible();
}

test.describe('right panel', () => {
  test.skip(!has(PGH) || !has(PHL), `no lot records at ${LOTS}`);

  test('the Results tab shows at most 90 words on both demo lots', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    for (const l of [PGH, PHL]) {
      await open(page, l);
      await expect(page.locator('section[aria-label="Rule checklist"]')).toBeVisible();
      const text = await body(page).evaluate((n) => (n as HTMLElement).innerText);
      const words = text.split(/\s+/).filter((w) => /[A-Za-z0-9]/.test(w)).length;
      console.log(`${l.place}: ${words} words in the Results tab`);
      expect(words).toBeLessThanOrEqual(WORD_BUDGET);
      // Everything else starts folded.
      for (const b of await body(page).locator('section > button[aria-expanded]').all()) await expect(b).toHaveAttribute('aria-expanded', 'false');
    }
  });

  test('the drag handle changes the width, and the width survives a reload', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.addInitScript((k) => {
      if (!sessionStorage.getItem('bh-test-started')) {
        sessionStorage.setItem('bh-test-started', '1');
        localStorage.removeItem(k);
      }
    }, WIDTH_KEY);
    await open(page, PGH);
    expect(await panelWidth(page)).toBe(630);
    const handle = page.getByRole('separator', { name: 'Resize the results panel' });
    await expect(handle).toHaveAttribute('aria-orientation', 'vertical');
    const box = (await handle.boundingBox())!;
    const y = box.y + box.height / 2;
    await page.mouse.move(box.x + box.width / 2, y);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 - 100, y, { steps: 6 });
    await page.mouse.up();
    await expect.poll(() => panelWidth(page)).toBe(730);
    // Arrow keys move it by 16 px; left is wider.
    await handle.focus();
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => panelWidth(page)).toBe(714);
    await page.reload({ waitUntil: 'domcontentloaded' }); // the app state below is the wait (tiles can hold "load" back)
    await expect(verdict(page)).toBeVisible();
    expect(await panelWidth(page)).toBe(714);
    // Never past the room the map needs, never under 360; a double-click goes back to 630.
    await handle.focus();
    await page.keyboard.press('End');
    await expect.poll(() => panelWidth(page)).toBe(1440 - 300 - 4 * 12 - 320);
    await page.keyboard.press('Home');
    await expect.poll(() => panelWidth(page)).toBe(360);
    await handle.dblclick();
    await expect.poll(() => panelWidth(page)).toBe(630);
  });

  test('the site view zooms (buttons, wheel over it), turns with Cmd + drag, and recentre frames the lot again', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    // Flat ground here (terrain.spec.ts covers the ground): headless software WebGL draws terrain slowly, and a sloping
    // lot turns its view a few seconds in.
    await page.route('**/terrain.pmtiles', (r) => r.fulfill({ status: 404, body: 'not found' }));
    await open(page, PGH);
    const site = page.locator('section[aria-label="Aerial and site view"]');
    await site.scrollIntoViewIfNeeded();
    await expect(site).toHaveAttribute('data-zoom', /\d/);
    const zoom = async () => Number(await site.getAttribute('data-zoom'));
    // The site view frames the lot more than once as it loads (the lot, then view.json's side): start from the frame
    // it settles on, still and drawn, with the same zoom over two reads 500 ms apart.
    let last = NaN;
    await expect
      .poll(
        async () => {
          const z = (await site.getAttribute('data-idle')) === '1' ? await zoom() : NaN;
          const same = z === last;
          last = z;
          return same;
        },
        { intervals: [500], timeout: 60_000 },
      )
      .toBe(true);
    const z0 = await zoom();
    await site.getByRole('button', { name: 'Zoom in on the site' }).click();
    await expect.poll(zoom).toBeGreaterThan(z0 + 0.5);
    // One step at a time: a second press during the first ease starts from wherever that ease is (slow software
    // WebGL, with the coloured boundary layer on the main map, draws few frames a second).
    await site.getByRole('button', { name: 'Zoom out on the site' }).click();
    await expect.poll(zoom).toBeCloseTo(z0, 1);
    await site.getByRole('button', { name: 'Zoom out on the site' }).click();
    await expect.poll(zoom).toBeLessThan(z0 - 0.5);
    await site.getByRole('button', { name: 'Recentre on the lot' }).click();
    await expect.poll(zoom).toBeCloseTo(z0, 1);
    // The wheel over the site map zooms it at once and never scrolls the panel under it (SiteView.tsx, Nov 29 2026:
    // the old wait-for-the-pointer-to-rest gate is gone). Off the map, the same wheel scrolls the panel.
    await site.scrollIntoViewIfNeeded();
    const scrollTop = () => body(page).evaluate((n) => n.scrollTop);
    const before = await scrollTop();
    const box = (await site.locator('canvas').first().boundingBox())!;
    await page.mouse.move(box.x + box.width / 3, box.y + box.height / 2);
    await page.mouse.wheel(0, -200);
    await expect.poll(zoom).toBeGreaterThan(z0 + 0.1);
    expect(await scrollTop()).toBe(before);
    // Off the map, over the panel's text: the panel scrolls (toward whichever end has room) and the map keeps its zoom.
    const z1 = await zoom();
    const answer = body(page).locator('section[aria-label="Verdict"]').first();
    await answer.scrollIntoViewIfNeeded();
    const t = (await answer.boundingBox())!;
    await page.mouse.move(t.x + t.width / 2, t.y + t.height / 2);
    const top = await scrollTop();
    const room = await body(page).evaluate((n) => n.scrollHeight - n.clientHeight - n.scrollTop);
    await page.mouse.wheel(0, room > 0 ? 300 : -300);
    await expect.poll(scrollTop).not.toBe(top);
    expect(await zoom()).toBeCloseTo(z1, 5);
    // Cmd / Ctrl + drag turns the view (bearing and pitch).
    const b0 = Number(await site.getAttribute('data-bearing'));
    const mod = (await page.evaluate(() => /Mac|iPhone|iPad/.test(navigator.platform))) ? 'Meta' : 'Control';
    await site.scrollIntoViewIfNeeded();
    const box3 = (await site.locator('canvas').first().boundingBox())!;
    const [ox, oy] = [box3.x + box3.width * 0.3, box3.y + box3.height * 0.5];
    await page.keyboard.down(mod);
    await page.mouse.move(ox, oy);
    await page.mouse.down();
    await page.mouse.move(ox + 120, oy - 20, { steps: 6 });
    await page.mouse.up();
    await page.keyboard.up(mod);
    await expect.poll(async () => Number(await site.getAttribute('data-bearing'))).not.toBeCloseTo(b0, 0);
  });

  test('each side hides and comes back, and stays as left after a reload', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, PGH);
    const left = page.locator('aside[aria-label="Search and map controls"]');
    await page.getByRole('button', { name: 'Hide the controls' }).click();
    await expect(left).toHaveCount(0);
    await page.getByRole('button', { name: 'Hide the details' }).click();
    await expect(panel(page)).toHaveCount(0);
    // Full map: the show buttons at the edges, the map controls and the search box stay on the map.
    await expect(page.getByRole('button', { name: 'Show the controls' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Show the details' })).toBeVisible();
    await expect(page.getByRole('radiogroup', { name: 'Map view' })).toBeVisible();
    await expect(page.getByRole('combobox', { name: /ask ParcelIQ/ })).toBeVisible();
    await page.reload({ waitUntil: 'domcontentloaded' }); // the app state below is the wait (tiles can hold "load" back)
    await expect(page.getByRole('button', { name: 'Show the controls' })).toBeVisible();
    await page.getByRole('button', { name: 'Show the controls' }).focus();
    await page.keyboard.press('Enter');
    await expect(left).toBeVisible();
    // The page's lot link loads the lot again after the reload, and a lot that loads opens Details (with its Loading
    // state first), so Details comes back on its own.
    await expect(panel(page)).toBeVisible();
  });

  test('opening and closing Controls and Details leaves the map where it is', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, PGH);
    await mapSettled(page); // the flight to the lot lands and the tiles settle
    // A patch of map that no panel covers in any of these states.
    const clip = { x: 380, y: 260, width: 360, height: 360 };
    const shot = () => page.screenshot({ clip, animations: 'disabled' });
    const before = await shot();
    await page.getByRole('button', { name: 'Hide the details' }).click();
    await page.getByRole('button', { name: 'Hide the controls' }).click();
    await page.waitForTimeout(900);
    await page.getByRole('button', { name: 'Show the controls' }).click();
    await page.getByRole('button', { name: 'Show the details' }).click();
    await page.waitForTimeout(900); // the panels' slide-in
    await mapSettled(page);
    expect((await shot()).equals(before)).toBe(true);
  });

  test('a click on a lot in the main map fills the Details box with the answer', async ({ page }) => {
    for (const [w, h] of [[1440, 900], [1280, 720]] as const) {
      await page.setViewportSize({ width: w, height: h });
      await open(page, PGH); // the map flies to the lot and centres it in the open map
      const l = (await page.locator('aside[aria-label="Search and map controls"]').boundingBox())!;
      const r = (await panel(page).boundingBox())!;
      // Click the centre of the open map: the selected lot is drawn there.
      await page.goto('about:blank');
      await page.goto('/#/?view=test');
      await expect(page.getByRole('combobox', { name: 'Search an address in Pennsylvania' })).toBeEnabled();
      await openCard(page, 'Testable Lots');
      await page.locator('[data-place="pittsburgh"]').click();
      await mapSettled(page); // the fly to Pittsburgh has landed and its lots are drawn
      // Lots are dense in the Pittsburgh view: try points across the open map until one opens a lot record
      // (a street or a non-home lot opens none).
      let ok = false;
      const xs = [0.5, 0.35, 0.65, 0.42, 0.58].map((f) => l.x + l.width + 12 + (r.x - l.x - l.width - 24) * f);
      for (const y of [0.5, 0.35, 0.65].map((f) => h * f)) {
        for (const x of xs) {
          await page.mouse.click(x, y);
          try {
            await expect(verdict(page)).toBeVisible({ timeout: 6_000 });
            ok = true;
          } catch {
            /* try the next point */
          }
          if (ok) break;
        }
        if (ok) break;
      }
      expect(ok, `no lot opened at ${w}x${h}`).toBe(true);
      const vh = (await verdict(page).boundingBox())!.height;
      const bh = await body(page).evaluate((n) => n.getBoundingClientRect().height);
      console.log(`${w}x${h}: answer card ${Math.round(vh)} px, Details body ${Math.round(bh)} px`);
      expect(vh).toBeGreaterThan(40);
      expect(bh).toBeGreaterThan(200);
    }
  });

  for (const w of [360, 480, 630, 900]) {
    test(`content reflows with no sideways scroll at ${w} px`, async ({ page }) => {
      await page.setViewportSize({ width: 1728, height: 1000 });
      await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [WIDTH_KEY, String(w)] as const);
      for (const l of [PGH, PHL]) {
        await open(page, l);
        expect(await panelWidth(page)).toBe(w);
        // Open every fold too, so the long content is checked as well (the folds stay open on the next lot).
        const closed = body(page).locator('section > button[aria-expanded="false"]');
        for (let i = 0; i < 8 && (await closed.count()) > 0; i++) await closed.first().click();
        const wide = await panel(page).evaluate((root) => {
          const out: string[] = [];
          const r = root.getBoundingClientRect();
          for (const el of root.querySelectorAll<HTMLElement>('*')) {
            const s = getComputedStyle(el);
            if ((s.overflowX === 'auto' || s.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 1) out.push(`scrolls: ${el.className}`);
            const b = el.getBoundingClientRect();
            if (b.width > 0 && b.right > r.right + 1 && !el.closest('.maplibregl-map')) out.push(`sticks out: ${el.tagName}.${el.className}`);
          }
          return out.slice(0, 5);
        });
        expect(wide, `${l.place} at ${w}`).toEqual([]);
      }
    });
  }
});
