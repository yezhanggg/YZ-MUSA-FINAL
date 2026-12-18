// Materials for both looks, behind BuildCtx (contracts.ts):
// - Blueprint: InkFill, a flat paper (or ink) fill with a very soft light-facing shade and, for floors, an
//   optional hatch drawn in world metres with anti-aliased lines (planks, grid, diagonal, dots). The outlines are
//   not part of the materials: the blueprint pass draws them from the scene (blueprint.ts).
// - Photo: physically based materials from the finish (colour, roughness, metalness, a procedural pattern texture
//   mapped in metres by a box projection, so planks keep their size on any surface), or the Part's default look.
// Materials are cached by what they look like and counted per context; ctx.dispose() lets go of a context's share
// and a material is disposed when no context holds it.
import * as THREE from 'three';
import type { BuildCtx, Finish, MeshTag, Part, StyleMode } from '../contracts';
import type { DesignDoc, FinishId, Item } from '../model';
import { finishOf, finishTexSet, hasFinishes, standardFinish } from './finishLink';
import { BLUEPRINT_LOOK, PART_PBR, SHELL_PBR, type PbrLook } from './palette';
import { PATTERN_BUMP, PATTERN_SCALE, patternTexture, type PatternKind } from './patterns';
import { fillOfPart, type InkFill } from './tags';

export type Lod = 0 | 1 | 2;
export type Hatch = 'none' | 'planks' | 'grid' | 'diag' | 'dots';
const HATCH_CODE: Record<Hatch, number> = { none: 0, planks: 1, grid: 2, diag: 3, dots: 4 };
/** Hatch spacing in metres (planks: board width; grid: tile size). */
export const HATCH_SPACING: Record<Hatch, number> = { none: 1, planks: 0.18, grid: 0.6, diag: 0.12, dots: 0.15 };

// ------------------------------------------------------------------ blueprint fill

const INK_VERT = /* glsl */ `
#include <common>
#include <batching_pars_vertex>
#include <normal_pars_vertex>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
#include <logdepthbuf_pars_vertex>
#include <clipping_planes_pars_vertex>
varying vec3 vWorldPos;
#ifdef FLAT_SHADED
varying vec3 vViewPosition;
#endif
void main() {
  #include <batching_vertex>
  #include <beginnormal_vertex>
  #include <morphinstance_vertex>
  #include <morphnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <defaultnormal_vertex>
  #include <normal_vertex>
  #include <begin_vertex>
  #include <morphtarget_vertex>
  #include <skinning_vertex>
  #include <project_vertex>
  #include <logdepthbuf_vertex>
  #include <clipping_planes_vertex>
  vec4 wp = vec4(transformed, 1.0);
  #ifdef USE_BATCHING
  wp = batchingMatrix * wp;
  #endif
  #ifdef USE_INSTANCING
  wp = instanceMatrix * wp;
  #endif
  vWorldPos = (modelMatrix * wp).xyz;
  #ifdef FLAT_SHADED
  vViewPosition = -mvPosition.xyz;
  #endif
}`;

