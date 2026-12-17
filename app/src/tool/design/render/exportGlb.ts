// Design → GLB for the Blender renderer (tools/blender/render_design.py).
//
//   const { glb, info } = await exportDesignGLB(doc);   // glb: ArrayBuffer (binary glTF)
//
// What it does: mounts the design's 3D scene (three/'s Building + Things, photo materials from style/ at close-up
// detail, full walls and the roof) in a tiny hidden canvas, copies it with its own materials (so the live view's
// shared materials are never touched), names every material `dm<n>` and exports it with three's GLTFExporter
// (colour, roughness, metalness, emissive, colour + normal maps from finishes/).
//
// Everything Blender needs that glTF cannot say travels in the scene's extras (`scenes[0].extras.render`):
//   doc        the DesignDoc itself
//   mats       per material name: the Part slot, the mesh kind (wall/floor/roof/item/opening), the box projection
//              (style/ maps textures in metres by a box projection in the shader, so the GLB's UVs are not the
//              ones used; Blender rebuilds the same projection from boxScale x repeat), bump strength, opacity
//   rooms      per room: name, kind, level, floor height, the floor polygon inside the walls (plan metres)
//   openings   windows and doors in plan metres with their wall's outward normal (window light portals)
// Axes in extras are PLAN axes (x right, y down, metres). Blender = (x, -y, up).
import { createElement, useLayoutEffect, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Canvas } from '@react-three/fiber';
import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import type { Part } from '../contracts';
import { levelZ, type DesignDoc, type Opening } from '../model';
import { roomLoop } from '../geometry';
import { Building } from '../three/Building';
import { Things } from '../three/Things';
import { noEvents } from '../three/events';
import { fallbackCtx } from '../three/fallbackStyle';
import { DEFAULT_CUTAWAY, viewSpec } from '../three/sceneView';
import { AXON_DIR } from '../three/cameraMath';
import type { SceneCtx } from '../three/shellMat';
import { endsOf, exteriorCentre, outsideOf } from '../three/wallMesh';
import { makeBuildCtx } from '../style';

export interface RenderMat {
  part?: Part | string;
  kind?: string;
  exterior?: boolean;
  /** Box projection scale (1 / metres per tile); textures then repeat by `repeat`. Absent = use the GLB's UVs. */
  boxScale?: number;
  repeat?: [number, number];
  offset?: [number, number];
  normalRepeat?: [number, number];
  /** Bump from the colour map (style/ patterns without a normal map). */
  bump?: number;
  opacity?: number;
  emissive?: number;
}

export interface RenderRoom { id: string; name: string; kind: string; level: number; z: number; poly: { x: number; y: number }[] }
export interface RenderOpening { id: string; kind: Opening['kind']; type: string; level: number; z: number; x: number; y: number; nx: number; ny: number; width: number; height: number; sill: number }

export interface RenderInfo {
  version: 1;
  doc: DesignDoc;
  mats: Record<string, RenderMat>;
  rooms: RenderRoom[];
  openings: RenderOpening[];
  levels: { level: number; z: number; ceiling: number }[];
  /** The dollhouse cut (group "cutaway"): height above the top level's floor and the axon camera direction. */
  cutaway: { h: number; level: number; theta: number; phi: number };
  exportedAt: string;
}

export interface ExportResult { glb: ArrayBuffer; info: RenderInfo; ms: number }

const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

/** A child placed last in the tree: its layout effect runs after every sibling's objects exist. */
function Ready({ onReady }: { onReady: () => void }) {
  useLayoutEffect(() => onReady(), [onReady]);
  return null;
}

/** Reads the box-projection scale a style/ material was compiled with (its onBeforeCompile sets the uniform). */
function boxScaleOf(m: THREE.Material): number | undefined {
  const key = (m as { customProgramCacheKey?: () => string }).customProgramCacheKey?.();
  if (!key || !/boxmap/.test(key) || !m.onBeforeCompile) return undefined;
  const sh = { uniforms: {} as Record<string, { value: number }>, vertexShader: '', fragmentShader: '' };
  try {
    (m.onBeforeCompile as unknown as (s: typeof sh) => void)(sh);
  } catch {
    return undefined;
  }
  const v = sh.uniforms.boxScale?.value;
  return typeof v === 'number' && isFinite(v) ? v : undefined;
}

const pair = (v: THREE.Vector2): [number, number] => [+v.x.toFixed(5), +v.y.toFixed(5)];

