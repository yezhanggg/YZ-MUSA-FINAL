import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { BuildCtx, Category, Part } from '../contracts';
import type { Item, Opening, Size3, Wall } from '../model';
import { ALIASES, buildItem, byCategory, byId, CATALOG, CATEGORIES, clampSize, newItem, openingItem, planOf, search, setOpen, type CatalogEntry } from './catalog';
import { SOIL } from './parts';
import { pathPoints, validPath } from './plan2d';

const PARTS: Part[] = ['body', 'accent', 'wood', 'fabric', 'leather', 'metal', 'chrome', 'glass', 'ceramic', 'stone', 'plant', 'pot', 'light', 'paper', 'mattress', 'water'];
const FILLS = ['none', 'body', 'accent', 'glass', undefined];
const STROKES = ['line', 'thin', 'dash', 'none', undefined];

function ctxOf(lod: 0 | 1 | 2, log?: [Part, string | undefined][]): BuildCtx {
  const mats = new Map<Part, THREE.Material>();
  return {
    lod,
    mat(part, finish) {
      log?.push([part, finish]);
      let m = mats.get(part);
      if (!m) mats.set(part, (m = new THREE.MeshBasicMaterial({ name: part })));
      return m;
    },
  };
}

const itemOf = (c: CatalogEntry, size: Size3 = c.size, extra: Partial<Item> = {}): Item => ({
  id: `t-${c.id}`, type: c.id, level: 0, pos: { x: 0, y: 0 }, rot: 0, size: { ...size }, elev: 0, ...extra,
});
const sizes = (c: CatalogEntry): [string, Size3][] => [
  ['default', c.size],
  ['min', { w: c.min?.w ?? c.size.w, d: c.min?.d ?? c.size.d, h: c.min?.h ?? c.size.h }],
  ['max', { w: c.max?.w ?? c.size.w, d: c.max?.d ?? c.size.d, h: c.max?.h ?? c.size.h }],
];

function stats(o: THREE.Object3D) {
  o.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(o);
  let tris = 0, meshes = 0, finite = true;
  const parts: string[] = [];
  o.traverse((m) => {
    const mesh = m as THREE.Mesh;
    if (!mesh.isMesh) return;
    meshes++;
    parts.push(mesh.userData.tag?.part);
    const p = mesh.geometry.getAttribute('position');
    tris += (mesh.geometry.index ? mesh.geometry.index.count : p.count) / 3;
    for (let i = 0; i < p.array.length; i++) if (!Number.isFinite(p.array[i])) finite = false;
  });
  return { box, size: box.getSize(new THREE.Vector3()), tris, meshes, finite, parts };
}

describe('catalog list', () => {
  it('has 70+ pieces with unique ids and every category filled', () => {
    expect(CATALOG.length).toBeGreaterThanOrEqual(70);
    expect(new Set(CATALOG.map((c) => c.id)).size).toBe(CATALOG.length);
    for (const cat of CATEGORIES) expect(byCategory(cat.id).length, cat.id).toBeGreaterThan(0);
    expect(CATEGORIES.length).toBe(14);
  });

  it('has the pieces the brief and the reference drawing ask for', () => {
    for (const id of [
      'sofa.3', 'sofa.sectional', 'chair.arm', 'table.coffee', 'media.console', 'rug.rect', 'light.floor', 'light.lantern', 'bed.twin', 'bed.full',
      'bed.queen', 'bed.king', 'nightstand', 'wardrobe', 'dresser', 'desk', 'chair.office', 'bookshelf', 'kitchen.base', 'kitchen.wall',
      'kitchen.island', 'kitchen.counter', 'kitchen.fridge', 'kitchen.range', 'kitchen.hood', 'kitchen.sink', 'kitchen.dishwasher', 'kitchen.espresso',
      'stool.counter', 'stool.bar', 'table.dining', 'chair.dining', 'bench.slatted', 'bath.toilet', 'bath.vanity', 'bath.shower', 'bath.tub',
      'laundry.washer', 'laundry.dryer', 'plant.tree', 'art.frame', 'art.grid', 'shelf.wall', 'ac.minisplit', 'door.single', 'door.double',
      'door.pocket', 'door.barn', 'door.slider', 'opening.arch', 'window.casement', 'window.doublehung', 'window.picture', 'window.slider',
      'window.grid', 'window.skylight',
    ]) expect(byId(id), id).toBeTruthy();
  });

  it('has sane data: positive sizes, min <= default <= max, doors and windows carry opening data', () => {
    for (const c of CATALOG) {
      for (const k of ['w', 'd', 'h'] as const) {
        expect(c.size[k], `${c.id}.${k}`).toBeGreaterThan(0);
        if (c.min?.[k] !== undefined) expect(c.min[k]!, `${c.id} min.${k}`).toBeLessThanOrEqual(c.size[k] + 1e-9);
        if (c.max?.[k] !== undefined) expect(c.max[k]!, `${c.id} max.${k}`).toBeGreaterThanOrEqual(c.size[k] - 1e-9);
      }
      if (c.category === 'door') expect(c.opening, c.id).toBeTruthy();
      if (c.category === 'window' && c.id !== 'window.skylight') expect(c.opening?.kind, c.id).toBe('window');
      for (const r of c.rooms ?? []) expect(['living', 'kitchen', 'dining', 'bedroom', 'bath', 'laundry', 'closet', 'hall', 'office', 'studio', 'other']).toContain(r);
    }
  });
});