const INK_FRAG = /* glsl */ `
uniform vec3 color;
uniform vec3 ink;
uniform float opacity;
uniform float shade;
uniform float hatchKind;
uniform float hatchSpacing;
uniform float hatchLength;
uniform float hatchAlpha;
uniform float hatchWidth;
varying vec3 vWorldPos;
#ifdef FLAT_SHADED
varying vec3 vViewPosition;
#endif
#include <common>
#include <normal_pars_fragment>
#include <logdepthbuf_pars_fragment>
#include <clipping_planes_pars_fragment>

// Coverage of lines every 'period' metres along 'c' (anti-aliased, 'w' pixels wide), fading out when they get dense.
float lines(float c, float period, float w) {
  float aa = max(fwidth(c), 1e-6);
  float d = abs(fract(c / period + 0.5) - 0.5) * period;
  float l = 1.0 - smoothstep(0.5 * w * aa, (0.5 * w + 1.0) * aa, d);
  return l * (1.0 - smoothstep(0.1, 0.22, aa / period));
}

// Hatches are drawn on faces that look up (a floor's top, not its edges).
float hatch(vec3 p, vec3 n) {
  float k = hatchKind;
  if (k < 0.5 || n.y < 0.7) return 0.0;
  vec2 q = p.xz;
  float s = hatchSpacing;
  if (k < 1.5) {
    // planks along x, boards s wide, end joints every hatchLength staggered per row
    float row = floor(q.y / s);
    float off = fract(sin(row * 12.9898) * 43758.5453) * hatchLength;
    float seam = lines(q.y, s, hatchWidth);
    float joint = lines(q.x + off, hatchLength, hatchWidth);
    float inRow = abs(fract(q.y / s) - 0.5) < 0.47 ? 1.0 : 0.0;
    return max(seam, joint * inRow * 0.8);
  }
  if (k < 2.5) return max(lines(q.x, s, hatchWidth), lines(q.y, s, hatchWidth));
  if (k < 3.5) return lines((q.x + q.y) * 0.70710678, s, hatchWidth);
  vec2 g = fract(q / s) - 0.5;
  float aa = max(fwidth(q.x), 1e-6);
  float r = length(g) * s;
  return (1.0 - smoothstep(0.9 * aa, 1.9 * aa, r)) * (1.0 - smoothstep(0.1, 0.22, aa / s));
}

void main() {
  #include <clipping_planes_fragment>
  #include <logdepthbuf_fragment>
  #include <normal_fragment_begin>
  vec3 nw = normalize(inverseTransformDirection(normal, viewMatrix));
  vec3 L = normalize(vec3(-0.35, 1.0, 0.55));
  float v = 0.5 + 0.5 * dot(nw, L);
  vec3 c = color * (1.0 - shade * (1.0 - v));
  float h = hatch(vWorldPos, nw) * hatchAlpha;
  // mixed in display space, like ink on paper
  c = sRGBTransferEOTF(vec4(mix(sRGBTransferOETF(vec4(c, 1.0)).rgb, sRGBTransferOETF(vec4(ink, 1.0)).rgb, h), 1.0)).rgb;
  gl_FragColor = vec4(c, opacity);
  #include <colorspace_fragment>
}`;

export interface InkFillOpts {
  fill: InkFill;
  hatch?: Hatch;
  hatchSpacing?: number;
  /** Planks: length between end joints, metres. */
  hatchLength?: number;
  ink?: string;
  paper?: string;
  shade?: number;
  glassTint?: number;
  opacity?: number;
}

/** The blueprint fill material: paper (or ink) with a soft shade, optional floor hatch. */
export function inkFillMaterial(o: InkFillOpts): THREE.ShaderMaterial {
  const look = BLUEPRINT_LOOK;
  const ink = new THREE.Color(o.ink ?? look.ink);
  const paper = new THREE.Color(o.paper ?? look.paper);
  const color = o.fill === 'ink' || o.fill === 'plant' ? ink.clone() : o.fill === 'glass' ? paper.clone().lerp(ink, o.glassTint ?? look.glassTint) : paper.clone();
  const hatch = o.hatch ?? 'none';
  const m = new THREE.ShaderMaterial({
    name: `ink-${o.fill}${hatch !== 'none' ? `-${hatch}` : ''}`,
    vertexShader: INK_VERT,
    fragmentShader: INK_FRAG,
    uniforms: {
      color: { value: color },
      ink: { value: ink },
      opacity: { value: o.opacity ?? 1 },
      shade: { value: o.fill === 'paper' || o.fill === 'glass' ? (o.shade ?? look.shade) : 0 },
      hatchKind: { value: HATCH_CODE[hatch] },
      hatchSpacing: { value: o.hatchSpacing ?? HATCH_SPACING[hatch] },
      hatchLength: { value: o.hatchLength ?? 1.2 },
      hatchAlpha: { value: look.hatch },
      hatchWidth: { value: 1.0 },
    },
    side: THREE.FrontSide,
    clipping: true,
    transparent: (o.opacity ?? 1) < 1,
    toneMapped: false,
    fog: false,
  });
  // Shade by the true face normal: rounded catalog edges (smoothed normals) then stay one even tone instead of a
  // thin gradient band that flickers when it is a pixel wide.
  (m as unknown as { flatShading: boolean }).flatShading = true;
  m.userData.inkFill = o.fill;
  return m;
}

