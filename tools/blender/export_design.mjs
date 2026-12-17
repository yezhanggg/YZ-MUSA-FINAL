#!/usr/bin/env node
// Save a Design Studio design as a GLB for render_design.py, headlessly (Playwright + the running dev server).
//
//   node tools/blender/export_design.mjs --doc my-design.json --out ~/musa-drive/renders/designs/my-design/
//   node tools/blender/export_design.mjs --template one-bed --w 8.5 --d 6.7 --out ~/musa-drive/renders/designs/one-bed/
//
// Options
//   --doc <file>        a DesignDoc JSON (Studio > Export JSON, or a saved design)
//   --template <id>     studio | one-bed | two-bed | accessible-one-bed | loft (rules/templates.ts), with
//   --w <m> --d <m>     its footprint in metres (default 8.5 x 6.7), --stories 1|1.5|2, --name "..."
//   --finishes '<json>' house-wide finishes to set, e.g. '{"exterior":"ext.lap.sage","defaultFloor":"floor.walnut"}'
//   --out <dir|file>    where <name>.glb and <name>.json go (default ~/musa-drive/renders/designs/<name>/)
//   --base <url>        dev server (default http://127.0.0.1:5400)
// It opens <base>/#/design, imports the render module from the dev server (render/exportGlb.ts) and runs
// exportDesignGLB(doc) there: the same code as the Studio's "Download for render" button.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { chromium } from 'playwright';

const args = process.argv.slice(2);
const opt = (k, d) => {
  const i = args.indexOf(`--${k}`);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : d;
};
const home = (p) => (p && p.startsWith('~') ? join(homedir(), p.slice(1)) : p);

const base = opt('base', 'http://127.0.0.1:5400').replace(/\/$/, '');
const docFile = home(opt('doc'));
const template = opt('template');
if (!docFile && !template) {
  console.error('Give --doc <file.json> or --template <id> (see the header of this file).');
  process.exit(2);
}
const input = docFile ? JSON.parse(readFileSync(resolve(docFile), 'utf8')) : null;
const tpl = template ? { id: template, w: +opt('w', '8.5'), d: +opt('d', '6.7'), stories: +opt('stories', '1'), name: opt('name') } : null;

const finishes = opt('finishes') ? JSON.parse(opt('finishes')) : null;
const t0 = Date.now();
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-angle=metal', '--ignore-gpu-blocklist'] });
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  page.on('pageerror', (e) => console.warn('[page error]', e.message));
  await page.goto(`${base}/#/design`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(800);
  const res = await page.evaluate(
    async ({ input, tpl, finishes }) => {
      const R = await import('/src/tool/design/render/exportGlb.ts');
      let doc = input;
      if (!doc) {
        const T = await import('/src/tool/design/rules/templates.ts');
        const C = await import('/src/tool/design/catalog/index.ts');
        const info = T.TEMPLATES.find((x) => x.id === tpl.id);
        doc = T.buildTemplate(tpl.id, { w: tpl.w, d: tpl.d, stories: tpl.stories }, { catalog: C.CATALOG, name: tpl.name ?? `${info?.name ?? tpl.id} cottage` });
        if (!doc) throw new Error(`template ${tpl.id} does not fit ${tpl.w} x ${tpl.d} m`);
      }
      if (finishes) doc = { ...doc, finishes: { ...doc.finishes, ...finishes } };
      const { glb, info, ms } = await R.exportDesignGLB(doc);
      const bytes = new Uint8Array(glb);
      let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return { b64: btoa(bin), doc, slug: R.renderSlug(doc), ms, mats: Object.keys(info.mats).length, rooms: info.rooms.length, openings: info.openings.length };
    },
    { input, tpl, finishes },
  );
  const out = home(opt('out', `~/musa-drive/renders/designs/${res.slug}/`));
  const glbPath = extname(out).toLowerCase() === '.glb' ? resolve(out) : join(resolve(out), `${res.slug}.glb`);
  mkdirSync(dirname(glbPath), { recursive: true });
  const buf = Buffer.from(res.b64, 'base64');
  writeFileSync(glbPath, buf);
  writeFileSync(glbPath.replace(/\.glb$/i, '.json'), JSON.stringify(res.doc, null, 1));
  console.log(JSON.stringify({ glb: glbPath, mb: +(buf.length / 1e6).toFixed(2), exportMs: res.ms, totalMs: Date.now() - t0, materials: res.mats, rooms: res.rooms, openings: res.openings, items: res.doc.items.length }));
} finally {
  await browser.close();
}
