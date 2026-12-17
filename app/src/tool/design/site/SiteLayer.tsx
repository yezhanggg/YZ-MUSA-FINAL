// The yard in the 3D view (lane D15). Mount it inside D3's Canvas: <Design3D><SiteLayer /></Design3D> (three/ passes
// children into its scene). Draws the lot's ground (following the terrain), the lot line and setback lines (dashed),
// the main house and other buildings as simple massing, the lot's trees, and the yard design: decks with posts,
// steps and rails, patios, paths, lawn, gravel and garden beds following the ground, fences, plants and outdoor
// furniture. Blueprint (line art via style/'s pipeline: tags + ink fills) and photo (finishes' textures) both.
// Click a yard piece to select it (useSiteUi). The "whole lot" toggle zooms the 3D camera out to the lot and back.
import { lazy, Suspense, useEffect, useMemo, useRef } from 'react';
import { useThree, type ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import type { BuildCtx, StyleMode } from '../contracts';
import type { DesignDoc, Item } from '../model';
import { useDesign } from '../store';
import { fallbackCtx } from '../three/fallbackStyle';
import { styleCtx } from '../three/lanes';
import { shellMat, type SceneCtx } from '../three/shellMat';
import { inkFillMaterial, hatchOfFinish, hatchSize } from '../style/materials';
import { fenceFinish, surfaceFinish, type SiteFinishDef } from './finishes';
import { boundsOf } from './geom';
import { deckGeometry, drapeLine, fenceGeometry, foundationGeometry, groundGeometry, groundY, massGeometry, surfaceGeometry } from './mesh';
import { getSite, GRADE, type SiteDoc } from './model';
import { sitePiece } from './plants';
import { useSiteUi } from './state';
import { useSiteLot, useSiteSync } from './sync';
import { plainPhoto, sitePhotoMaterial } from './textures';

const INK = '#2b3a9e';

// Photo mode on a real lot: the aerial photo on the ground, leaf-off trees and generated houses (render/), loaded
// only when wanted.
const SiteReal = lazy(() => import('./SiteReal'));
const SELECT = '#e8590c';

// ------------------------------------------------------------------ materials

const bpCache = new Map<string, THREE.Material>();
function blueprintSurface(f: SiteFinishDef | null, fill: 'paper' | 'none' | 'plant' | 'ink' = 'paper'): THREE.Material {
  const hatch = f ? hatchOfFinish(f) : 'none';
  const size = f && hatch !== 'none' ? hatchSize(f, hatch) : undefined;
  const key = `${fill}|${hatch}|${size?.spacing ?? ''}|${size?.length ?? ''}`;
  let m = bpCache.get(key);
  if (!m) {
    m = inkFillMaterial({ fill, hatch, hatchSpacing: size?.spacing, hatchLength: size?.length });
    bpCache.set(key, m);
  }
  return m;
}

const photoMod = { sitePhotoMaterial, plainPhoto };

interface Mats {
  mode: StyleMode;
  ctx: SceneCtx;
  surface(f: SiteFinishDef): THREE.Material;
  ground(inside: boolean): THREE.Material;
  wood(f?: SiteFinishDef): THREE.Material;
  wall: THREE.Material;
  roof: THREE.Material;
  slab: THREE.Material;
  foliage: THREE.Material;
  /** The lot's own trees: paper in blueprint (outlines only), so they do not bury the drawing. */
  canopy: THREE.Material;
  trunk: THREE.Material;
  /** Blueprint: the lot's trees as ink circles. */
  canopyInk: THREE.LineBasicMaterial;
  line: THREE.LineDashedMaterial;
  setback: THREE.LineDashedMaterial;
  select: THREE.LineBasicMaterial;
}

function makeMats(mode: StyleMode, ctx: SceneCtx): Mats {
  const bp = mode === 'blueprint';
  const P = photoMod;
  const lawn = surfaceFinish({ kind: 'lawn' });
  const surface = (f: SiteFinishDef) => (bp || !P ? blueprintSurface(f) : P.sitePhotoMaterial(f));
  return {
    mode,
    ctx,
    surface,
    ground: (inside) => (bp || !P ? shellMat(ctx, 'ground') : inside ? P.sitePhotoMaterial(lawn) : P.sitePhotoMaterial(lawn, { tint: '#c9cbb8' })),
    wood: (f) => (bp || !P ? blueprintSurface(null) : f ? P.sitePhotoMaterial(f) : P.plainPhoto('#8a6a4c', 0.85)),
    wall: bp || !P ? blueprintSurface(null) : P.plainPhoto('#ddd6c9', 0.9),
    roof: bp || !P ? blueprintSurface(null) : P.plainPhoto('#58534e', 0.8),
    slab: bp || !P ? blueprintSurface(null) : P.plainPhoto('#b9b4aa', 0.95),
    foliage: bp ? blueprintSurface(null, 'plant') : ctx.mat('plant'),
    canopy: bp ? blueprintSurface(null) : ctx.mat('plant'),
    trunk: bp ? blueprintSurface(null) : ctx.mat('wood'),
    canopyInk: new THREE.LineBasicMaterial({ color: INK, transparent: true, opacity: 0.5 }),
    line: new THREE.LineDashedMaterial({ color: bp ? INK : '#f4f1ea', dashSize: 0.9, gapSize: 0.45, linewidth: 1, transparent: !bp, opacity: bp ? 1 : 0.95 }),
    setback: new THREE.LineDashedMaterial({ color: bp ? INK : '#ffd27a', dashSize: 0.3, gapSize: 0.3, transparent: true, opacity: bp ? 0.55 : 0.9 }),
    select: new THREE.LineBasicMaterial({ color: SELECT, depthTest: false, transparent: true }),
  };
}

// ------------------------------------------------------------------ helpers

const tag = <T extends THREE.Object3D>(o: T, t: Record<string, unknown>, siteId?: string): T => {
  o.userData.tag = t;
  if (siteId) o.userData.siteId = siteId;
  return o;
};

function mesh(g: THREE.BufferGeometry | null, m: THREE.Material | THREE.Material[], t: Record<string, unknown>, siteId?: string) {
  if (!g) return null;
  const me = new THREE.Mesh(g, m);
  me.castShadow = me.receiveShadow = true;
  return tag(me, t, siteId);
}

function dashed(pts: THREE.Vector3[], m: THREE.LineDashedMaterial) {
  const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), m);
  l.computeLineDistances();
  l.userData.tag = { kind: 'helper' };
  l.raycast = () => undefined;
  return l;
}