// ------------------------------------------------------------------ photo

/**
 * Map textures in metres by a box projection in the mesh's own (scaled) frame, so patterns keep their real size
 * whatever UVs the geometry has. `metresPerTile` 1 = plain metres (finishes/ textures carry their own repeat).
 */
function boxMap(m: THREE.MeshStandardMaterial, metresPerTile: number) {
  const scale = { value: 1 / Math.max(1e-3, metresPerTile) };
  m.onBeforeCompile = (sh) => {
    sh.uniforms.boxScale = scale;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float boxScale;').replace(
      '#include <uv_vertex>',
      /* glsl */ `#include <uv_vertex>
      {
        vec3 sc = vec3(length(modelMatrix[0].xyz), length(modelMatrix[1].xyz), length(modelMatrix[2].xyz));
        vec3 lp = position * sc;
        vec3 an = abs(normal);
        vec2 buv = (an.y > max(an.x, an.z) ? lp.xz : (an.x > an.z ? lp.zy : lp.xy)) * boxScale;
        #ifdef USE_MAP
        vMapUv = (mapTransform * vec3(buv, 1.0)).xy;
        #endif
        #ifdef USE_BUMPMAP
        vBumpMapUv = (bumpMapTransform * vec3(buv, 1.0)).xy;
        #endif
        #ifdef USE_ROUGHNESSMAP
        vRoughnessMapUv = (roughnessMapTransform * vec3(buv, 1.0)).xy;
        #endif
        #ifdef USE_NORMALMAP
        vNormalMapUv = (normalMapTransform * vec3(buv, 1.0)).xy;
        #endif
      }`,
    );
  };
  m.customProgramCacheKey = () => 'ds-boxmap';
}

const TEX_SIZE: Record<Lod, number> = { 0: 128, 1: 512, 2: 1024 };

interface TexEntry { tex: THREE.Texture; refs: number }
const textures = new Map<string, TexEntry>();

function acquireTexture(key: string, make: () => THREE.Texture | null): THREE.Texture | null {
  const e = textures.get(key);
  if (e) {
    e.refs++;
    return e.tex;
  }
  const tex = make();
  if (tex) textures.set(key, { tex, refs: 1 });
  return tex;
}
function releaseTexture(tex: THREE.Texture) {
  for (const [k, e] of textures)
    if (e.tex === tex && --e.refs <= 0) {
      e.tex.dispose();
      textures.delete(k);
    }
}

interface PhotoSpec extends PbrLook {
  pattern?: PbrLook['pattern'];
  finishPattern?: Finish['pattern'];
  scale?: number;
  finish?: Finish | null;
}

function photoMaterial(spec: PhotoSpec, lod: Lod): { mat: THREE.Material; tex: THREE.Texture[] } {
  const owned: THREE.Texture[] = [];
  const glassy = spec.opacity !== undefined && spec.opacity < 1;
  const m = glassy
    ? new THREE.MeshPhysicalMaterial({ color: spec.color, roughness: spec.roughness, metalness: 0, transparent: true, opacity: spec.opacity, depthWrite: false, side: THREE.DoubleSide, ior: 1.5, specularIntensity: 1 })
    : new THREE.MeshStandardMaterial({ color: spec.color, roughness: spec.roughness, metalness: spec.metalness ?? 0 });
  if (spec.doubleSide) m.side = THREE.DoubleSide;
  if (spec.emissive) {
    m.emissive = new THREE.Color(spec.emissive.color);
    m.emissiveIntensity = spec.emissive.intensity;
  }
  const kind = (spec.finishPattern && spec.finishPattern !== 'none' ? spec.finishPattern : spec.pattern) as PatternKind | undefined;
  // finishes/'s own textures (colour + normal map, painted to real size, shared): UVs in metres.
  const set = lod > 0 && !glassy && spec.finish ? finishTexSet(spec.finish) : null;
  if (set?.metric) {
    m.map = set.map;
    m.color.set('#ffffff');
    if (set.normalMap) {
      m.normalMap = set.normalMap;
      m.normalScale.setScalar(set.normalScale ?? 1);
    }
    boxMap(m, 1);
  } else if (kind && lod > 0 && !glassy) {
    const size = TEX_SIZE[lod];
    const tex = acquireTexture(`${spec.finish?.id ?? ''}|${kind}|${spec.color}|${size}`, () => (set ? set.map : patternTexture(kind, spec.color, size)));
    if (tex) {
      owned.push(tex);
      m.map = tex;
      m.color.set('#ffffff');
      const bump = PATTERN_BUMP[kind];
      if (bump) {
        m.bumpMap = tex;
        m.bumpScale = bump;
      }
      boxMap(m, spec.scale ?? PATTERN_SCALE[kind] ?? 1);
    }
  }
  return { mat: m, tex: owned };
}

