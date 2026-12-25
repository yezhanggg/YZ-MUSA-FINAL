// The materials of the generated houses (houseMesh.ts): procedural brick, lap siding, stucco, stone and block walls
// with a stone foundation, dirt at the foot and run-off streaks; asphalt shingle, slate, standing-seam metal, roll
// roofing and tile; plain painted trim; and the windows and doors (sashes with a meeting rail, six-over-six muntins,
// curtains and blinds, panelled doors, sectional garage doors). Patterns fade to their average colour where they
// would be smaller than a pixel, so they do not shimmer far away.
// Each pattern also has its relief (hlBump, metres out of the face): raked mortar joints, the lap of each siding
// board, the butt of each shingle course, a metal roof's standing seams. It tilts the normal the light is worked
// out from (RELIEF), so the sun rakes across a wall as it does across a real one; it fades with the pattern. From
// across the street a camera no longer sees bricks but still sees a wall's mottling and a roof's run-off streaks:
// those stay at any distance.
// Two things keep the patterns in the picture from farther back, as the Cycles stills have them (their bricks and
// shingles are drawn about three times life size):
//   Joint lines (mortar, the lap of a board, the butt of a shingle course) are the exact share of each pixel they
//   cover (hl_line), so they thin out with distance and never shimmer, and need no early cut-off.
//   The patterns are drawn larger than life once life size would be too fine to see (hlScale, set from the camera's
//   distance by patternScale: 1, 1.75 or 3 times, cross-faded over the last part of each step).
import * as THREE from 'three';

/** The steps of the pattern scale. */
export const PATTERN_STEPS = [1, 1.75, 3] as const;
/** A brick course should cover about this many pixels. */
const COURSE_PX = 5;
const BRICK_COURSE_M = 0.0762;

/**
 * The pattern scale for a view: `mPerPx` metres a pixel at the point the camera looks at. Returns the two scales
 * to draw and the share of the second one (0 to 1).
 */
export function patternScale(mPerPx: number): [number, number, number] {
  const want = Number.isFinite(mPerPx) && mPerPx > 0 ? (COURSE_PX * mPerPx) / BRICK_COURSE_M : 1;
  const top = PATTERN_STEPS[PATTERN_STEPS.length - 1];
  if (want <= PATTERN_STEPS[0]) return [PATTERN_STEPS[0], PATTERN_STEPS[0], 0];
  if (want >= top) return [top, top, 0];
  let i = 0;
  while (want >= PATTERN_STEPS[i + 1]) i++;
  const a = PATTERN_STEPS[i], b = PATTERN_STEPS[i + 1];
  const t = Math.min(1, Math.max(0, ((want - a) / (b - a) - 0.55) / 0.45));
  return [a, b, t * t * (3 - 2 * t)];
}

/** The shared uniform both house materials read (one view, one scale). */
export const patternUniform = { value: new THREE.Vector3(1, 1, 0) };
/** Dusk: how far the neighbours' lamps are on (0 by day, 1 at dusk). About half the windows light up, each its own
 *  warm tone, through curtains and blinds too. */
export const windowGlow = { value: 0 };

const lin = (hex: string) => {
  const c = new THREE.Color(hex);
  return `vec3(${c.r.toFixed(5)}, ${c.g.toFixed(5)}, ${c.b.toFixed(5)})`;
};