function disposeTree(o: THREE.Object3D) {
  o.traverse((x) => {
    const g = (x as THREE.Mesh).geometry;
    if (g) g.dispose();
  });
}

/** Y where a piece stands: on a deck or surface under it, else the ground. */
function standY(site: SiteDoc, fp: { w: number; d: number }, p: { x: number; y: number }, ground: (x: number, y: number) => number): number {
  let y = ground(p.x, p.y);
  for (const s of site.surfaces) {
    if (s.ring.length < 3) continue;
    // cheap inside test
    let inside = false;
    for (let i = 0, j = s.ring.length - 1; i < s.ring.length; j = i++) {
      const a = s.ring[i], b = s.ring[j];
      if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    }
    if (!inside) continue;
    const top = s.kind === 'deck' ? (s.elev ?? -0.05) : ground(p.x, p.y) + (s.elev ?? 0);
    y = Math.max(y, top);
  }
  void fp;
  return y;
}

// ------------------------------------------------------------------ builders

function buildContext(site: SiteDoc, fp: { w: number; d: number }, m: Mats, ground: (x: number, y: number) => number): THREE.Group {
  const g = new THREE.Group();
  g.name = 'site:context';
  if (site.lot && site.lot.length >= 3) {
    // Photo mode on a mapped lot: a wider apron of ground, for the aerial photo and the neighbours' houses.
    const geo = groundGeometry(site, fp, m.mode === 'photo' && site.geo ? 34 : 18);
    const me = new THREE.Mesh(geo, [m.ground(true), m.ground(false)]);
    me.receiveShadow = true;
    tag(me, { kind: 'ground' });
    me.name = 'site:ground';
    g.add(me);
    g.add(dashed(drapeLine(site.lot, ground, 0.04, 0.5, true), m.line));
    for (const s of site.setbacks ?? []) g.add(dashed(drapeLine([s.a, s.b], ground, 0.035, 0.5), m.setback));
  }
  const fnd = foundationGeometry(site, fp);
  if (fnd) g.add(mesh(fnd, m.slab, { kind: 'wall', exterior: true })!);
  for (const b of [...(site.house ? [site.house] : []), ...(site.buildings ?? [])]) {
    const mg = massGeometry(b, ground);
    g.add(mesh(mg.walls, m.wall, { kind: 'wall', exterior: true, id: `site:bld:${b.role}` })!);
    g.add(mesh(mg.roof, m.roof, { kind: 'roof', id: `site:roof:${b.role}` })!);
  }
  // the lot's trees: trunk and a crown (one shape each; many trees)
  // the lot's trees close to it (the tiles reach far past it), each a trunk and a crown
  const lb = site.lot?.length ? boundsOf(site.lot) : null;
  const trees = (site.trees ?? []).filter((t) => !lb || (t.x > lb.minX - 8 && t.x < lb.maxX + 8 && t.y > lb.minY - 8 && t.y < lb.maxY + 8));
  if (trees.length && m.mode === 'blueprint') {
    // Blueprint: each tree an ink canopy circle at crown height over a trunk line, as a site plan draws them, so the
    // lot's trees never bury the drawing under paper.
    const pos: number[] = [];
    const N = 28;
    for (const t of trees) {
      const y = ground(t.x, t.y);
      const h = Math.max(3, t.h), r = Math.max(1, Math.min(t.r, h * 0.45));
      const yc = y + h - Math.min(r, h * 0.36);
      pos.push(t.x, y, t.y, t.x, yc, t.y);
      for (let k = 0; k < N; k++) {
        const a0 = (k / N) * Math.PI * 2, a1 = ((k + 1) / N) * Math.PI * 2;
        pos.push(t.x + Math.cos(a0) * r, yc, t.y + Math.sin(a0) * r, t.x + Math.cos(a1) * r, yc, t.y + Math.sin(a1) * r);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    const ls = new THREE.LineSegments(geo, m.canopyInk);
    ls.userData.tag = { kind: 'helper', id: 'site:trees' };
    ls.raycast = () => undefined;
    g.add(ls);
  } else if (trees.length) {
    const crowns: THREE.BufferGeometry[] = [], trunks: THREE.BufferGeometry[] = [];
    for (const t of trees) {
      const y = ground(t.x, t.y);
      const h = Math.max(3, t.h), r = Math.max(1, Math.min(t.r, h * 0.45));
      const cr = Math.min(r, h * 0.36); // crown half-height
      const trunk = new THREE.CylinderGeometry(Math.max(0.08, r * 0.05), Math.max(0.12, r * 0.07), h - cr, 7);
      trunk.translate(t.x, y + (h - cr) / 2, t.y);
      trunks.push(trunk);
      const crown = new THREE.IcosahedronGeometry(1, 2);
      crown.scale(r, cr, r);
      crown.translate(t.x, y + h - cr, t.y);
      crowns.push(crown);
    }
    const merge = (gs: THREE.BufferGeometry[]) => {
      const out = mergeAll(gs);
      gs.forEach((x) => x.dispose());
      return out;
    };
    g.add(mesh(merge(trunks), m.trunk, { kind: 'item', part: 'wood', id: 'site:trees:trunks' })!);
    g.add(mesh(merge(crowns), m.canopy, { kind: 'item', part: m.mode === 'blueprint' ? 'body' : 'plant', id: 'site:trees' })!);
  }
  return g;
}

function mergeAll(gs: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const parts = gs.map((x) => (x.index ? x.toNonIndexed() : x));
  let n = 0;
  for (const p of parts) n += p.getAttribute('position').count;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3);
  let o = 0;
  for (const p of parts) {
    pos.set(p.getAttribute('position').array as Float32Array, o * 3);
    const nn = p.getAttribute('normal');
    if (nn) nor.set(nn.array as Float32Array, o * 3);
    o += p.getAttribute('position').count;
    if (p !== gs[parts.indexOf(p)]) p.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  return out;
}

function pieceCtx(m: Mats): BuildCtx {
  return m.ctx;
}

function buildDesign(site: SiteDoc, fp: { w: number; d: number }, m: Mats, ground: (x: number, y: number) => number): THREE.Group {
  const g = new THREE.Group();
  g.name = 'site:design';
  // lower surfaces first (lawn under the rest), decks last
  const order = { lawn: 0, garden: 1, gravel: 2, path: 3, patio: 4, deck: 5 } as const;
  for (const s of [...site.surfaces].sort((a, b) => order[a.kind] - order[b.kind])) {
    const f = surfaceFinish(s);
    const lift = order[s.kind] * 0.004; // stacked surfaces do not fight
    if (s.kind === 'deck') {
      const d = deckGeometry(s, ground);
      const grp = tag(new THREE.Group(), { kind: 'item', id: s.id }, s.id);
      const boards = mesh(d.boards, m.surface(f), { kind: 'floor', part: 'wood' }, s.id);
      if (boards) grp.add(boards);
      const frame = mesh(d.frame, m.wood(f), { kind: 'item', part: 'wood' }, s.id);
      if (frame) grp.add(frame);
      const steps = mesh(d.steps, m.surface(f), { kind: 'item', part: 'wood' }, s.id);
      if (steps) grp.add(steps);
      const rail = mesh(d.rail, m.wood(f), { kind: 'item', part: 'wood' }, s.id);
      if (rail) grp.add(rail);
      g.add(grp);
      continue;
    }
    const geo = surfaceGeometry(s, (x, y) => ground(x, y) + lift);
    const me = mesh(geo, m.surface(f), { kind: 'floor', id: s.id }, s.id);
    if (me) g.add(me);
    if (s.kind === 'garden' && m.mode === 'photo') {
      // a few perennials so a planted bed reads as planted
      const b = boundsOf(s.ring);
      const n = Math.min(40, Math.max(3, Math.round(((b.maxX - b.minX) * (b.maxY - b.minY)) / 0.8)));
      const blobs: THREE.BufferGeometry[] = [];
      let seed = s.id.split('').reduce((a, c) => a * 31 + c.charCodeAt(0), 7) >>> 0;
      const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
      for (let i = 0, tries = 0; i < n && tries < n * 6; tries++) {
        const p = { x: b.minX + rnd() * (b.maxX - b.minX), y: b.minY + rnd() * (b.maxY - b.minY) };
        let inside = false;
        for (let a = 0, c = s.ring.length - 1; a < s.ring.length; c = a++) {
          const A = s.ring[a], C = s.ring[c];
          if (A.y > p.y !== C.y > p.y && p.x < ((C.x - A.x) * (p.y - A.y)) / (C.y - A.y) + A.x) inside = !inside;
        }
        if (!inside) continue;
        i++;
        const r = 0.18 + rnd() * 0.22;
        const bl = new THREE.IcosahedronGeometry(1, 1);
        bl.scale(r, r * (0.7 + rnd() * 0.5), r);
        bl.translate(p.x, ground(p.x, p.y) + (s.elev ?? 0.15) + r * 0.5, p.y);
        blobs.push(bl);
      }
      if (blobs.length) g.add(mesh(mergeAll(blobs), m.foliage, { kind: 'item', part: 'plant', id: s.id }, s.id)!);
    }
  }
  for (const f of site.fences) {
    const fin = fenceFinish(f);
    const parts = fenceGeometry(f, ground);
    const grp = tag(new THREE.Group(), { kind: 'item', id: f.id }, f.id);
    const mat = m.mode === 'blueprint' ? blueprintSurface(null) : photoMod ? photoMod.sitePhotoMaterial(fin) : m.wood();
    const p = mesh(parts.posts, mat, { kind: 'item', part: 'wood' }, f.id);
    if (p) grp.add(p);
    const i = mesh(parts.infill, mat, { kind: 'item', part: f.style === 'wire' ? 'metal' : 'wood' }, f.id);
    if (i) grp.add(i);
    g.add(grp);
  }
  const ctx = pieceCtx(m);
  for (const it of site.plants) {
    const c = sitePiece(it.type);
    let o: THREE.Object3D;
    try {
      o = c ? c.build(it as Item, (ctx.forItem ? ctx.forItem(it) : ctx) as BuildCtx) : new THREE.Mesh(new THREE.BoxGeometry(it.size.w, it.size.h, it.size.d).translate(0, it.size.h / 2, 0), ctx.mat('body'));
    } catch (e) {
      console.warn('[site] piece failed', it.type, e);
      continue;
    }
    o.traverse((x) => {
      if ((x as THREE.Mesh).isMesh) {
        x.userData.tag = { ...(x.userData.tag ?? { kind: 'item' }), id: it.id };
        x.userData.siteId = it.id;
        x.castShadow = x.receiveShadow = true;
      }
    });
    o.userData.siteId = it.id;
    o.position.set(it.pos.x, standY(site, fp, it.pos, ground) + (it.elev ?? 0), it.pos.y);
    o.rotation.y = -it.rot;
    g.add(o);
  }
  return g;
}

/** An outline round the selected piece. */
function buildSelection(site: SiteDoc, id: string | null, m: Mats, ground: (x: number, y: number) => number): THREE.Object3D | null {
  if (!id) return null;
  const s = site.surfaces.find((x) => x.id === id);
  const lift = (x: number, y: number) => (s?.kind === 'deck' ? (s.elev ?? -0.05) : ground(x, y)) + 0.06;
  let pts: THREE.Vector3[] = [];
  if (s) pts = drapeLine(s.ring, lift, 0, 0.5, true);
  const f = site.fences.find((x) => x.id === id);
  if (f) pts = drapeLine(f.line, (x, y) => ground(x, y) + f.height + 0.08, 0, 0.5);
  const p = site.plants.find((x) => x.id === id);
  if (p) {
    const r = Math.max(p.size.w, p.size.d) / 2 + 0.1;
    const ring = Array.from({ length: 33 }, (_, i) => ({ x: p.pos.x + Math.cos((i / 32) * Math.PI * 2) * r, y: p.pos.y + Math.sin((i / 32) * Math.PI * 2) * r }));
    pts = drapeLine(ring, (x, y) => ground(x, y) + 0.05, 0, 0.5);
  }
  if (pts.length < 2) return null;
  const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), m.select);
  l.renderOrder = 999;
  l.userData.tag = { kind: 'helper' };
  l.raycast = () => undefined;
  return l;
}