describe.each(CATALOG.map((c) => [c.id, c] as const))('%s', (_id, c) => {
  it.each(sizes(c))('builds at its %s size, bounds match the size', (_label, size) => {
    const o = c.build(itemOf(c, size), ctxOf(1));
    const s = stats(o);
    expect(s.finite).toBe(true);
    expect(s.meshes).toBeGreaterThan(0);
    for (const p of s.parts) expect(PARTS).toContain(p);
    const want = c.bbox ? c.bbox(size) : size;
    const lowK = c.category === 'plants' ? 0.62 : 0.78;
    const got = { w: s.size.x, d: s.size.z, h: s.size.y };
    for (const k of ['w', 'd', 'h'] as const) {
      expect(got[k], `${k}`).toBeGreaterThanOrEqual(want[k] * lowK - 0.02);
      expect(got[k], `${k}`).toBeLessThanOrEqual(want[k] + 0.035);
    }
    if (!c.bbox) {
      expect(Math.abs(s.box.min.x + s.box.max.x) / 2, 'centred in x').toBeLessThan(0.03 + 0.08 * size.w);
      expect(Math.abs(s.box.min.z + s.box.max.z) / 2, 'centred in z').toBeLessThan(0.03 + 0.12 * size.d);
      expect(s.box.min.y, 'sits on y = 0').toBeGreaterThanOrEqual(-0.006);
      expect(s.box.min.y).toBeLessThan(0.02 + size.h * 0.6);
    } else expect(s.box.min.y).toBeGreaterThanOrEqual(-0.1);
  });

  it('builds at every detail level with a modest triangle count', () => {
    const counts = ([0, 1, 2] as const).map((lod) => stats(c.build(itemOf(c), ctxOf(lod))).tris);
    expect(counts[0]).toBeLessThanOrEqual(counts[2] + 1);
    expect(counts[1]).toBeLessThan(40000);
  });

  it.each(sizes(c))('plan symbol at its %s size is valid paths inside a sane extent', (_label, size) => {
    const shapes = c.plan(itemOf(c, size));
    expect(shapes.length).toBeGreaterThan(0);
    // doors draw their swing; the shower draws its glass door swing in front of the tray
    const reach = c.opening ? 2.6 * size.w + 0.3 : c.id === 'bath.shower' ? size.w : 0.2;
    for (const sh of shapes) {
      expect(validPath(sh.d), sh.d).toBe(true);
      expect(FILLS).toContain(sh.fill);
      expect(STROKES).toContain(sh.stroke);
      for (const [x, y] of pathPoints(sh.d)) {
        expect(Math.abs(x), `x in ${sh.d}`).toBeLessThanOrEqual(size.w / 2 + reach);
        expect(Math.abs(y), `y in ${sh.d}`).toBeLessThanOrEqual(size.d / 2 + reach);
      }
    }
  });
});