const NOISE = /* glsl */ `
float hl_hash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float hl_h2(vec2 p, float s) { return hl_hash(vec3(p, s * 13.17 + 0.37)); }
float hl_noise(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hl_hash(i), hl_hash(i + vec3(1, 0, 0)), f.x), mix(hl_hash(i + vec3(0, 1, 0)), hl_hash(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(hl_hash(i + vec3(0, 0, 1)), hl_hash(i + vec3(1, 0, 1)), f.x), mix(hl_hash(i + vec3(0, 1, 1)), hl_hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
float hl_fbm(vec3 x) { return 0.5 * hl_noise(x) + 0.3 * hl_noise(x * 2.03) + 0.2 * hl_noise(x * 4.01); }
// 1 inside [a, b], filtered over about a pixel.
float hl_in(float x, float a, float b) {
  float w = max(fwidth(x) * 0.75, 1e-4);
  return smoothstep(a - w, a + w, x) * (1.0 - smoothstep(b - w, b + w, x));
}
// The share of a pixel inside the first d of each cell of x (one line a cell), averaged over the pixel's own width w
// (in cells): exact for parallel lines, so they thin out with distance and do not shimmer.
float hl_line(float x, float d, float w) {
  w = max(w, 1e-4);
  float a = x - 0.5 * w, b = x + 0.5 * w;
  return clamp(((floor(b) * d + min(fract(b), d)) - (floor(a) * d + min(fract(a), d))) / w, 0.0, 1.0);
}
uniform vec3 hlScale;
// How much of a pattern of this cell size (in the given coordinate) survives at this distance: 1 near, 0 far.
float hlBump = 0.0;
float hl_detail(float coord) { return 1.0 - smoothstep(0.25, 0.6, fwidth(coord)); }
float hl_fine(float coord, float a, float b) { return 1.0 - smoothstep(a, b, fwidth(coord)); }
`;

const WALL_GLSL = /* glsl */ `
// Brick: running bond, 0.215 m by 0.0762 m courses, mortar ~1 cm.
vec3 hl_brick(vec3 base, float U, float Z, float seed) {
  float cy = Z / 0.0762;
  float row = floor(cy);
  float cx = U / 0.215 + 0.5 * mod(row, 2.0);
  float wy = fwidth(Z) / 0.0762, wx = fwidth(U) / 0.215;
  float id = hl_h2(vec2(floor(cx), row), seed);
  float shade = 0.84 + 0.26 * id;
  vec3 b = base * shade;
  b = mix(b, base * vec3(0.62, 0.55, 0.52), step(0.93, id));      // a few dark clinkers
  b = mix(b, base * vec3(1.12, 1.05, 0.98), step(id, 0.05));       // and pale ones
  float fy = fract(cy), fx = fract(cx);
  // the joints: 13 % of a course, 4.5 % of a brick's length, each as much of the pixel as it covers
  float jy = hl_line(cy, 0.13, wy), jx = hl_line(cx, 0.045, wx);
  float mortar = 1.0 - (1.0 - jy) * (1.0 - jx);
  vec3 mcol = ${lin('#a39b8e')};
  // per-brick colour holds to about 2 px a course
  float detB = 1.0 - smoothstep(0.3, 0.6, wy);
  vec3 bricks = mix(base * 0.97, b, detB);
  // relief: the joints raked about 3 mm back, the bricks a little uneven
  float edge = min(min(fy - 0.13, 1.0 - fy) * 0.0762, min(fx - 0.045, 1.0 - fx) * 0.215);
  hlBump = (0.003 * smoothstep(-0.002, 0.004, edge) + 0.0012 * id) * (1.0 - smoothstep(0.1, 0.25, wy));
  return mix(bricks, mcol, mortar);
}
// Lap siding: 0.178 m boards, the shadow of each lap at its foot.
vec3 hl_siding(vec3 base, float Z, float expo, float seed) {
  float cy = Z / expo;
  float f = fract(cy);
  float wy = fwidth(Z) / expo;
  // the shadow under each lap: the bottom tenth of a board, as much of the pixel as it covers
  float lap = hl_line(cy, 0.1, wy);
  float det = 1.0 - smoothstep(0.3, 0.6, wy);
  float board = hl_h2(vec2(floor(cy), 1.0), seed);
  // relief: each board's foot stands out over the one below
  hlBump = 0.008 * (1.0 - f) * (1.0 - smoothstep(0.1, 0.25, wy));
  return base * (1.0 - 0.34 * lap) * (0.97 + 0.04 * f * det) * (1.0 + 0.03 * (board - 0.5) * det);
}
vec3 hl_stucco(vec3 base, vec3 p) {
  hlBump = (0.003 * hl_noise(p * 9.0) + 0.0012 * hl_noise(p * 41.0)) * hl_fine(p.z / 0.03, 0.5, 1.2);
  return base * (0.9 + 0.14 * hl_noise(p * 2.7)) * (0.97 + 0.04 * hl_noise(p * 23.0));
}
// Coursed stone: 0.22 to 0.34 m courses, stones 0.35 to 0.9 m long, strong stone-to-stone variation.
vec3 hl_stone(vec3 base, float U, float Z, float seed) {
  float rowH = 0.28;
  float cy = Z / rowH;
  float row = floor(cy);
  float rr = hl_h2(vec2(row, 3.0), seed);
  float L = 0.42 + 0.45 * rr;
  float cx = U / L + rr * 7.0;
  float wy = fwidth(Z) / rowH, wx = fwidth(U) / L;
  float id = hl_h2(vec2(floor(cx), row), seed + 5.0);
  vec3 s = base * (0.74 + 0.42 * id) * mix(vec3(1.0), vec3(1.05, 0.98, 0.9), step(0.7, hl_h2(vec2(floor(cx), row), seed + 9.0)));
  float mortar = 1.0 - (1.0 - hl_line(cy + 0.03, 0.09, wy)) * (1.0 - hl_line(cx + 0.015, 0.045, wx));
  float det = 1.0 - smoothstep(0.25, 0.5, wy);
  vec3 near = mix(mix(base * 0.95, s, det), ${lin('#8a8478')} * 0.95, mortar * 0.85);
  // relief: rough faces standing proud of the joints, no two alike
  hlBump = ((1.0 - mortar) * (0.006 + 0.005 * id) + 0.002 * hl_noise(vec3(U, Z, seed) * 28.0)) * (1.0 - smoothstep(0.08, 0.2, wy));
  return near;
}
vec3 hl_block(vec3 base, float U, float Z) {
  float cy = Z / 0.2032, row = floor(cy);
  float cx = U / 0.406 + 0.5 * mod(row, 2.0);
  float wy = fwidth(Z) / 0.2032, wx = fwidth(U) / 0.406;
  float j = 1.0 - (1.0 - hl_line(cy, 0.06, wy)) * (1.0 - hl_line(cx, 0.03, wx));
  hlBump = -0.003 * j * (1.0 - smoothstep(0.1, 0.25, wy));
  float id = hl_h2(vec2(floor(cx), row), 4.0);
  return mix(base * (0.95 + 0.1 * id * (1.0 - smoothstep(0.3, 0.6, wy))), base * 0.72, j * 0.8);
}
vec3 hl_wall(float id, vec3 base, float U, float Z, vec3 p, float seed) {
  if (id < 0.5) return hl_brick(base, U, Z, seed);
  if (id < 1.5) return hl_siding(base, Z, 0.178, seed);
  if (id < 2.5) return hl_stucco(base, p);
  if (id < 3.5) return hl_stone(base, U, Z, seed);
  if (id < 4.5) return hl_block(base, U, Z);
  return hl_siding(base, Z, 0.26, seed);
}
// The wall's pattern at the view's scale: two steps cross-faded while the camera is between them.
vec3 hl_wallAt(float id, vec3 base, float U, float Z, vec3 p, float seed) {
  vec3 a = hl_wall(id, base, U / hlScale.x, Z / hlScale.x, p, seed);
  if (hlScale.z > 0.002) {
    float ba = hlBump;
    vec3 b = hl_wall(id, base, U / hlScale.y, Z / hlScale.y, p, seed);
    a = mix(a, b, hlScale.z);
    hlBump = mix(ba, hlBump, hlScale.z);
  }
  return a;
}
`;

