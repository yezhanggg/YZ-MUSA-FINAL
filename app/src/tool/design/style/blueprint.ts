// The blueprint look: a monoline axonometric drawing in one ink.
//
// Three passes over the scene the 3D view already holds (no second copy of anything):
// 1. Fill: the scene as it is (blueprint materials are flat paper or ink, materials.ts), into a colour buffer.
// 2. Surfaces: every mesh again with a tiny material that writes its view-space face normal, a surface id and flags
//    (ink fill, plant, no lines, selected, hovered, glass) into a float buffer with a depth texture.
// 3. Lines: a full-screen pass finds, for each pixel, a neighbour within half the line width (in device pixels)
//    across a silhouette (background), an object boundary (another id), a crease (faces ~45° or more apart, fading
//    in over ±7°) or a depth step (the neighbour is off this pixel's tangent plane), with a coverage that falls off
//    at the line's edge, so lines are the same width at any zoom and smooth without a separate anti-alias pass.
//    A second pass paints the picture and drops inner lines (creases, depth steps) that are isolated dots, which is
//    what sub-pixel detail turns into. Lines inside solid ink fills are paper; plants have none inside.
// Then whatever sits on OVERLAY_LAYER (callout labels, dashed leaders) is drawn on top, untouched by the lines.
//
// Everything renders into targets the pipeline owns; render(target = null) draws to the screen. The export draws
// in tiles through the same passes (export.ts).
import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import type { MeshTag } from '../contracts';
import { BLUEPRINT_LOOK, type BlueprintLook } from './palette';
import { FLAG, OVERLAY_LAYER, fillOf, flagsOfFill, groupKey, idOf, tagOf } from './tags';

const MAX_TAPS = 64;

// ------------------------------------------------------------------ pass 2: normals, ids, flags

const G_VERT = /* glsl */ `
#include <common>
#include <batching_pars_vertex>
#include <normal_pars_vertex>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
#include <logdepthbuf_pars_vertex>
#include <clipping_planes_pars_vertex>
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
  #ifdef FLAT_SHADED
  vViewPosition = -mvPosition.xyz;
  #endif
}`;

const G_FRAG = /* glsl */ `
uniform float gid;
uniform float gflags;
#ifdef FLAT_SHADED
varying vec3 vViewPosition;
#endif
#include <common>
#include <normal_pars_fragment>
#include <logdepthbuf_pars_fragment>
#include <clipping_planes_pars_fragment>
vec2 octEncode(vec3 n) {
  n /= (abs(n.x) + abs(n.y) + abs(n.z));
  vec2 s = vec2(n.x >= 0.0 ? 1.0 : -1.0, n.y >= 0.0 ? 1.0 : -1.0);
  return n.z >= 0.0 ? n.xy : (1.0 - abs(n.yx)) * s;
}
void main() {
  #include <clipping_planes_fragment>
  #include <logdepthbuf_fragment>
  #include <normal_fragment_begin>
  gl_FragColor = vec4(octEncode(normal), gid, gflags);
}`;

// ------------------------------------------------------------------ pass 3: lines

const LINE_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const COMMON = /* glsl */ `
vec3 octDecode(vec2 e) {
  vec3 n = vec3(e, 1.0 - abs(e.x) - abs(e.y));
  if (n.z < 0.0) n.xy = (1.0 - abs(n.yx)) * vec2(n.x >= 0.0 ? 1.0 : -1.0, n.y >= 0.0 ? 1.0 : -1.0);
  return normalize(n);
}
bool has(float f, float b) { return mod(floor((f + 0.5) / b), 2.0) > 0.5; }
`;