const pbrOfFinish = (f: Finish): PhotoSpec => ({
  color: f.color,
  roughness: f.roughness,
  metalness: f.metalness,
  finishPattern: f.pattern,
  scale: f.patternScale,
  finish: f,
});

// ------------------------------------------------------------------ the cache

interface MatEntry { mat: THREE.Material; refs: number; tex: THREE.Texture[] }
const mats = new Map<string, MatEntry>();

// Let go of by every context, a material waits here a while before it is disposed: switching Blueprint / Photo and
// back (or a rebuild that drops and takes the same looks again) then reuses it and its compiled shader program
// instead of compiling every program again, which can stall the page for seconds on a busy GPU.
const WARM_MS = 120_000;
const WARM_MAX = 400;
const warm = new Map<string, MatEntry & { at: number }>();
let sweepTimer: ReturnType<typeof setTimeout> | undefined;
function sweep() {
  sweepTimer = undefined;
  const now = Date.now();
  for (const [k, e] of warm)
    if (now - e.at >= WARM_MS || warm.size > WARM_MAX) {
      warm.delete(k);
      e.mat.dispose();
      e.tex.forEach(releaseTexture);
    }
  if (warm.size) later();
}
function later() {
  if (sweepTimer || typeof setTimeout !== 'function') return;
  sweepTimer = setTimeout(sweep, WARM_MS / 4);
  (sweepTimer as { unref?: () => void }).unref?.(); // node (tests): never keeps the process up
}

function acquire(key: string, make: () => { mat: THREE.Material; tex?: THREE.Texture[] }): THREE.Material {
  const e = mats.get(key);
  if (e) {
    e.refs++;
    return e.mat;
  }
  const w = warm.get(key);
  if (w) {
    warm.delete(key);
    mats.set(key, { mat: w.mat, refs: 1, tex: w.tex });
    return w.mat;
  }
  const { mat, tex = [] } = make();
  mat.userData.inkKey = key;
  mats.set(key, { mat, refs: 1, tex });
  return mat;
}
function release(key: string) {
  const e = mats.get(key);
  if (!e || --e.refs > 0) return;
  mats.delete(key);
  warm.set(key, { ...e, at: Date.now() });
  if (warm.size > WARM_MAX) sweep();
  else later();
}

/** How many cached materials and textures are alive (tests, perf readout); `warm`: let go of, kept for reuse a while. */
export const cacheStats = () => ({ materials: mats.size, textures: textures.size, warm: warm.size });

// ------------------------------------------------------------------ BuildCtx

type ShellFinishes = DesignDoc['finishes'];

export interface StyleCtx extends BuildCtx {
  readonly mode: StyleMode;
  /** Material for a building surface (walls, floors, ceilings, roof, ground, opening trim). */
  tag(tag: MeshTag, finish?: FinishId): THREE.Material;
  /**
   * A context for one item: blueprint item.accent draws every part (glass aside) in solid ink; photo mirrors (type
   * containing 'mirror') get a true mirror for their glass.
   */
  forItem(item: Pick<Item, 'accent' | 'finish'> & { type?: string }): BuildCtx;
  /** Let go of this context's materials (disposed when no other context holds them). */
  dispose(): void;
}