// ------------------------------------------------------------------ framing (the whole lot / the cottage)

function framePoints(doc: DesignDoc, whole: boolean): THREE.Vector3[] {
  const site = getSite(doc);
  const fp = doc.footprint;
  const top = fp.ceiling * (fp.stories === 1 ? 1 : 2) + 2;
  const cottage = [[0, 0], [fp.w, 0], [fp.w, fp.d], [0, fp.d]].flatMap(([x, z]) => [new THREE.Vector3(x, GRADE, z), new THREE.Vector3(x, top, z)]);
  if (!whole || !site.lot) return cottage;
  const pts = [...cottage];
  for (const p of site.lot) pts.push(new THREE.Vector3(p.x, GRADE, p.y));
  if (site.house) for (const p of site.house.ring) pts.push(new THREE.Vector3(p.x, GRADE + site.house.height, p.y));
  return pts;
}

/** Zooms the live camera so the lot (or the cottage) fits, keeping where it looks from and at. */
function SiteFrame() {
  const whole = useSiteUi((s) => s.whole);
  const tick = useSiteUi((s) => s.frameTick);
  const show = useSiteUi((s) => s.show);
  const get = useThree((s) => s.get);
  // The whole lot is framed again when the pane changes size (split to 3D only and back); the cottage view is the
  // 3D view's own to refit.
  const paneKey = useThree((s) => (whole && show ? `${Math.round(s.size.width / 40)}x${Math.round(s.size.height / 40)}` : ''));
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      if (!whole) return; // the 3D view frames the cottage itself
    }
    const { camera, size, invalidate } = get();
    const doc = useDesign.getState().doc;
    const pts = framePoints(doc, whole && show);
    camera.updateMatrixWorld();
    const fwd = new THREE.Vector3();
    camera.getWorldDirection(fwd);
    // what it looks at: the point on its view line nearest the cottage's middle
    const mid = new THREE.Vector3(doc.footprint.w / 2, 0, doc.footprint.d / 2);
    const t = mid.clone().sub(camera.position).dot(fwd);
    const target = camera.position.clone().addScaledVector(fwd, Math.max(1, t));
    const inv = camera.matrixWorldInverse;
    const tv = target.clone().applyMatrix4(inv);
    let mx = 0, my = 0;
    for (const p of pts) {
      const v = p.clone().applyMatrix4(inv);
      mx = Math.max(mx, Math.abs(v.x - tv.x));
      my = Math.max(my, Math.abs(v.y - tv.y));
    }
    const aspect = size.width / Math.max(1, size.height);
    const viewH = Math.max(2 * my, (2 * mx) / aspect) * 1.12;
    if ((camera as THREE.OrthographicCamera).isOrthographicCamera) {
      const o = camera as THREE.OrthographicCamera;
      o.zoom = size.height / Math.max(1, viewH);
      o.updateProjectionMatrix();
    } else {
      const p = camera as THREE.PerspectiveCamera;
      const dist = viewH / 2 / Math.tan((p.fov * Math.PI) / 360);
      p.position.copy(target).addScaledVector(fwd, -dist);
      p.far = Math.max(p.far, dist + 400);
      p.updateProjectionMatrix();
    }
    invalidate();
  }, [whole, tick, show, get, paneKey]);
  return null;
}