describe('finishes and tags', () => {
  it('routes a finish to the slots of its kind', () => {
    const run = byId('kitchen.counter')!;
    const log: [Part, string | undefined][] = [];
    run.build(itemOf(run, run.size, { finish: 'counter.quartz' }), ctxOf(1, log));
    expect(log.find(([p]) => p === 'stone')?.[1]).toBe('counter.quartz');
    expect(log.find(([p]) => p === 'body')?.[1]).toBeUndefined();
    const log2: [Part, string | undefined][] = [];
    run.build(itemOf(run, run.size, { finish: 'cabinet.navy' }), ctxOf(1, log2));
    expect(log2.find(([p]) => p === 'body')?.[1]).toBe('cabinet.navy');
    expect(log2.find(([p]) => p === 'stone')?.[1]).toBeUndefined();
    const sofa = byId('sofa.3')!;
    const log3: [Part, string | undefined][] = [];
    sofa.build(itemOf(sofa, sofa.size, { finish: 'linen' }), ctxOf(1, log3));
    expect(log3.find(([p]) => p === 'fabric')?.[1]).toBe('linen');
  });

  it('buildItem tags meshes with the doc id and falls back to a box for unknown ids', () => {
    const o = buildItem(itemOf(byId('bed.queen')!), ctxOf(1));
    o.traverse((m) => {
      if ((m as THREE.Mesh).isMesh) expect(m.userData.tag).toMatchObject({ kind: 'item', id: 't-bed.queen' });
    });
    const x: Item = { id: 'zz', type: 'no.such.thing', level: 0, pos: { x: 0, y: 0 }, rot: 0, size: { w: 1, d: 0.5, h: 0.7 }, elev: 0 };
    const b = stats(buildItem(x, ctxOf(1)));
    expect(b.size.x).toBeCloseTo(1);
    expect(b.size.y).toBeCloseTo(0.7);
    expect(planOf(x)[0].d).toContain('M');
  });
});

describe('openings', () => {
  const wall: Wall = { id: 'w1', level: 0, a: { x: 1, y: 2 }, b: { x: 5, y: 2 }, thickness: 0.15, kind: 'exterior' };
  const op: Opening = { id: 'o1', wallId: 'w1', kind: 'door', type: 'door.single', t: 1.5, width: 0.9, height: 2.03, sill: 0, swingLeft: false, hinge: 'a' };

  it('openingItem puts the gap centre on the wall line, along the wall, wall-thick', () => {
    const it0 = openingItem(op, wall);
    expect(it0.pos).toEqual({ x: 2.5, y: 2 });
    expect(it0.rot).toBeCloseTo(0);
    expect(it0.size).toEqual({ w: 0.9, d: 0.15, h: 2.03 });
    const up = openingItem(op, { ...wall, b: { x: 1, y: -2 } });
    expect(up.pos.x).toBeCloseTo(1);
    expect(up.pos.y).toBeCloseTo(0.5);
    expect(up.rot).toBeCloseTo(-Math.PI / 2);
  });

  it('swing doors open toward their swing side, sliders slide', () => {
    const door = byId('door.single')!;
    for (const swingLeft of [false, true]) for (const hinge of ['a', 'b'] as const) {
      const o = door.build(openingItem({ ...op, swingLeft, hinge }, wall), ctxOf(1));
      const leaf = o.children.find((c) => c.userData.leaf)!;
      expect(leaf).toBeTruthy();
      setOpen(o, 1);
      o.updateMatrixWorld(true);
      const b = new THREE.Box3().setFromObject(leaf);
      const c = b.getCenter(new THREE.Vector3());
      // open leaf sits on the swing side (+z when swinging right of a->b) next to its hinge end
      expect(Math.sign(c.z)).toBe(swingLeft ? -1 : 1);
      expect(Math.sign(c.x)).toBe(hinge === 'a' ? -1 : 1);
      setOpen(o, 0);
    }
    const pocket = byId('door.pocket')!.build(openingItem({ ...op, type: 'door.pocket' }, wall), ctxOf(1));
    const leaf = pocket.children.find((c) => c.userData.leaf)!;
    const x0 = leaf.position.x;
    setOpen(pocket, 1);
    expect(leaf.position.x).toBeLessThan(x0 - 0.5);
  });

  it('window plans draw glass, door plans draw a swing arc', () => {
    const w = byId('window.casement')!;
    expect(w.plan(itemOf(w)).some((s) => s.fill === 'glass')).toBe(true);
    const d = byId('door.single')!;
    expect(d.plan(itemOf(d)).some((s) => s.d.includes('A'))).toBe(true);
  });
});

describe('search and helpers', () => {
  it('finds by name, tag and room words', () => {
    expect(search('sofa')[0].id).toMatch(/^sofa\./);
    expect(search('queen bed')[0].id).toBe('bed.queen');
    expect(search('fridge').map((c) => c.id)).toContain('kitchen.fridge');
    expect(search('espresso')[0].id).toBe('kitchen.espresso');
    expect(search('lantern')[0].id).toBe('light.lantern');
    expect(search('air conditioner')[0].id).toBe('ac.minisplit');
    expect(search('', { category: 'window' as Category }).every((c) => c.category === 'window')).toBe(true);
    expect(search('chair', { room: 'office' }).map((c) => c.id)).toContain('chair.office');
    expect(search('xyzzy')).toEqual([]);
  });

  it('resolves aliases other lanes use, and every alias points at a real piece', () => {
    expect(byId('sofa.3seat')?.id).toBe('sofa.3');
    expect(byId('kitchen.upper')?.id).toBe('kitchen.wall');
    expect(stats(buildItem({ id: 'a', type: 'lamp.floor', level: 0, pos: { x: 0, y: 0 }, rot: 0, size: { w: 0.4, d: 0.4, h: 1.6 }, elev: 0 }, ctxOf(1))).meshes).toBeGreaterThan(1);
    for (const [a, id] of Object.entries(ALIASES)) expect(byId(id), a).toBeTruthy();
  });

  it('newItem and clampSize respect the piece', () => {
    const c = byId('kitchen.wall')!;
    const it0 = newItem(c, { x: 1, y: 1 });
    expect(it0.elev).toBeCloseTo(1.372, 2);
    expect(clampSize(c, { w: 9, d: 9, h: 0.01 })).toEqual({ w: c.max!.w, d: 9, h: c.min!.h });
  });
});