function blueprintKey(fill: InkFill, hatch: Hatch = 'none', size?: { spacing: number; length: number }) {
  return `bp|${fill}|${hatch}${size ? `|${size.spacing.toFixed(3)}|${size.length.toFixed(2)}` : ''}`;
}

function blueprintMat(fill: InkFill, hatch: Hatch = 'none', size?: { spacing: number; length: number }) {
  return { mat: inkFillMaterial({ fill, hatch, hatchSpacing: size?.spacing, hatchLength: size?.length }) };
}

/** Photo mode: the finishes/ finish a slot wears when the item has none (only when finishes/ is loaded). */
const PART_FINISH: Partial<Record<Part, FinishId>> = {
  wood: 'wood.oak', fabric: 'fabric.linen', leather: 'fabric.leather', metal: 'metal.black', stone: 'counter.quartz',
};

const HATCH_OF_PATTERN: Partial<Record<NonNullable<Finish['pattern']>, Hatch>> = { plank: 'planks', herringbone: 'planks', tile: 'grid', board: 'planks', stone: 'none', carpet: 'dots' };

/** The floor hatch for a finish (its plan hatch, else one from its pattern), sized from its boards or tiles. */
export function hatchOfFinish(f: Finish | null | undefined): Hatch {
  if (!f) return 'none';
  if (f.hatch === 'planks' || f.hatch === 'grid' || f.hatch === 'diag' || f.hatch === 'dots') return f.hatch;
  if (f.hatch === 'none') return 'none';
  return (f.pattern && HATCH_OF_PATTERN[f.pattern]) || 'none';
}

/** Hatch spacing and plank length from finishes/'s texture recipe (board width, tile size), when it has one. */
export function hatchSize(f: Finish | null | undefined, h: Hatch): { spacing: number; length: number } {
  const tex = (f as { tex?: { t?: string; w?: number; l?: number; s?: number; h?: number } } | null | undefined)?.tex;
  const ok = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && v >= lo && v <= hi;
  let spacing = HATCH_SPACING[h];
  let length = 1.2;
  if (h === 'planks' && tex?.t === 'plank') {
    if (ok(tex.w, 0.05, 0.4)) spacing = tex.w;
    if (ok(tex.l, 0.3, 3)) length = tex.l;
  } else if (h === 'planks' && tex?.t === 'herring') {
    if (ok(tex.w, 0.04, 0.3)) spacing = tex.w;
    if (ok(tex.l, 0.2, 1.2)) length = tex.l;
  } else if (h === 'grid') {
    const s = tex?.w ?? tex?.s;
    if (ok(s, 0.05, 1.5)) spacing = s;
  }
  return { spacing, length };
}

/**
 * The material factory for catalog builds and the 3D scene. One per (mode, doc finishes, lod); dispose the old
 * one after the scene has been rebuilt with the new one.
 */