/** The room polygons, openings and level heights the Blender cameras and lights are placed from. */
function sceneFacts(doc: DesignDoc): Pick<RenderInfo, 'rooms' | 'openings' | 'levels'> {
  const rooms: RenderRoom[] = [];
  for (const r of doc.rooms) {
    let poly: { x: number; y: number }[] = [];
    try {
      const f = roomLoop(doc, r);
      poly = (f?.inner?.length ? f.inner : f?.poly ?? []).map((p) => ({ x: +p.x.toFixed(4), y: +p.y.toFixed(4) }));
    } catch {
      /* a room the walls do not close: no polygon */
    }
    rooms.push({ id: r.id, name: r.name, kind: r.kind, level: r.level, z: levelZ(doc, r.level), poly });
  }
  const walls = new Map(doc.walls.map((w) => [w.id, w] as const));
  const openings: RenderOpening[] = [];
  for (const o of doc.openings) {
    const w = walls.get(o.wallId);
    if (!w) continue;
    const dx = w.b.x - w.a.x, dy = w.b.y - w.a.y;
    const L = Math.hypot(dx, dy) || 1;
    const ux = dx / L, uy = dy / L;
    // Left normal of a→b in plan (y down): (uy, -ux). outsideOf says which side is outside (1 = left).
    let side = 1;
    try {
      side = outsideOf(w, exteriorCentre(doc, w.level)) || 1;
    } catch {
      /* keep left */
    }
    openings.push({
      id: o.id, kind: o.kind, type: o.type, level: w.level, z: levelZ(doc, w.level),
      x: w.a.x + ux * o.t, y: w.a.y + uy * o.t, nx: uy * side, ny: -ux * side,
      width: o.width, height: o.height, sill: o.sill,
    });
  }
  const lv = new Set<number>([0, ...doc.walls.map((w) => w.level)]);
  const levels = [...lv].sort((a, b) => a - b).map((l) => ({ level: l, z: levelZ(doc, l), ceiling: doc.footprint.ceiling }));
  return { rooms, openings, levels };
}

/** Copy of the built scene with its own materials (named dm<n>) and the facts Blender needs about each. */
function prepare(root: THREE.Object3D): { copy: THREE.Object3D; mats: Record<string, RenderMat> } {
  const copy = root.clone(true);
  const mats: Record<string, RenderMat> = {};
  const seen = new Map<string, THREE.Material>();
  let n = 0;
  const drop: THREE.Object3D[] = [];
  const cutGroup = copy.getObjectByName('cutaway');
  cutGroup?.traverse((o) => {
    const k = (o.userData as { tag?: { kind?: string } }).tag?.kind;
    if ((o as THREE.Mesh).isMesh && k !== 'wall' && k !== 'opening') drop.push(o);
  });
  copy.traverse((o) => {
    const tag = (o.userData as { tag?: { kind?: string; part?: string; exterior?: boolean } }).tag;
    if (drop.includes(o)) return;
    if (tag?.kind === 'helper' || (o as THREE.LineSegments).isLineSegments || (o as THREE.Line).isLine || (o as THREE.Points).isPoints) {
      drop.push(o);
      return;
    }
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (!mesh.visible) return;
    const one = (m: THREE.Material): THREE.Material => {
      const part = (m.userData as { inkPart?: string }).inkPart ?? tag?.part;
      const key = `${m.uuid}|${tag?.kind ?? ''}|${part ?? ''}|${tag?.exterior ? 1 : 0}`;
      const had = seen.get(key);
      if (had) return had;
      const c = m.clone();
      c.onBeforeCompile = () => {};
      const name = `dm${n++}`;
      c.name = name;
      c.userData = {};
      const s = m as THREE.MeshStandardMaterial & THREE.MeshPhysicalMaterial;
      const box = boxScaleOf(m);
      const info: RenderMat = { kind: tag?.kind, part, exterior: tag?.exterior || undefined };
      if (box !== undefined) info.boxScale = +box.toFixed(5);
      if (s.map) {
        info.repeat = pair(s.map.repeat);
        if (s.map.offset.x || s.map.offset.y) info.offset = pair(s.map.offset);
      }
      if (s.normalMap) info.normalRepeat = pair(s.normalMap.repeat);
      if (s.bumpMap) info.bump = s.bumpScale;
      if (m.transparent && m.opacity < 1) info.opacity = m.opacity;
      if (s.emissive && s.emissiveIntensity > 0 && s.emissive.getHex() !== 0) info.emissive = s.emissiveIntensity;
      mats[name] = info;
      seen.set(key, c);
      return c;
    };
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(one) : one(mesh.material);
    if (!mesh.name) mesh.name = `${tag?.kind ?? 'mesh'}${tag?.part ? '.' + tag.part : ''}`;
  });
  drop.forEach((o) => o.parent?.remove(o));
  // userData that is not plain JSON (functions, THREE objects) would make the exporter warn; keep the tag only.
  copy.traverse((o) => {
    const u = o.userData as Record<string, unknown>;
    const tag = u.tag;
    o.userData = tag ? { tag: JSON.parse(JSON.stringify(tag)) } : {};
  });
  return { copy, mats };
}