describe('plan dashes mean overhead (QA #12)', () => {
  it('floor and counter pieces draw no dashed strokes; wall cabinets and hoods keep theirs', () => {
    for (const c of CATALOG) {
      if (c.opening || c.mount === 'ceiling' || (c.mount === 'wall' && (c.defaultElev ?? 1.5) >= 1)) continue;
      const shapes = c.plan(newItem(c, { x: 0, y: 0 }));
      expect(shapes.filter((s) => s.stroke === 'dash').map(() => c.id)).toEqual([]);
    }
    const dining = byId('table.dining')!;
    expect(dining.plan(newItem(dining, { x: 0, y: 0 })).some((s) => s.stroke === 'dash')).toBe(false);
    const hood = byId('kitchen.hood')!;
    expect(hood.plan(newItem(hood, { x: 0, y: 0 })).some((s) => s.stroke === 'dash')).toBe(true);
  });
});

describe('stairs and accessible bath pieces (template ids)', () => {
  it('has the ids the rules templates emit', () => {
    for (const id of ['stair.straight', 'stair.ship', 'bath.shower.rollin', 'bath.sink.wall']) expect(byId(id), id).toBeTruthy();
  });
  it('a straight stair climbs from its front (+z) to the back, its top step one riser under h', () => {
    const c = byId('stair.straight')!;
    const g = buildItem({ ...newItem(c, { x: 0, y: 0 }), size: { w: 0.91, d: 3.6, h: 3.04 } }, ctxOf(1));
    const box = new THREE.Box3().setFromObject(g);
    expect(box.max.y).toBeGreaterThan(3.04 - 0.2);
    // the lowest step is at the front: a ray down at the front lands one riser up, at the back near the top
    const ray = (z: number) => {
      const hits = new THREE.Raycaster(new THREE.Vector3(0, 10, z), new THREE.Vector3(0, -1, 0)).intersectObject(g, true);
      return hits.length ? hits[0].point.y : 0;
    };
    expect(ray(1.75)).toBeLessThan(0.25);
    expect(ray(-1.75)).toBeGreaterThan(2.6);
  });
});

describe('pot soil (QA C2: soil rendered with wood grain)', () => {
  it("is dark matte earth in the pot's slot, not wood, in photo materials; the slot's own material in blueprint", () => {
    const photo: BuildCtx = { lod: 1, mat: (part) => new THREE.MeshStandardMaterial({ name: part, color: part === 'pot' ? '#b8693f' : '#a98867', map: part === 'wood' ? new THREE.Texture() : null }) };
    for (const id of ['plant.tree', 'plant.cone', 'plant.fiddle', 'plant.snake', 'plant.small', 'outdoor.planter']) {
      const c = byId(id)!;
      const o = c.build(itemOf(c), photo);
      const soil: THREE.Mesh[] = [];
      o.traverse((m) => {
        const mesh = m as THREE.Mesh;
        if (mesh.isMesh && (mesh.material as THREE.MeshStandardMaterial).color?.getHexString() === SOIL.slice(1)) soil.push(mesh);
      });
      expect(soil.length, id).toBe(1);
      expect(soil[0].userData.tag.part, id).toBe('pot');
      const m = soil[0].material as THREE.MeshStandardMaterial;
      expect(m.map, id).toBeNull();
      expect(m.roughness, id).toBeGreaterThan(0.9);
    }
    // blueprint/basic materials are left as they are
    const c = byId('plant.small')!;
    const o = c.build(itemOf(c), ctxOf(1));
    o.traverse((m) => {
      const mesh = m as THREE.Mesh;
      if (mesh.isMesh) expect((mesh.material as THREE.Material).name).toBe(mesh.userData.tag.part);
    });
  });
});