export function makeBuildCtx(mode: StyleMode, finishes: ShellFinishes = {}, lod: Lod = 1): StyleCtx {
  const held = new Map<string, THREE.Material>();
  let alive = true;
  // One share per key per context; a disposed context still answers (for a late build) but holds nothing.
  const take = (key: string, make: () => { mat: THREE.Material; tex?: THREE.Texture[] }) => {
    const had = held.get(key);
    if (had) return had;
    const m = acquire(key, make);
    if (alive) held.set(key, m);
    else queueMicrotask(() => release(key));
    return m;
  };

  const mat = (part: Part, finish?: FinishId): THREE.Material => {
    if (mode === 'blueprint') {
      const fill = fillOfPart(part);
      const m = take(blueprintKey(fill), () => blueprintMat(fill));
      return m;
    }
    const f = part === 'glass' || part === 'light' || part === 'water' ? null : finishOf(finish ?? (hasFinishes() ? PART_FINISH[part] : undefined));
    const key = `ph|${part}|${f?.id ?? ''}|${lod}`;
    return take(key, () => {
      const r = photoMaterial(f ? { ...PART_PBR[part], ...pbrOfFinish(f), pattern: PART_PBR[part].pattern } : PART_PBR[part], lod);
      r.mat.userData.inkPart = part;
      r.mat.userData.inkFill = fillOfPart(part);
      return r;
    });
  };

  const tag = (t: MeshTag, finish?: FinishId): THREE.Material => {
    if (mode === 'blueprint') {
      if (t.kind === 'ground') return take(blueprintKey('none'), () => blueprintMat('none'));
      if (t.kind === 'item' || t.kind === 'opening') return mat(t.part ?? 'body', finish);
      const ff = t.kind === 'floor' && t.part !== 'wood' ? finishOf(finish ?? finishes.defaultFloor ?? standardFinish('floor')) : null;
      const hatch = hatchOfFinish(ff);
      const size = hatch !== 'none' ? hatchSize(ff, hatch) : undefined;
      return take(blueprintKey('paper', hatch, size), () => blueprintMat('paper', hatch, size));
    }
    if (t.kind === 'item') return mat(t.part ?? 'body', finish);
    const shell = (() => {
      switch (t.kind) {
        case 'wall':
          return t.exterior
            ? { id: finish ?? finishes.exterior ?? standardFinish('exterior'), base: SHELL_PBR.wallOutside }
            : { id: finish ?? finishes.defaultWall ?? standardFinish('wall'), base: SHELL_PBR.wallInside };
        case 'floor':
          return { id: finish ?? finishes.defaultFloor ?? standardFinish('floor'), base: SHELL_PBR.floor };
        case 'roof':
          return { id: finish ?? finishes.roof ?? standardFinish('roof'), base: SHELL_PBR.roof };
        case 'ceiling':
          return { id: finish ?? standardFinish('ceiling'), base: SHELL_PBR.ceiling };
        case 'opening':
          return { id: finish ?? finishes.trim ?? standardFinish('trim'), base: SHELL_PBR.trim };
        default:
          return { id: finish, base: SHELL_PBR.ground };
      }
    })();
    const f = finishOf(shell.id);
    const key = `ph|tag:${t.kind}${t.exterior ? ':ext' : ''}|${f?.id ?? ''}|${lod}`;
    return take(key, () => {
      const b = shell.base as { color: string; roughness: number; pattern?: Finish['pattern']; patternScale?: number };
      const spec: PhotoSpec = f ? pbrOfFinish(f) : { color: b.color, roughness: b.roughness, finishPattern: b.pattern, scale: b.patternScale };
      const r = photoMaterial(spec, lod);
      r.mat.userData.inkFill = t.kind === 'ground' ? 'none' : 'paper';
      return r;
    });
  };

  // A mirror: a sharp, slightly warm reflector of the environment.
  const mirror = () =>
    take(`ph|mirror|${lod}`, () => {
      const m = new THREE.MeshStandardMaterial({ color: '#e9ecec', metalness: 1, roughness: 0.035, envMapIntensity: 1.2 });
      m.userData.inkPart = 'glass';
      m.userData.inkFill = 'glass';
      return { mat: m };
    });

  const forItem = (item: Pick<Item, 'accent' | 'finish'> & { type?: string }): BuildCtx => {
    const isMirror = /mirror/i.test(item.type ?? '');
    if (mode === 'photo' && isMirror) return { lod, mat: (part, finish) => (part === 'glass' ? mirror() : mat(part, finish)) };
    if (mode !== 'blueprint' || !item.accent) return ctx;
    return {
      lod,
      mat: (part) => (part === 'glass' ? mat(part) : take(blueprintKey('ink'), () => blueprintMat('ink'))),
    };
  };

  const ctx: StyleCtx = {
    mode,
    lod,
    mat,
    tag,
    forItem,
    dispose() {
      if (!alive) return;
      alive = false;
      const keys = [...held.keys()];
      held.clear();
      keys.forEach(release);
    },
  };
  return ctx;
}

// ------------------------------------------------------------------ styleForTag (a shared context per mode)

const shared: Partial<Record<StyleMode, StyleCtx>> = {};

/** Material for a building surface (walls, floors, roof...) from a long-lived shared context of the mode. */
export function styleForTag(tag: MeshTag, mode: StyleMode = 'blueprint', finish?: FinishId): THREE.Material {
  const ctx = (shared[mode] ??= makeBuildCtx(mode));
  return ctx.tag(tag, finish);
}
