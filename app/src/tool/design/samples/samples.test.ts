// Sample designs (lane D17): every sample on disk is what build.ts makes, opens cleanly, passes the checks with no
// errors or warnings, and only uses catalog and finish ids the studio knows.
//   SAMPLES_WRITE=1 npx vitest run app/src/tool/design/samples   rewrites the *.design.json files from build.ts.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { CATALOG, byId } from '../catalog';
import { FINISH_BY_ID } from '../finishes/finishes';
import type { DesignDoc } from '../model';
import { validateDoc } from '../persist';
import { floorAreasM2, runChecks } from '../rules';
import { repairDoc } from '../store';
import { BUILDS } from './build';
import { SAMPLES, loadSample, sampleFile } from './index';

const SQFT = 0.09290304;
const file = (id: string) => join(import.meta.dirname, sampleFile(id));
const json = (doc: DesignDoc) => `${JSON.stringify(doc, null, 1)}\n`;

if (process.env.SAMPLES_WRITE) for (const b of BUILDS) writeFileSync(file(b.id), json(b.build()));

describe('sample designs', () => {
  test('the index lists every build, in order', () => {
    expect(SAMPLES.map((s) => s.id)).toEqual(BUILDS.map((b) => b.id));
    expect(SAMPLES.length).toBeGreaterThanOrEqual(6);
  });

  for (const b of BUILDS) {
    describe(b.id, () => {
      const info = SAMPLES.find((s) => s.id === b.id)!;
      const built = b.build();

      test('the JSON on disk matches build.ts', () => {
        expect(existsSync(file(b.id))).toBe(true);
        expect(readFileSync(file(b.id), 'utf8')).toBe(json(built));
      });

      test('opens without repairs', () => {
        const disk = JSON.parse(readFileSync(file(b.id), 'utf8'));
        const r = validateDoc(disk);
        expect(r.ok).toBe(true);
        if (r.ok) expect(r.warnings).toEqual([]);
        expect(repairDoc(disk)).toBe(disk);
      });

      test('no check errors or warnings', () => {
        const rows = runChecks(built, CATALOG, { accessible: b.accessible }).filter((c) => c.severity !== 'info');
        expect(rows.map((c) => `${c.severity} ${c.id}: ${c.text}`)).toEqual([]);
      });

      test('every catalog and finish id resolves', () => {
        const bad: string[] = [];
        for (const it of built.items) {
          const c = byId(it.type);
          if (!c || c.opening) bad.push(`item ${it.type}`);
          if (it.finish && !FINISH_BY_ID.has(it.finish)) bad.push(`finish ${it.finish}`);
        }
        for (const o of built.openings) if (!byId(o.type)?.opening) bad.push(`opening ${o.type}`);
        for (const r of built.rooms) if (r.floor && !FINISH_BY_ID.has(r.floor)) bad.push(`floor ${r.floor}`);
        for (const w of built.walls) for (const f of Object.values(w.finish ?? {})) if (f && !FINISH_BY_ID.has(f)) bad.push(`wall ${f}`);
        for (const f of Object.values(built.finishes)) if (f && !FINISH_BY_ID.has(f)) bad.push(`house ${f}`);
        expect(bad).toEqual([]);
      });

      test('the index card tells the truth', () => {
        const fp = built.footprint;
        expect(info.name).toBe(built.name);
        expect(info.stories).toBe(fp.stories);
        expect(info.wFt).toBe(Math.round(fp.w / 0.3048));
        expect(info.dFt).toBe(Math.round(fp.d / 0.3048));
        const mult = fp.stories === 2 ? 2 : fp.stories === 1.5 ? 1.5 : 1; // ui/localOps grossArea
        expect(info.sqft).toBe(Math.round((fp.w * fp.d * mult) / SQFT));
        expect(floorAreasM2(fp).every((a) => a > 0)).toBe(true);
        expect(info.beds).toBe(built.rooms.filter((r) => r.kind === 'bedroom').length);
        const full = built.rooms.filter((r) => r.kind === 'bath').length;
        expect(Math.ceil(info.baths)).toBe(full);
        expect(!!info.accessible).toBe(!!b.accessible);
      });

      test('loadSample gives a fresh, valid copy', async () => {
        const doc = await loadSample(b.id);
        expect(doc).not.toBeNull();
        expect(doc!.id).not.toBe(built.id);
        expect(doc!.meta.source).toBe('template');
        expect({ ...doc!, id: built.id, meta: built.meta }).toEqual(built);
      });
    });
  }

  test('an unknown sample loads as null', async () => {
    expect(await loadSample('nope')).toBeNull();
  });
});