// ------------------------------------------------------------------ the layer

export function SiteLayer() {
  useSiteSync();
  const show = useSiteUi((s) => s.show);
  const selection = useSiteUi((s) => s.selection);
  const doc = useDesign((s) => s.doc);
  const mode = useDesign((s) => s.style);
  const invalidate = useThree((s) => s.invalidate);

  const finKey = JSON.stringify(doc.finishes);
  const ctx = useMemo<SceneCtx>(() => (styleCtx(mode, doc) as SceneCtx | null) ?? fallbackCtx(mode), [mode, finKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => (ctx as { dispose?: () => void }).dispose?.(), [ctx]);
  const mats = useMemo(() => makeMats(mode, ctx), [mode, ctx]);
  useEffect(() => () => void (mats.line.dispose(), mats.setback.dispose(), mats.select.dispose(), mats.canopyInk.dispose()), [mats]);

  const site = useMemo(() => getSite(doc), [doc]);
  const fp = useMemo(() => ({ w: doc.footprint.w, d: doc.footprint.d }), [doc.footprint.w, doc.footprint.d]);
  const ground = useMemo(() => (x: number, y: number) => groundY(site, fp, x, y), [site.ground, fp]); // eslint-disable-line react-hooks/exhaustive-deps

  const ctxKey = [site.lot, site.setbacks, site.house, site.buildings, site.trees, site.ground];
  const context = useMemo(() => (show ? buildContext(site, fp, mats, ground) : null), [show, mats, fp, ground, ...ctxKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => void (context && disposeTree(context)), [context]);
  const design = useMemo(() => (show ? buildDesign(site, fp, mats, ground) : null), [show, mats, fp, ground, site.surfaces, site.fences, site.plants]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => void (design && disposeTree(design)), [design]);
  const sel = useMemo(() => (show ? buildSelection(site, selection, mats, ground) : null), [show, site, selection, mats, ground]);
  useEffect(() => () => void (sel && disposeTree(sel)), [sel]);
  useEffect(() => invalidate(), [context, design, sel, invalidate]);

  // The real lot around the yard (photo mode, opened from a lot whose map placement is known).
  const lot = useSiteLot();
  const real = mode === 'photo' && show && !!context && !!site.geo && !!site.lot && !!lot && lot.record.lot.id === site.lotId;

  const pick = (e: ThreeEvent<MouseEvent>) => {
    let o: THREE.Object3D | null = e.object;
    while (o && !o.userData.siteId) o = o.parent;
    if (!o) return;
    e.stopPropagation();
    useSiteUi.getState().select(o.userData.siteId as string);
  };
  const over = (e: ThreeEvent<PointerEvent>) => {
    let o: THREE.Object3D | null = e.object;
    while (o && !o.userData.siteId) o = o.parent;
    if (o) useSiteUi.getState().set({ hover: o.userData.siteId as string });
  };
  const out = () => useSiteUi.getState().set({ hover: null });

  return (
    <>
      <SiteFrame />
      {context && <primitive object={context} />}
      {real && (
        <Suspense fallback={null}>
          <SiteReal context={context!} site={site} ground={ground} record={lot!.record} />
        </Suspense>
      )}
      {design && <primitive object={design} onClick={pick} onPointerOver={over} onPointerOut={out} />}
      {sel && <primitive object={sel} />}
    </>
  );
}

export default SiteLayer;
