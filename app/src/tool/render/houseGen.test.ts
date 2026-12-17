import { describe, expect, it } from 'vitest';
import type { Building } from '../../lib/lot/types';
import { footprintsOf, type Footprint } from './buildings';
import { makeFrame, type P2 } from './ground';
import { edgeNormal, facingEdge, frontDir, houseSpecs, partyEdges, profileZ, specJson, wallTop, type HouseInput, type LotContext } from './houseGen';
import { houseGeometry } from './houseMesh';
import type { Look } from './look';
import type { Roof } from './roofs';

const f = makeFrame(-79.93, 40.46);
const rect = (x: number, y: number, w: number, d: number) => ({ type: 'Polygon' as const, coordinates: [[[x, y], [x + w, y], [x + w, y + d], [x, y + d], [x, y]].map((p) => f.toLonLat(p as P2))] });
const fp = (x: number, y: number, w: number, d: number, extra: Partial<Building> = {}, lot = 'L1'): Footprint => footprintsOf([{ polygon: rect(x, y, w, d), role: 'main', source: 'city', area_sqft: w * d * 10.76, id: `${lot}-b1`, ...extra }], f, Infinity, `${lot}/`)[0];
/** A lot whose street is to the south (front lot line along y = -5). */
const southStreet: LotContext = { front: [[[-20, -5], [20, -5]]], inside: [0, 5] };
const flat = { groundAt: () => 100 };
const one = (inp: HouseInput) => houseSpecs([inp], flat)[0];