// Pass 3a: where the lines are. Out: r = outline ink, g = outline paper (inside ink fills), b = inner-line ink,
// a = inner-line paper; each a coverage 0..1. Outlines are silhouettes and boundaries between surfaces; inner
// lines are creases and depth steps within one surface (those are the ones sub-pixel detail can break into dots).
const EDGE_FRAG = /* glsl */ `
precision highp float;
#define MAX_TAPS ${MAX_TAPS}
uniform sampler2D tG;
uniform sampler2D tDepth;
uniform mat4 projInv;
uniform vec2 texel;
uniform vec3 taps[MAX_TAPS];
uniform int tapCount;
uniform float creaseLo;
uniform float creaseHi;
uniform float pixWorld;
uniform float persp;
uniform float depthK;
uniform float minGap;
varying vec2 vUv;
${COMMON}
vec3 viewPos(vec2 uv, float d) {
  vec4 v = projInv * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
  return v.xyz / v.w;
}
void main() {
  float d0 = texture2D(tDepth, vUv).r;
  vec4 g0 = texture2D(tG, vUv);
  bool bg0 = d0 >= 0.9999999;
  vec3 n0 = octDecode(g0.rg);
  vec3 p0 = viewPos(vUv, d0);
  float f0 = g0.a;
  float pw0 = pixWorld * (persp > 0.5 ? max(-p0.z, 1e-3) : 1.0);
  vec4 o = vec4(0.0);
  for (int i = 0; i < MAX_TAPS; i++) {
    if (i >= tapCount) break;
    vec3 t = taps[i];
    vec2 uv = vUv + t.xy * texel;
    float d1 = texture2D(tDepth, uv).r;
    bool bg1 = d1 >= 0.9999999;
    if (bg0 && bg1) continue;
    vec4 g1 = texture2D(tG, uv);
    float f1 = g1.a;
    float line = 0.0;   // outline: silhouette, another surface
    float crease = 0.0; // inside one surface: a fold, or a step where a nearer part of it overlaps a farther one
    if (bg0 != bg1) {
      line = has(bg0 ? f1 : f0, ${FLAG.NOLINES}.0) ? 0.0 : 1.0;
    } else {
      bool nl0 = has(f0, ${FLAG.NOLINES}.0), nl1 = has(f1, ${FLAG.NOLINES}.0);
      bool pl = has(f0, ${FLAG.PLANT}.0) && has(f1, ${FLAG.PLANT}.0);
      if ((nl0 && nl1) || pl) continue;
      if (abs(g0.b - g1.b) > 0.5) line = 1.0;
      else if (!nl0) {
        vec3 n1 = octDecode(g1.rg);
        vec3 p1 = viewPos(uv, d1);
        float gap = max(abs(dot(p1 - p0, n0)), abs(dot(p0 - p1, n1)));
        if (gap > depthK * pw0 * length(t.xy) + minGap) crease = 1.0;
        // Creases fade in over creaseDeg ± 7°: a rounded edge (an arc of small facets) is one line while it is a
        // pixel or two wide and fades out as it is zoomed into a soft band.
        else crease = clamp((creaseLo - dot(n0, n1)) / (creaseLo - creaseHi), 0.0, 1.0);
      }
    }
    if (line + crease > 0.0) {
      bool inside = !bg0 && !bg1 && has(f0, ${FLAG.INK}.0) && has(f1, ${FLAG.INK}.0);
      vec4 w = vec4(line, line, crease, crease) * t.z;
      o = max(o, inside ? vec4(0.0, w.g, 0.0, w.a) : vec4(w.r, 0.0, w.b, 0.0));
    }
  }
  gl_FragColor = o;
}`;