/**
 * Build the design's scene off screen and export it as binary glTF with the renderer's facts in the scene extras.
 * Browser only (it needs WebGL for the r3f root). About 0.3–2 s for a furnished cottage.
 */
export async function exportDesignGLB(doc: DesignDoc, opts: { timeoutMs?: number; cutaway?: number } = {}): Promise<ExportResult> {
  const t0 = performance.now();
  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = 'position:fixed;left:-10000px;top:0;width:64px;height:64px;pointer-events:none;opacity:0';
  document.body.appendChild(host);
  const root = createRoot(host);
  // Close-up detail (lod 2): finer catalog geometry and 1024 px pattern textures. Photo materials always.
  let ctx: SceneCtx;
  try {
    ctx = makeBuildCtx('photo', doc.finishes, 2) as SceneCtx;
  } catch {
    ctx = fallbackCtx('photo') as SceneCtx;
  }
  const spec = viewSpec(doc, { cutaway: null, level: 0, camera: 'orbit' }, 0);
  // The dollhouse: the 3D view's own cut-away (low front + interior walls, full back walls, windows cut with them)
  // for the axon direction, top level. Only its walls and openings are kept (group "cutaway").
  const levelsAll = spec.levels;
  const cutSpec = viewSpec(doc, { cutaway: opts.cutaway ?? DEFAULT_CUTAWAY, level: levelsAll[levelsAll.length - 1] ?? 0, camera: 'axon' }, AXON_DIR.theta);
  const ends = endsOf(doc.walls);
  try {
    const group = await new Promise<THREE.Group>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('3D scene did not build in time')), opts.timeoutMs ?? 20000);
      let g: THREE.Group | null = null;
      const done = () => {
        if (!g) return;
        clearTimeout(timer);
        resolve(g);
      };
      const tree: ReactNode = createElement(
        Canvas,
        { frameloop: 'never', dpr: 1, gl: { antialias: false, preserveDrawingBuffer: false }, style: { width: 64, height: 64 } },
        createElement(
          'group',
          { name: 'design-root', ref: (v: THREE.Group | null) => void (g = v) },
          createElement(
            'group',
            { name: 'full' },
            createElement(Building, { doc, spec, ends, ctx, edges: false, ev: noEvents }),
            createElement(Things, { doc, spec, ctx, blueprint: false, edges: false, ev: noEvents }),
          ),
          createElement(
            'group',
            { name: 'cutaway' },
            createElement(Building, { doc, spec: cutSpec, ends, ctx, edges: false, ev: noEvents }),
            createElement(Things, { doc, spec: cutSpec, ctx, blueprint: false, edges: false, ev: noEvents }),
          ),
        ),
        createElement(Ready, { onReady: done }),
      );
      root.render(tree);
    });
    await nextFrame();
    await nextFrame();
    group.updateMatrixWorld(true);
    const { copy, mats } = prepare(group);
    const scene = new THREE.Scene();
    scene.name = doc.name || 'design';
    scene.add(copy);
    const cutaway = { h: cutSpec.cut?.h ?? DEFAULT_CUTAWAY, level: cutSpec.cut?.level ?? 0, theta: AXON_DIR.theta, phi: AXON_DIR.phi };
    const info: RenderInfo = { version: 1, doc, mats, ...sceneFacts(doc), cutaway, exportedAt: new Date().toISOString() };
    scene.userData = { render: info };
    const glb = (await new GLTFExporter().parseAsync(scene, { binary: true, onlyVisible: true, maxTextureSize: 2048 })) as ArrayBuffer;
    return { glb, info, ms: Math.round(performance.now() - t0) };
  } finally {
    root.unmount();
    host.remove();
    (ctx as { dispose?: () => void }).dispose?.();
  }
}

/** A file-name-safe slug for a design. */
export const renderSlug = (doc: Pick<DesignDoc, 'name' | 'id'>) =>
  (doc.name || doc.id || 'design').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'design';