describe('house generator', () => {
  it('victorian fronts get a bay window beside the door, its face clear of other windows, built as geometry', () => {
    const specs = Array.from({ length: 12 }, (_, i) => one({ fp: fp(i * 30, 0, 9, 13, {}, `V${i}`), look: { wall: 'frame', styleClass: 'victorian', stories: 2.5, year: 1895 }, lot: southStreet }));
    const withBay = specs.filter((x) => x.bay);
    expect(withBay.length).toBeGreaterThan(5);
    for (const s of withBay) {
      const b = s.bay!;
      expect(b.edge).toBe(s.front);
      const door = s.openings.find((o) => o.kind === 'door')!;
      expect(Math.abs(door.u - b.u)).toBeGreaterThanOrEqual(b.w / 2 + 0.6);
      expect(b.windows.length).toBeGreaterThan(0);
      expect(b.z1).toBeLessThanOrEqual(s.eave);
      // no front window behind the bay
      for (const o of s.openings.filter((x) => x.kind === 'window' && x.edge === b.edge && x.z < b.z1 && x.z + x.h > b.z0)) expect(Math.abs(o.u - b.u)).toBeGreaterThan(b.w / 2);
      if (s.porch && s.porch.u0 < b.u + b.w / 2 && s.porch.u1 > b.u - b.w / 2) expect(b.z0).toBeGreaterThan(s.porch.roof);
    }
    const g = houseGeometry([withBay[0]], () => 100);
    const g0 = houseGeometry([{ ...withBay[0], bay: null }], () => 100);
    expect(g.walls.getAttribute('position').count).toBeGreaterThan(g0.walls.getAttribute('position').count);
    expect(g.glass.getAttribute('position').count).toBeGreaterThan(g0.glass.getAttribute('position').count);
    expect(g.roofs.getAttribute('position').count).toBeGreaterThan(g0.roofs.getAttribute('position').count);
    // rows and ranches: no bay
    expect(one({ fp: fp(0, 0, 5, 12), look: { styleClass: 'rowhouse', stories: 2 }, lot: southStreet }).bay).toBeNull();
  });

  it('is deterministic per building', () => {
    const inp: HouseInput = { fp: fp(0, 0, 8, 12), look: { wall: 'brick', styleClass: 'old_style', stories: 2, year: 1915 }, lot: southStreet };
    expect(JSON.stringify(one(inp))).toBe(JSON.stringify(one(inp)));
  });

  it('street side: the lot front faces south, the house edge facing it gets the door', () => {
    expect(frontDir(southStreet)).toEqual([0, -1]);
    const s = one({ fp: fp(0, 0, 8, 12), look: { wall: 'frame', styleClass: 'colonial', stories: 2 }, lot: southStreet });
    expect(s.front).not.toBeNull();
    const n = edgeNormal(s.ring, s.front!);
    expect(n[1]).toBeLessThan(-0.9);
    const doors = s.openings.filter((o) => o.kind === 'door');
    expect(doors).toHaveLength(1);
    expect(doors[0].edge).toBe(s.front);
  });

  it('storeys from the look: eave at the floor plus a storey height each, windows on every storey', () => {
    const s = one({ fp: fp(0, 0, 9, 11), look: { wall: 'brick', styleClass: 'colonial', stories: 2, basement: true }, lot: southStreet });
    expect(s.storeys).toBe(2);
    expect(s.eave).toBeCloseTo(s.floor + 2 * s.storeyH, 5);
    expect(s.ridge).toBeGreaterThan(s.eave + 1.5);
    const sills = new Set(s.openings.filter((o) => o.kind === 'window').map((o) => Math.round((o.z - s.floor) / s.storeyH)));
    expect([...sills].sort()).toEqual([0, 1]);
    // realistic double-hung windows
    for (const o of s.openings.filter((x) => x.kind === 'window')) {
      expect(o.w).toBeGreaterThanOrEqual(0.8);
      expect(o.h).toBeGreaterThan(1.2);
    }
  });

  it('colonial: side gable (ridge along the street); row house: gable to the street', () => {
    // a deep, narrow house (8 m front, 12 m deep) and a wide one (12 m front, 8 m deep)
    const col = one({ fp: fp(0, 0, 12, 8), look: { styleClass: 'colonial', stories: 2 }, lot: southStreet });
    expect(col.roof.form).toBe('gable');
    expect(Math.abs(col.roof.axis[0])).toBeGreaterThan(0.99); // ridge east-west, along the street
    const row = one({ fp: fp(0, 0, 6, 13), look: { styleClass: 'rowhouse', stories: 2 }, lot: southStreet });
    if (row.roof.form !== 'flat') expect(Math.abs(row.roof.axis[1])).toBeGreaterThan(0.99); // ridge north-south, to the street
  });

  it('a row house whose city height leaves no room for a roof gets a flat roof and a cornice', () => {
    const s = one({ fp: fp(0, 0, 5.5, 13, { height_ft: 23 }), look: { wall: 'brick', styleClass: 'rowhouse', stories: 2, year: 1900 }, lot: southStreet });
    expect(s.roof.form).toBe('flat');
    expect(s.roof.cornice).toBe(true);
    expect(s.eave).toBeCloseTo(23 * 0.3048, 3);
  });

  it('the city roof height is the ridge of a pitched roof', () => {
    const s = one({ fp: fp(0, 0, 9, 11, { height_ft: 33 }), look: { styleClass: 'colonial', stories: 2 }, lot: southStreet });
    expect(s.roof.form).not.toBe('flat');
    expect(s.ridge).toBeCloseTo(33 * 0.3048, 3);
    expect(s.source.height).toBe('record');
  });

  it('party walls: edges against the next house, no windows there', () => {
    const a = fp(0, 0, 5, 12, {}, 'A'), b = fp(5, 0, 5, 12, {}, 'B'), c = fp(20, 0, 5, 12, {}, 'C');
    const party = partyEdges([a.rings[0], b.rings[0], c.rings[0]]);
    expect(party[0]).toHaveLength(1);
    expect(party[1]).toHaveLength(1);
    expect(party[2]).toHaveLength(0);
    const look: Look = { wall: 'brick', styleClass: 'rowhouse', stories: 2, partyWalls: 2 };
    const [sa] = houseSpecs([{ fp: a, look, lot: southStreet }, { fp: b, look, lot: southStreet }], flat);
    expect(sa.party).toHaveLength(1);
    expect(sa.openings.some((o) => o.edge === sa.party[0])).toBe(false);
    const n = edgeNormal(sa.ring, sa.party[0]);
    expect(n[0]).toBeGreaterThan(0.99); // the east wall, against B
  });

  it('LiDAR: form, ridge direction and heights from the roof record', () => {
    const roof: Roof = { form: 'hip', ridgeAzDeg: 90, eaveM: 6.2, ridgeM: 9.0, groundM: 300, planes: [], pts: 400, source: 'usgs-3dep test', slopeDeg: 30 };
    const s = one({ fp: fp(0, 0, 9, 11), look: { styleClass: 'colonial', stories: 2 }, roof, lot: southStreet });
    expect(s.source.lidar).toBe(true);
    expect(s.roof.form).toBe('hip');
    expect(s.roof.axis[0]).toBeCloseTo(1, 5);
    expect(s.eave).toBeCloseTo(6.2, 5);
    expect(s.ridge).toBeCloseTo(9.0, 5);
  });

  it('roof profile: gable top at the ridge line, eaves at the sides; walls follow it', () => {
    const s = one({ fp: fp(0, 0, 8, 12), look: { styleClass: 'rowhouse', stories: 2 }, lot: southStreet });
    if (s.roof.form === 'gable') {
      expect(profileZ(s, 0)).toBeCloseTo(s.ridge, 5);
      expect(profileZ(s, s.roof.width / 2)).toBeCloseTo(s.eave, 5);
      expect(wallTop(s, s.roof.center)).toBeCloseTo(s.ridge, 5);
    }
  });

  it('half storeys and capes get dormers; old houses chimneys more often than not', () => {
    let dormers = 0, chimneys = 0;
    for (let i = 0; i < 20; i++) {
      const s = one({ fp: fp(0, 0, 11, 8, {}, `C${i}`), look: { styleClass: 'cape_cod', stories: 1.5, year: 1940 }, lot: southStreet });
      if (s.half) dormers += s.dormers.length > 0 ? 1 : 0;
      if (s.chimney) chimneys++;
    }
    expect(dormers).toBeGreaterThan(10);
    expect(chimneys).toBeGreaterThan(10);
  });

  it('garages get a garage door', () => {
    const s = one({ fp: fp(0, 0, 6, 6, { role: 'garage' }), lot: southStreet });
    expect(s.openings.some((o) => o.kind === 'garage')).toBe(true);
  });

  it('outbuildings: low gable or shed with shingles, never a flat box; overhead door from ~20 m2, small windows', () => {
    const forms = new Set<string>();
    for (let i = 0; i < 16; i++) {
      const g = one({ fp: fp(i * 20, 0, 6, 6.5, { role: 'garage' }, `G${i}`), look: { wall: i % 2 ? 'brick' : 'frame' }, lot: southStreet });
      forms.add(g.roof.form);
      expect(['gable', 'shed']).toContain(g.roof.form);
      expect(g.roof.mat === 'shingle' || g.roof.mat === 'metal').toBe(true);
      expect(['brick', 'siding']).toContain(g.wall.mat);
      expect(g.ridge).toBeLessThanOrEqual(4.8 + 1e-9);
      expect(g.eave).toBeGreaterThanOrEqual(2.3 - 1e-9);
      expect(g.ridge - g.eave).toBeGreaterThan(0.4);
      const doors = g.openings.filter((o) => o.kind === 'garage');
      expect(doors.length).toBeGreaterThan(0);
      expect(doors.every((o) => o.edge === g.front)).toBe(true);
      const wins = g.openings.filter((o) => o.kind === 'window');
      for (const w of wins) expect(w.w * w.h).toBeLessThan(0.6);
      for (const o of g.openings) expect(o.z + o.h).toBeLessThanOrEqual(wallTop(g, g.ring[o.edge]) + 3);
    }
    expect(forms.has('gable')).toBe(true);
    // a 3 x 3 m shed: a door, no overhead door
    const shed = one({ fp: fp(0, 0, 3, 3, { role: 'shed' }), lot: southStreet });
    expect(['gable', 'shed']).toContain(shed.roof.form);
    expect(shed.openings.some((o) => o.kind === 'garage')).toBe(false);
    expect(shed.openings.some((o) => o.kind === 'door')).toBe(true);
    // a LiDAR flat roof on a garage: a low shed; the house's 11 m LiDAR joined to a garage: the garage's own height
    const flatLidar: Roof = { form: 'flat', ridgeAzDeg: 0, eaveM: 3.0, ridgeM: 3.2, groundM: 300, planes: [], pts: 60, source: 'usgs-3dep test', slopeDeg: 2 };
    const gl = one({ fp: fp(0, 0, 6, 6, { role: 'garage' }), roof: flatLidar, lot: southStreet });
    expect(gl.roof.form).toBe('shed');
    const tall: Roof = { ...flatLidar, form: 'gable', eaveM: 8, ridgeM: 11.5, slopeDeg: 35 };
    const gt = one({ fp: fp(0, 0, 6, 6, { role: 'garage' }), roof: tall, lot: southStreet });
    expect(gt.ridge).toBeLessThan(5);
    expect(gt.source.lidar).toBe(false);
    // geometry builds: a roof, no NaN
    const geo = houseGeometry([gl, gt, shed], () => 100);
    expect(geo.roofs.getAttribute('position').count).toBeGreaterThan(0);
    for (const v of geo.walls.getAttribute('position').array as Float32Array) expect(Number.isFinite(v)).toBe(true);
  });

  it('twins: a hip against a party wall is closed (gable up to the ridge) at that end, hipped at the free end', () => {
    // two halves side by side along the street (south), the party wall at x = 7
    const a = fp(0, 0, 7, 10, {}, 'TA'), b = fp(7, 0, 7, 10, {}, 'TB');
    const roof: Roof = { form: 'hip', ridgeAzDeg: 90, eaveM: 6.0, ridgeM: 9.0, groundM: 300, planes: [], pts: 400, source: 'usgs-3dep test', slopeDeg: 30 };
    const look: Look = { wall: 'brick', styleClass: 'old_style', stories: 2 };
    const [sa, sb] = houseSpecs([{ fp: a, look, roof, lot: southStreet }, { fp: b, look, roof, lot: southStreet }], flat);
    for (const s of [sa, sb]) {
      expect(s.roof.form).toBe('hip');
      expect(s.roof.closed).toHaveLength(1);
      expect(Math.abs(s.roof.axis[0])).toBeGreaterThan(0.99); // ridge runs into the party wall
    }
    // A's closed end is its east (party) wall: the wall's middle reaches the ridge; the west (free) end stays at the eave
    const eastMid: P2 = [sa.ring.reduce((m, p) => Math.max(m, p[0]), -Infinity), sa.roof.center[1]];
    const westMid: P2 = [sa.ring.reduce((m, p) => Math.min(m, p[0]), Infinity), sa.roof.center[1]];
    expect(wallTop(sa, eastMid)).toBeCloseTo(sa.ridge, 3);
    expect(wallTop(sa, westMid)).toBeCloseTo(sa.eave, 3);
    // no roofing face stands upright, and the roof reaches the party wall's top
    const g = houseGeometry([sa], () => 100);
    const pos = g.roofs.getAttribute('position'), nor = g.roofs.getAttribute('normal');
    for (let i = 0; i < nor.count; i++) expect(nor.getZ(i)).toBeGreaterThan(0.04);
    let top = -Infinity;
    for (let i = 0; i < pos.count; i++) top = Math.max(top, pos.getZ(i)); // z up
    expect(top).toBeGreaterThan(100 + sa.ridge - 0.3);
    // a detached hip stays hipped all round
    const solo = one({ fp: fp(40, 0, 9, 11, {}, 'S'), look, roof, lot: southStreet });
    expect(solo.roof.closed).toBeUndefined();
    // a row middle (both ends against a party wall) is a gable
    const c = fp(14, 0, 7, 10, {}, 'TC');
    const mid = houseSpecs([{ fp: a, look, roof, lot: southStreet }, { fp: b, look, roof, lot: southStreet }, { fp: c, look, roof, lot: southStreet }], flat)[1];
    expect(mid.roof.form).toBe('gable');
  });

  it('facingEdge needs an edge within 50 degrees of the street', () => {
    const ring: P2[] = [[0, 0], [10, 0], [10, 8], [0, 8]];
    expect(facingEdge(ring, [0, -1])).toBe(0);
    expect(facingEdge(ring, null)).toBeNull();
  });

  it('geometry: finite, one glass quad per opening that fits, all four meshes filled', () => {
    const inputs: HouseInput[] = [
      { fp: fp(0, 0, 8, 12, {}, 'A'), look: { wall: 'brick', styleClass: 'old_style', stories: 2.5, year: 1910, basement: true }, lot: southStreet },
      { fp: fp(8, 0, 8, 12, {}, 'B'), look: { wall: 'frame', styleClass: 'end_row', stories: 2 }, lot: southStreet },
      { fp: fp(30, 0, 14, 9, {}, 'C'), look: { wall: 'stucco', styleClass: 'ranch', stories: 1 }, lot: southStreet },
      { fp: fp(0, 20, 6, 6, { role: 'garage' }, 'A'), lot: southStreet },
    ];
    const g = (x: number, y: number) => 100 + 0.05 * y + 0.02 * x;
    const specs = houseSpecs(inputs, { groundAt: g });
    const geo = houseGeometry(specs, g);
    for (const m of [geo.walls, geo.roofs, geo.trim, geo.glass]) {
      const p = m.getAttribute('position').array;
      expect(p.length).toBeGreaterThan(0);
      for (const v of p) expect(Number.isFinite(v)).toBe(true);
    }
    const ops = specs.reduce((s, x) => s + x.openings.length, 0);
    const glassQuads = geo.glass.getAttribute('position').count / 6;
    expect(glassQuads).toBeGreaterThan(ops * 0.8);
    expect(geo.walls.getAttribute('wallMat').itemSize).toBe(4);
    expect(geo.bounds).toHaveLength(4);
  });

  it('spec JSON: rounded to the millimetre, lon/lat kept to 1e-7', () => {
    const s = one({ fp: fp(0, 0, 8, 12), look: { styleClass: 'colonial', stories: 2 }, lot: southStreet });
    const j = specJson(s) as { lonlat: number[][]; eave: number; v: number };
    expect(j.v).toBe(1);
    expect(j.lonlat[0][0]).toBeCloseTo(s.lonlat[0][0], 6);
    expect(Math.abs(j.eave - s.eave)).toBeLessThan(0.001);
  });
});