// The pattern's relief tilts the normal (after Mikkelsen's bump mapping from screen derivatives): the surface's
// own slope in view space, minus the height's gradient across it. Goes in before the normal map's place, so what
// reads the finished normal after it (the photoreal pass's relief, photoreal.ts) sees it.
const RELIEF = /* glsl */ `
{
  vec3 hlP = -vViewPosition;
  vec3 hlPx = dFdx(hlP), hlPy = dFdy(hlP);
  vec3 hlR1 = cross(hlPy, normal), hlR2 = cross(normal, hlPx);
  float hlDet = dot(hlPx, hlR1);
  vec3 hlGrad = sign(hlDet) * (dFdx(hlBump) * hlR1 + dFdy(hlBump) * hlR2);
  normal = normalize(abs(hlDet) * normal - hlGrad);
}
#include <normal_fragment_maps>`;
/** Tells the photoreal pass this material has relief without a normal map. */
const RELIEF_FLAG = '#define BH_RELIEF\n';

export function houseWallMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0, envMapIntensity: 0.7, side: THREE.DoubleSide });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.hlScale = patternUniform;
    sh.vertexShader = sh.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute vec3 wallCol2;\nattribute vec2 wallUv;\nattribute vec4 wallMat;\nattribute float wallRnd;\nvarying vec3 vCol2;\nvarying vec2 vWallUv;\nvarying vec4 vWallMat;\nvarying float vWallRnd;\nvarying vec3 vObj;',
      )
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCol2 = wallCol2;\nvWallUv = wallUv;\nvWallMat = wallMat;\nvWallRnd = wallRnd;\nvObj = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `${RELIEF_FLAG}#include <common>\nvarying vec3 vCol2;\nvarying vec2 vWallUv;\nvarying vec4 vWallMat;\nvarying float vWallRnd;\nvarying vec3 vObj;\nfloat hlRough;\n${NOISE}\n${WALL_GLSL}`)
      .replace('#include <normal_fragment_maps>', RELIEF)
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
{
  float Z = vObj.z, U = vWallUv.x, V = vWallUv.y;
  float up = step(vWallMat.z, Z);
  float id = mix(vWallMat.x, vWallMat.y, up);
  vec3 base = mix(diffuseColor.rgb, vCol2, up);
  // large-scale weathering of the wall colour
  base *= 0.9 + 0.16 * hl_noise(vObj * 0.35 + vWallRnd * 11.0);
  // and its mottling, half a metre to two metres wide (more on masonry than on painted boards): still there from
  // across the street, where the bricks themselves are not
  float masonry = id < 0.5 || (id > 1.5 && id < 4.5) ? 1.0 : 0.0;
  base *= 1.0 + mix(0.1, 0.17, masonry) * (hl_fbm(vec3(U * 1.3, Z * 1.9, vWallRnd * 17.0)) - 0.5);
  vec3 col = hl_wallAt(id, base, U, Z, vObj, vWallRnd * 31.0);
  // a band of trim where siding meets brick
  col = mix(col, ${lin('#e2ddd2')}, hl_in(Z, vWallMat.z - 0.05, vWallMat.z + 0.07) * step(0.5, abs(vWallMat.y - vWallMat.x)));
  // the foundation under the first floor: parged or stone
  if (Z < vWallMat.w - 0.08 && (id < 2.5 || id > 3.5)) col = hl_stone(${lin('#8f897d')}, U / hlScale.x, Z / hlScale.x, vWallRnd * 7.0);
  // (no relief across the trim band or where the wall meets the foundation: a step there would read as a ledge)
  hlBump *= 1.0 - hl_in(Z, vWallMat.w - 0.14, vWallMat.w + 0.02);
  col = mix(col, col * 0.8, hl_in(Z, vWallMat.w - 0.12, vWallMat.w - 0.06));
  // dirt at the foot and faint run-off streaks
  float foot = smoothstep(0.0, 1.0, V);
  float streak = smoothstep(0.55, 0.85, hl_noise(vObj * vec3(1.3, 1.3, 0.06)));
  col = mix(col, ${lin('#3b342c')}, (1.0 - foot) * 0.32 + streak * mix(0.08, 0.13, masonry));
  // pale salts and bleaching in other streaks (masonry)
  float pale = smoothstep(0.6, 0.9, hl_noise(vObj * vec3(0.9, 0.9, 0.05) + 31.0));
  col = mix(col, col * 1.12 + 0.02, pale * 0.5 * masonry);
  diffuseColor.rgb = col;
  hlRough = id > 0.5 && id < 1.5 ? 0.62 : id > 4.5 ? 0.75 : 0.9;
}`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = hlRough;');
  };
  m.customProgramCacheKey = () => 'hl-wall-4';
  return m;
}

const ROOF_GLSL = /* glsl */ `
vec3 hl_shingle(vec3 base, vec2 uv, float seed) {
  float cy = uv.y / 0.143;
  float row = floor(cy);
  float off = hl_h2(vec2(row, 2.0), seed) * 0.33;
  float w = 0.33;
  float cx = (uv.x + off) / w;
  float wy = fwidth(uv.y) / 0.143, wx = fwidth(uv.x) / w;
  float id = hl_h2(vec2(floor(cx), row), seed);
  // dimensional shingles: tabs of two shades and the shadow at the butt of each course
  float det = 1.0 - smoothstep(0.3, 0.6, wy);
  float sh = mix(0.96, 0.84 + 0.24 * id, det);
  float f = fract(cy);
  // the butt's shadow (the last fifth of a course) and the slots between tabs, each as much of the pixel as it covers
  float butt = 1.0 - 0.3 * hl_line(cy + 0.2, 0.2, wy);
  float gap = 1.0 - 0.2 * hl_line(cx + 0.015, 0.03, wx);
  // relief: each course's butt over the one below, tabs of two thicknesses, the grit
  hlBump = (0.005 * (1.0 - f) + 0.003 * id + 0.0012 * hl_noise(vec3(uv * 160.0, seed))) * (1.0 - smoothstep(0.1, 0.25, wy));
  return base * sh * butt * gap;
}
vec3 hl_slate(vec3 base, vec2 uv, float seed) {
  float cy = uv.y / 0.12;
  float row = floor(cy);
  float cx = uv.x / 0.24 + 0.5 * mod(row, 2.0);
  float wy = fwidth(uv.y) / 0.12, wx = fwidth(uv.x) / 0.24;
  float id = hl_h2(vec2(floor(cx), row), seed);
  float det = 1.0 - smoothstep(0.3, 0.6, wy);
  vec3 tint = mix(vec3(1.0), mix(vec3(1.0), id > 0.85 ? vec3(1.08, 0.94, 1.06) : vec3(0.95, 1.03, 1.02), step(0.7, id)), det);
  float sh = mix(0.95, 0.78 + 0.34 * hl_h2(vec2(floor(cx), row), seed + 3.0), det);
  float f = fract(cy);
  float butt = 1.0 - 0.32 * hl_line(cy + 0.18, 0.18, wy);
  float joint = hl_line(cx + 0.02, 0.04, wx);
  hlBump = (0.007 * (1.0 - f) + 0.002 * id) * (1.0 - joint) * (1.0 - smoothstep(0.1, 0.25, wy));
  return base * tint * sh * butt * (1.0 - joint * 0.45);
}
vec3 hl_metal(vec3 base, vec2 uv) {
  float cx = uv.x / 0.45;
  float f = fract(cx);
  float seam = hl_in(f, 0.0, 0.03);
  float shadow = hl_in(f, 0.03, 0.07);
  float det = hl_detail(cx);
  vec3 near = base * (1.0 + seam * 0.35 - shadow * 0.25);
  // relief: the standing seams, and the pans between them never quite flat (oil-canning)
  hlBump = (0.02 * seam + 0.0025 * sin(f * 6.2832) * hl_noise(vec3(floor(cx), uv.y * 0.7, 3.0))) * det;
  return mix(base, near, det);
}
vec3 hl_roll(vec3 base, vec2 uv, vec3 p) {
  float cx = uv.x / 0.91;
  float seam = hl_in(fract(cx), 0.0, 0.015) * hl_detail(cx);
  vec3 c = base * (0.88 + 0.2 * hl_noise(p * 0.6)) * (1.0 - seam * 0.25);
  // ponding stains
  c = mix(c, c * 0.75, smoothstep(0.62, 0.8, hl_noise(p * 0.25 + 3.0)) * 0.6);
  return c;
}
vec3 hl_tile(vec3 base, vec2 uv, float seed) {
  float cy = uv.y / 0.3, cx = uv.x / 0.24;
  float barrel = 0.75 + 0.35 * sin(fract(cx) * 3.14159);
  float butt = mix(1.0, 0.7, smoothstep(0.85, 1.0, fract(cy)));
  float id = hl_h2(vec2(floor(cx), floor(cy)), seed);
  float det = hl_detail(cy);
  hlBump = (0.03 * sin(fract(cx) * 3.14159) + 0.012 * (1.0 - fract(cy))) * det;
  return mix(base, base * barrel * butt * (0.9 + 0.2 * id), det);
}
`;

export function houseRoofMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0, envMapIntensity: 0.7, side: THREE.DoubleSide });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.hlScale = patternUniform;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 roofUv;\nattribute float roofMat;\nvarying vec2 vRoofUv;\nvarying float vRoofMat;\nvarying vec3 vObj;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRoofUv = roofUv;\nvRoofMat = roofMat;\nvObj = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `${RELIEF_FLAG}#include <common>\nvarying vec2 vRoofUv;\nvarying float vRoofMat;\nvarying vec3 vObj;\nfloat hlRough;\nfloat hlMetal;\n${NOISE}\n${ROOF_GLSL}`)
      .replace('#include <normal_fragment_maps>', RELIEF)
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
{
  vec3 base = diffuseColor.rgb;
  float id = vRoofMat;
  float seed = floor(vObj.x * 0.05) + floor(vObj.y * 0.05) * 7.0;
  vec3 col;
  hlRough = 0.85; hlMetal = 0.0;
  if (id < 1.5) {
    // shingles and slate at the view's scale: two steps cross-faded while the camera is between them
    col = id < 0.5 ? hl_shingle(base, vRoofUv / hlScale.x, seed) : hl_slate(base, vRoofUv / hlScale.x, seed);
    if (hlScale.z > 0.002) {
      float ba = hlBump;
      vec3 cb = id < 0.5 ? hl_shingle(base, vRoofUv / hlScale.y, seed) : hl_slate(base, vRoofUv / hlScale.y, seed);
      col = mix(col, cb, hlScale.z);
      hlBump = mix(ba, hlBump, hlScale.z);
    }
    if (id > 0.5) hlRough = 0.6;
  }
  else if (id < 2.5) { col = hl_metal(base, vRoofUv); hlRough = 0.42; hlMetal = 0.35; }
  else if (id < 3.5) col = hl_roll(base, vRoofUv, vObj);
  else col = hl_tile(base, vRoofUv, seed);
  // weathering: moss-dark patches and sun-faded areas
  float p = hl_noise(vObj * 0.3);
  col *= mix(vec3(1.06), vec3(0.82, 0.83, 0.8), p * 0.55);
  // from across the street: patches of worn granules, and dark run-off streaks down the slope (not on metal)
  float worn = hl_fbm(vec3(vRoofUv * 0.9, seed * 3.0 + 1.0));
  float run = smoothstep(0.55, 0.9, hl_noise(vec3(vRoofUv.x * 2.2, vRoofUv.y * 0.13, seed + 5.0)));
  col *= (1.0 + 0.16 * (worn - 0.5)) * (1.0 - 0.11 * run * (id > 1.5 && id < 2.5 ? 0.3 : 1.0));
  diffuseColor.rgb = col;
}`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = hlRough;')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = hlMetal;');
  };
  m.customProgramCacheKey = () => 'hl-roof-4';
  return m;
}

export function houseTrimMaterial(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.68, metalness: 0, envMapIntensity: 0.6, side: THREE.DoubleSide });
}

export function houseGlassMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0, envMapIntensity: 1.3 });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.hlScale = patternUniform;
    sh.uniforms.hlGlow = windowGlow;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 opening;\nattribute vec2 opInfo;\nvarying vec4 vOp;\nvarying vec2 vOpInfo;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvOp = opening;\nvOpInfo = opInfo;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec4 vOp;\nvarying vec2 vOpInfo;\nfloat hlRough;\nuniform float hlGlow;\nvec3 hlEmit = vec3(0.0);\n${NOISE}`)
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
{
  float x = vOp.x, y = vOp.y, w = vOp.z, h = vOp.w;
  float kind = vOpInfo.x, r = vOpInfo.y;
  vec3 sash = diffuseColor.rgb;
  vec3 col;
  if (kind > 0.5 && kind < 1.5) {
    // a panelled door, sometimes with a light in its top part
    float glassTop = step(0.45, r);
    float inGlass = glassTop * hl_in(x, 0.16, w - 0.16) * hl_in(y, h - 0.62, h - 0.14);
    float panel = hl_in(x, 0.12, w * 0.5 - 0.05) + hl_in(x, w * 0.5 + 0.05, w - 0.12);
    float pr = panel * (hl_in(y, 0.15, h * 0.42) + (1.0 - glassTop) * hl_in(y, h * 0.48, h - 0.15));
    float edge = clamp(pr, 0.0, 1.0);
    col = sash * mix(1.0, 0.82, edge);
    col = mix(col, ${lin('#20272b')}, inGlass);
    float knob = 1.0 - smoothstep(0.025, 0.035, length(vec2(x - (w - 0.11), y - 1.0)));
    col = mix(col, ${lin('#c9a85a')}, knob);
    hlRough = mix(0.5, 0.08, inGlass);
  } else if (kind > 1.5 && kind < 2.5) {
    // a sectional garage door: four panels with grooves
    float f = fract(y / (h / 4.0));
    float groove = 1.0 - hl_in(f, 0.04, 0.97);
    float rib = hl_in(fract(x / 0.6), 0.0, 0.03);
    col = sash * (1.0 - groove * 0.35) * (1.0 - rib * 0.08);
    float win = step(0.6, r) * step(h * 0.75, y) * hl_in(fract(x / (w / 4.0)), 0.12, 0.88) * hl_in(f, 0.25, 0.8);
    col = mix(col, ${lin('#20272b')}, win);
    hlRough = mix(0.45, 0.1, win);
  } else {
    // a window: frame, a meeting rail, muntins on six-over-six sashes, glass with curtains or blinds
    float fw = kind > 2.5 && kind < 3.5 ? 0.04 : 0.06;
    float inner = hl_in(x, fw, w - fw) * hl_in(y, fw, h - fw);
    float rail = (kind < 2.5 || kind > 3.5) && h > 0.9 ? hl_in(y, h * 0.5 - 0.028, h * 0.5 + 0.028) : 0.0;
    float munt = 0.0;
    if (kind > 3.5) {
      munt += hl_in(x, w / 3.0 - 0.012, w / 3.0 + 0.012) + hl_in(x, 2.0 * w / 3.0 - 0.012, 2.0 * w / 3.0 + 0.012);
      munt += hl_in(y, h * 0.25 - 0.012, h * 0.25 + 0.012) + hl_in(y, h * 0.75 - 0.012, h * 0.75 + 0.012);
    }
    float glassM = inner * (1.0 - clamp(rail + munt, 0.0, 1.0));
    // the room behind: dark, lighter toward the top (ceiling light), a little per window
    vec3 g = mix(${lin('#161b1f')}, ${lin('#3a4148')}, smoothstep(0.0, 1.0, y / h) * 0.6 + r * 0.25);
    // curtains (both sides) or a blind pulled part way
    float cur = step(r, 0.3) * (1.0 - hl_in(x, w * 0.3, w * 0.7)) * step(h * 0.12, y);
    float blind = step(0.78, r) * step(h * (0.35 + 0.4 * fract(r * 7.0)), y);
    vec3 cc = mix(${lin('#d8d0bf')}, ${lin('#9a8f7c')}, fract(r * 13.0));
    g = mix(g, cc * (0.75 + 0.25 * sin(x * 60.0)), cur * 0.9);
    g = mix(g, ${lin('#e0dacc')}, blind * 0.92);
    // the sky and the street mirrored in the pane: lighter toward the top, a soft diagonal sheen
    float refl = 0.1 + 0.16 * smoothstep(0.2, 1.0, y / h) + 0.1 * smoothstep(0.35, 0.0, abs(fract((x + y * 0.8) / (w + h) * 1.3 + r) - 0.5));
    g = mix(g, ${lin('#9fb1c2')}, refl * (1.0 - cur) * (1.0 - blind));
    col = mix(sash, g, glassM);
    hlRough = mix(0.5, 0.05, glassM * (1.0 - cur) * (1.0 - blind));
    // dusk: the lamp on in about half the rooms, warm, brighter low in the pane (the lamp is below the ceiling),
    // softer through a curtain or a blind
    float lit = step(0.5, fract(r * 91.7 + 0.13));
    vec3 lamp = mix(${lin('#ffab52')}, ${lin('#ffd7a1')}, fract(r * 37.3));
    float through = mix(1.0, 0.55, max(cur, blind));
    hlEmit = lamp * glassM * lit * through * (1.15 - 0.45 * smoothstep(0.0, 1.0, y / h)) * 2.4 * hlGlow;
  }
  diffuseColor.rgb = col;
}`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = hlRough;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += hlEmit;');
  };
  m.customProgramCacheKey = () => 'hl-glass-3';
  return m;
}