// Pass 3b: the picture. Inner lines that are isolated dots (nothing on a ring just wider than the line around them)
// are dropped: continuous lines and their ends stay, the dots that sub-pixel detail (lantern ribs, tiny bevels)
// leaves go.
const FINAL_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tColor;
uniform sampler2D tG;
uniform sampler2D tDepth;
uniform sampler2D tEdge;
uniform vec2 texel;
uniform float lineW;
uniform vec3 ink;
uniform vec3 paper;
uniform float selectTint;
uniform float hoverTint;
uniform float transparent;
uniform int debugView;
varying vec2 vUv;
${COMMON}
vec3 toSRGB(vec3 c) { return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
vec3 toLinear(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
void main() {
  vec4 base = texture2D(tColor, vUv);
  vec4 g0 = texture2D(tG, vUv);
  bool bg0 = texture2D(tDepth, vUv).r >= 0.9999999;
  vec4 e = texture2D(tEdge, vUv);
  if (max(max(e.r, e.g), max(e.b, e.a)) > 0.0) {
    // A line goes on in at least one direction; a stray dot (what sub-pixel detail like lantern ribs or tiny
    // bevels leaves) has nothing on a ring a little wider than the line around it.
    float r = lineW + 2.0;
    float ring = 0.0;
    for (int i = 0; i < 16; i++) {
      float a = float(i) * 0.39269908;
      vec4 n = texture2D(tEdge, vUv + vec2(cos(a), sin(a)) * r * texel);
      ring = max(ring, max(max(n.r, n.g), max(n.b, n.a)));
    }
    float keep = smoothstep(0.12, 0.35, ring);
    // Inner lines (creases, depth steps) go when they are dots; outlines only fade, so small parts keep a mark.
    e.b *= keep;
    e.a *= keep;
    e.rg *= mix(0.4, 1.0, keep);
  }
  float inkE = max(e.r, e.b);
  float paperE = max(e.g, e.a);
  if (debugView == 1) { gl_FragColor = vec4(bg0 ? vec3(1.0) : octDecode(g0.rg) * 0.5 + 0.5, 1.0); return; }
  if (debugView == 2) { gl_FragColor = vec4(bg0 ? vec3(1.0) : fract(vec3(g0.b * 0.618, g0.b * 0.377, g0.b * 0.243)), 1.0); return; }
  if (debugView == 3) { gl_FragColor = vec4(1.0 - e.r, 1.0 - max(e.r, e.b), 1.0 - e.b, 1.0); return; }
  float f0 = g0.a;
  vec3 fill = toSRGB(base.rgb);
  if (!bg0) {
    bool inkFill = has(f0, ${FLAG.INK}.0);
    if (inkFill) fill = ink;
    float tint = has(f0, ${FLAG.SELECTED}.0) ? selectTint : has(f0, ${FLAG.HOVER}.0) ? hoverTint : 0.0;
    fill = mix(fill, inkFill ? paper : ink, inkFill ? tint * 1.6 : tint);
  }
  vec3 col = mix(fill, paper, paperE);
  col = mix(col, ink, inkE);
  // Transparent pictures: the background and the ground (no lines of its own) are left out, lines stay.
  bool clear = bg0 || has(f0, ${FLAG.NOLINES}.0);
  float a = transparent > 0.5 ? (clear ? max(inkE, paperE) : 1.0) : 1.0;
  gl_FragColor = vec4(toLinear(col), a);
  #include <colorspace_fragment>
}`;

/** Taps for a line `w` device pixels wide: integer offsets with the coverage a pixel that far from an edge gets. */
export function lineTaps(w: number): THREE.Vector3[] {
  const out: THREE.Vector3[] = [];
  const r = Math.ceil(w / 2 + 1);
  for (let y = -r; y <= r; y++)
    for (let x = -r; x <= r; x++) {
      if (!x && !y) continue;
      const k = Math.hypot(x, y);
      const cov = Math.min(1, w / 2 - k + 1);
      if (cov > 0.02) out.push(new THREE.Vector3(x, y, cov));
    }
  out.sort((a, b) => b.z - a.z);
  return out.slice(0, MAX_TAPS);
}

export interface BlueprintFrame {
  /** Doc ids of items drawn in solid ink (item.accent). */
  accent?: ReadonlySet<string>;
  selected?: ReadonlySet<string>;
  hover?: string | null;
  /** Leave the background transparent (exports). */
  transparent?: boolean;
  /** Device pixels per CSS pixel (screen: the pixel ratio; exports: the export scale). */
  pixelScale: number;
}

interface Swap { mesh: THREE.Mesh; material: THREE.Material | THREE.Material[] }

export class BlueprintPipeline {
  look: BlueprintLook;
  readonly float: boolean;
  private colorRT: THREE.WebGLRenderTarget;
  private gRT: THREE.WebGLRenderTarget;
  private edgeRT: THREE.WebGLRenderTarget;
  private edgeMat: THREE.ShaderMaterial;
  private finalMat: THREE.ShaderMaterial;
  private quad: FullScreenQuad;
  private idMats = new WeakMap<THREE.Mesh, THREE.ShaderMaterial[]>();
  private tapsFor = -1;
  private idMax: number;
  /** Tuning: 0 the drawing, 1 surface normals, 2 surface ids, 3 lines only. */
  debug = 0;
  /** Last frame: meshes drawn and CPU time of the three passes (ms). */
  stats = { meshes: 0, ms: 0, taps: 0 };

  constructor(gl: THREE.WebGLRenderer, look: Partial<BlueprintLook> = {}) {
    this.look = { ...BLUEPRINT_LOOK, ...look };
    this.float = gl.extensions.has('EXT_color_buffer_float');
    // Float buffers keep ids exact up to 2^24; half floats up to 2048.
    this.idMax = this.float ? 65535 : 2047;
    this.colorRT = new THREE.WebGLRenderTarget(1, 1, { type: THREE.UnsignedByteType, colorSpace: THREE.SRGBColorSpace, depthBuffer: true, samples: 4 });
    const depth = new THREE.DepthTexture(1, 1, THREE.FloatType);
    depth.minFilter = depth.magFilter = THREE.NearestFilter;
    this.gRT = new THREE.WebGLRenderTarget(1, 1, {
      type: this.float ? THREE.FloatType : THREE.HalfFloatType,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: true,
      depthTexture: depth,
      generateMipmaps: false,
    });
    this.edgeRT = new THREE.WebGLRenderTarget(1, 1, { type: THREE.UnsignedByteType, depthBuffer: false, generateMipmaps: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    const taps = Array.from({ length: MAX_TAPS }, () => new THREE.Vector3());
    this.edgeMat = new THREE.ShaderMaterial({
      vertexShader: LINE_VERT,
      fragmentShader: EDGE_FRAG,
      uniforms: {
        tG: { value: this.gRT.texture },
        tDepth: { value: depth },
        projInv: { value: new THREE.Matrix4() },
        texel: { value: new THREE.Vector2(1, 1) },
        taps: { value: taps },
        tapCount: { value: 0 },
        creaseLo: { value: 0 },
        creaseHi: { value: 0 },
        pixWorld: { value: 0.01 },
        persp: { value: 1 },
        depthK: { value: 1.6 },
        minGap: { value: 0.02 },
      },
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    this.finalMat = new THREE.ShaderMaterial({
      vertexShader: LINE_VERT,
      fragmentShader: FINAL_FRAG,
      uniforms: {
        tColor: { value: this.colorRT.texture },
        tG: { value: this.gRT.texture },
        tDepth: { value: depth },
        tEdge: { value: this.edgeRT.texture },
        texel: { value: new THREE.Vector2(1, 1) },
        lineW: { value: 2 },
        ink: { value: new THREE.Vector3() },
        paper: { value: new THREE.Vector3() },
        selectTint: { value: this.look.selectTint },
        hoverTint: { value: this.look.hoverTint },
        transparent: { value: 0 },
        debugView: { value: 0 },
      },
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    this.quad = new FullScreenQuad(this.edgeMat);
  }

  setSize(w: number, h: number) {
    w = Math.max(1, Math.round(w));
    h = Math.max(1, Math.round(h));
    if (w === this.colorRT.width && h === this.colorRT.height) return;
    this.colorRT.setSize(w, h);
    this.gRT.setSize(w, h);
    this.edgeRT.setSize(w, h);
  }

  get size() {
    return { width: this.colorRT.width, height: this.colorRT.height };
  }

  private gMaterial(mesh: THREE.Mesh, i: number, src: THREE.Material | undefined, id: number, flags: number): THREE.ShaderMaterial {
    let list = this.idMats.get(mesh);
    if (!list) this.idMats.set(mesh, (list = []));
    let m = list[i];
    if (!m) {
      m = list[i] = new THREE.ShaderMaterial({ vertexShader: G_VERT, fragmentShader: G_FRAG, uniforms: { gid: { value: 0 }, gflags: { value: 0 } }, clipping: true, toneMapped: false, fog: false });
      // The true face normal of each triangle (screen derivatives, three's flat shading), not the smoothed vertex
      // normal: a rounded box edge (catalog rbox) then turns in steps and gets one crease line, at any zoom.
      (m as unknown as { flatShading: boolean }).flatShading = true;
    }
    const side = src?.side ?? THREE.FrontSide;
    if (m.side !== side) {
      m.side = side;
      m.needsUpdate = true;
    }
    m.clippingPlanes = src?.clippingPlanes ?? null;
    m.clipIntersection = src?.clipIntersection ?? false;
    m.polygonOffset = src?.polygonOffset ?? false;
    m.polygonOffsetFactor = src?.polygonOffsetFactor ?? 0;
    m.polygonOffsetUnits = src?.polygonOffsetUnits ?? 0;
    m.uniforms.gid.value = id;
    m.uniforms.gflags.value = flags;
    return m;
  }

  /** Draw the scene as a blueprint into `target` (null: the screen). */
  render(gl: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, target: THREE.WebGLRenderTarget | null, frame: BlueprintFrame) {
    const t0 = performance.now();
    const look = this.look;
    const { width, height } = this.size;

    // Walk the visible scene once: meshes for the surface pass, other drawables (hidden there), overlay roots.
    const meshes: THREE.Mesh[] = [];
    const others: THREE.Object3D[] = [];
    const overlay: THREE.Object3D[] = [];
    const walk = (o: THREE.Object3D) => {
      if (!o.visible) return;
      if (o !== scene && o.layers.isEnabled(OVERLAY_LAYER)) {
        overlay.push(o);
        return;
      }
      const any = o as THREE.Object3D & { isMesh?: boolean; isLineSegments2?: boolean; isLine?: boolean; isPoints?: boolean; isSprite?: boolean };
      if (any.isMesh && !any.isLineSegments2) meshes.push(o as THREE.Mesh);
      else if (any.isMesh || any.isLine || any.isPoints || any.isSprite) others.push(o);
      for (const c of o.children) walk(c);
    };
    walk(scene);

    const prev = {
      target: gl.getRenderTarget(),
      autoClear: gl.autoClear,
      clearColor: gl.getClearColor(new THREE.Color()),
      clearAlpha: gl.getClearAlpha(),
      background: scene.background,
      toneMapping: gl.toneMapping,
    };
    gl.autoClear = true;
    gl.toneMapping = THREE.NoToneMapping;
    for (const o of overlay) o.visible = false;

    // 1. Fill.
    const paper = new THREE.Color(look.paper);
    if (frame.transparent) scene.background = null;
    gl.setClearColor(paper, frame.transparent ? 0 : 1);
    gl.setRenderTarget(this.colorRT);
    gl.render(scene, camera);

    // 2. Surfaces.
    const swaps: Swap[] = [];
    const hidden: THREE.Object3D[] = [];
    const tags = new Map<THREE.Object3D, { tag: MeshTag; owner: THREE.Object3D } | null>();
    const tagCached = (o: THREE.Object3D) => {
      let t = tags.get(o);
      if (t === undefined) tags.set(o, (t = tagOf(o)));
      return t;
    };
    for (const mesh of meshes) {
      const found = tagCached(mesh);
      const tag = found?.tag ?? null;
      const callout = !!found?.owner.userData.inkCallout || !!mesh.userData.inkCallout;
      if (tag?.kind === 'helper' && !callout) {
        hidden.push(mesh);
        continue;
      }
      const docId = (callout ? (found?.owner.userData.inkCallout as string) : tag?.id) ?? undefined;
      const id = idOf(groupKey(mesh, tag), this.idMax);
      let extra = 0;
      if (docId && frame.accent?.has(docId)) extra |= FLAG.INK;
      if (docId && frame.selected?.has(docId)) extra |= FLAG.SELECTED;
      else if (docId && frame.hover === docId) extra |= FLAG.HOVER;
      const src = mesh.material;
      if (Array.isArray(src)) {
        swaps.push({ mesh, material: src });
        mesh.material = src.map((m, i) => this.gMaterial(mesh, i, m, id, flagsOfFill(fillOf(m, tag)) | (extra & FLAG.INK && fillOf(m, tag) !== 'glass' ? FLAG.INK : 0) | (extra & ~FLAG.INK)));
      } else {
        const fill = fillOf(src, tag);
        const ink = extra & FLAG.INK && fill !== 'glass' ? FLAG.INK : 0;
        swaps.push({ mesh, material: src });
        mesh.material = this.gMaterial(mesh, 0, src, id, flagsOfFill(fill) | ink | (extra & ~FLAG.INK));
      }
    }
    hidden.push(...others);
    for (const o of hidden) o.visible = false;
    scene.background = null;
    gl.setClearColor(0x000000, 0);
    gl.setRenderTarget(this.gRT);
    gl.render(scene, camera);
    for (const s of swaps) s.mesh.material = s.material;
    for (const o of hidden) o.visible = true;
    scene.background = prev.background;

    // 3. Lines: where they are (edge target), then the picture with stray crease dots removed.
    const u = this.edgeMat.uniforms;
    const f = this.finalMat.uniforms;
    const w = look.lineWidth * frame.pixelScale;
    if (w !== this.tapsFor) {
      const taps = lineTaps(w);
      taps.forEach((t, i) => (u.taps.value as THREE.Vector3[])[i].copy(t));
      u.tapCount.value = taps.length;
      this.tapsFor = w;
      this.stats.taps = taps.length;
    }
    const proj = (camera as THREE.PerspectiveCamera).projectionMatrix;
    u.projInv.value.copy((camera as THREE.PerspectiveCamera).projectionMatrixInverse);
    u.texel.value.set(1 / width, 1 / height);
    const isPersp = proj.elements[11] === -1;
    u.persp.value = isPersp ? 1 : 0;
    u.pixWorld.value = 2 / (Math.abs(proj.elements[5]) * height);
    u.creaseLo.value = Math.cos(THREE.MathUtils.degToRad(look.creaseDeg - 7));
    u.creaseHi.value = Math.cos(THREE.MathUtils.degToRad(look.creaseDeg + 7));
    gl.setRenderTarget(this.edgeRT);
    gl.setClearColor(0x000000, 0);
    gl.clear();
    this.quad.material = this.edgeMat;
    this.quad.render(gl);

    // sRGB values: lines are mixed in display space, the way pen on paper reads.
    const ink = new THREE.Color(look.ink).convertLinearToSRGB();
    const pap = new THREE.Color(look.paper).convertLinearToSRGB();
    f.ink.value.set(ink.r, ink.g, ink.b);
    f.paper.value.set(pap.r, pap.g, pap.b);
    f.texel.value.set(1 / width, 1 / height);
    f.lineW.value = w;
    f.selectTint.value = look.selectTint;
    f.hoverTint.value = look.hoverTint;
    f.transparent.value = frame.transparent ? 1 : 0;
    f.debugView.value = this.debug;
    gl.setRenderTarget(target);
    gl.setClearColor(paper, frame.transparent ? 0 : 1);
    gl.clear();
    this.quad.material = this.finalMat;
    this.quad.render(gl);

    // 4. Overlay (labels, leaders), on top.
    if (overlay.length) {
      gl.autoClear = false;
      gl.clearDepth();
      const mask = camera.layers.mask;
      camera.layers.enableAll();
      for (const o of overlay) {
        o.visible = true;
        gl.render(o as THREE.Scene, camera);
      }
      camera.layers.mask = mask;
    }
    for (const o of overlay) o.visible = true;

    gl.setRenderTarget(prev.target);
    gl.autoClear = prev.autoClear;
    gl.setClearColor(prev.clearColor, prev.clearAlpha);
    gl.toneMapping = prev.toneMapping;
    this.stats.meshes = meshes.length;
    this.stats.ms = performance.now() - t0;
  }

  dispose() {
    this.colorRT.dispose();
    this.gRT.depthTexture?.dispose();
    this.gRT.dispose();
    this.edgeRT.dispose();
    this.edgeMat.dispose();
    this.finalMat.dispose();
    this.quad.dispose();
  }
}
