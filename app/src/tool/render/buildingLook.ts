// The look of the neighbours in the full-screen 3D view, ported from the Blender stills' node shaders
// (tools/blender/render_lot.py facade_material and roof_material), on the attributes buildings.ts writes.
//   Facade: the building's palette colour with mild large-scale variation, a stone foundation band, punched
//   windows in bays of 2.6 to 3.2 m and floors of 3 m (light frames, a sill, glass that varies window by window, some
//   with blinds, the head in shadow so they read recessed), a thin dark band at the ground, dirt at the foot and
//   faint streaks. Edges are filtered with screen-space derivatives so the pattern does not shimmer far away.
//   Roofing: the roof's own colour times a fine shingle course pattern (with a matching bump), a little weathering;
//   flat roofs only the weathering.
import * as THREE from 'three';

const lin = (hex: string) => {
  const c = new THREE.Color(hex);
  return `vec3(${c.r.toFixed(5)}, ${c.g.toFixed(5)}, ${c.b.toFixed(5)})`;
};

const NOISE = /* glsl */ `
float bh_hash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float bh_noise(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(bh_hash(i), bh_hash(i + vec3(1, 0, 0)), f.x), mix(bh_hash(i + vec3(0, 1, 0)), bh_hash(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(bh_hash(i + vec3(0, 0, 1)), bh_hash(i + vec3(1, 0, 1)), f.x), mix(bh_hash(i + vec3(0, 1, 1)), bh_hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
float bh_fbm(vec3 x) { return 0.5 * bh_noise(x) + 0.3 * bh_noise(x * 2.03) + 0.2 * bh_noise(x * 4.01); }
// 1 between a and b, 0 outside, edges filtered over about a pixel.
float bh_in(float x, float a, float b) {
  float w = max(fwidth(x) * 0.75, 1e-4);
  return smoothstep(a - w, a + w, x) * (1.0 - smoothstep(b - w, b + w, x));
}
`;

export function facadeMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0, envMapIntensity: 0.8 });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 wallUv;\nattribute vec3 wallInfo;\nvarying vec2 vWallUv;\nvarying vec3 vWallInfo;\nvarying vec3 vObj;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWallUv = wallUv;\nvWallInfo = wallInfo;\nvObj = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec2 vWallUv;\nvarying vec3 vWallInfo;\nvarying vec3 vObj;\nfloat bhWin;\n${NOISE}`)
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
{
  float rnd = vWallInfo.x, hgt = vWallInfo.y, wl = vWallInfo.z;
  float U = vWallUv.x, V = vWallUv.y;
  vec3 base = diffuseColor.rgb;
  base = mix(base, base * ${lin('#4f4740')} * 2.2, bh_fbm(vObj * 0.25) * 0.4);
  base = mix(base, ${lin('#5b544c')}, bh_noise(vObj * 6.0) * 0.12 * (1.0 - smoothstep(0.02, 0.08, fwidth(vObj.x * 6.0) + fwidth(vObj.y * 6.0))));
  // foundation band
  base = mix(base, ${lin('#6f6a62')}, 0.6 * (1.0 - smoothstep(0.42, 0.48, V - rnd * 0.35)));
  // windows
  float bayw = 2.6 + rnd * 0.6;
  float uu = U / bayw;
  float bay = fract(uu + 0.5);
  float vv = (V - 0.35) / 3.0;
  float flo = fract(vv);
  float cellr = bh_hash(vec3(floor(uu + 0.5), floor(vv), rnd * 97.0));
  float hw = 0.17;
  float ok = step(1.0, V) * step(V, hgt - 0.6) * step(abs(U), wl * 0.5 - 0.7) * step(2.4, wl);
  float win = bh_in(bay, 0.5 - hw, 0.5 + hw) * bh_in(flo, 0.30, 0.78) * ok;
  float outer = bh_in(bay, 0.5 - hw - 0.025, 0.5 + hw + 0.025) * bh_in(flo, 0.28, 0.80) * ok;
  float frame = max(outer - win, 0.0);
  float blind = step(0.62, cellr) * step(0.78 - cellr * 0.35, flo);
  vec3 glass = mix(${lin('#2a3035')}, ${lin('#454c50')}, cellr);
  glass = mix(glass, ${lin('#b9b2a4')}, blind);
  glass = mix(glass, ${lin('#15191c')}, bh_in(flo, 0.71, 0.80));
  float sill = bh_in(bay, 0.5 - hw - 0.025, 0.5 + hw + 0.025) * ok * bh_in(flo, 0.255, 0.30);
  vec3 col = mix(base, ${lin('#d8d2c6')}, frame);
  col = mix(col, ${lin('#cfc9bc')}, sill);
  col = mix(col, glass, win);
  // a thin dark band where the wall meets the ground
  col = mix(col, ${lin('#4a453e')}, 1.0 - smoothstep(0.18, 0.24, V));
  // dirt at the foot and faint run-off streaks
  float foot = smoothstep(0.0, 1.2, V);
  float streak = smoothstep(0.45, 0.75, bh_fbm(vObj * vec3(1.4, 1.4, 0.07)));
  col = mix(col, ${lin('#3b342c')}, ((1.0 - foot) * 0.3 + streak * 0.08) * (1.0 - win));
  diffuseColor.rgb = col;
  bhWin = win;
}`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.12, bhWin);');
  };
  m.customProgramCacheKey = () => 'bh-facade-1';
  return m;
}

/** The shingle courses: 0.34 m by 0.145 m, rows offset by half, thin mortar lines (linear multipliers). */
function shingleTexture(): THREE.CanvasTexture {
  const W = 4 * 0.34, H = 4 * 0.145;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const g = c.getContext('2d')!;
  const px = 512 / W, py = 256 / H;
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let row = 0; row < 4; row++) {
    const off = row % 2 ? 0.17 : 0;
    for (let i = -1; i < 5; i++) {
      const x0 = (i * 0.34 + off) * px;
      const v = Math.round((0.86 + rnd() * 0.14) * 255);
      g.fillStyle = `rgb(${v},${v},${v})`;
      g.fillRect(x0, row * 0.145 * py, 0.34 * px, 0.145 * py);
    }
  }
  g.fillStyle = 'rgb(158,158,158)';
  for (let row = 0; row < 4; row++) {
    const off = row % 2 ? 0.17 : 0;
    g.fillRect(0, row * 0.145 * py, 512, 3);
    for (let i = -1; i < 5; i++) g.fillRect((i * 0.34 + off) * px - 1, row * 0.145 * py, 3, 0.145 * py);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1 / W, 1 / H);
  t.anisotropy = 8;
  return t;
}

export function roofingMaterial(): THREE.MeshStandardMaterial {
  const tex = shingleTexture();
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, map: tex, bumpMap: tex, bumpScale: 0.6, roughness: 0.78, metalness: 0, envMapIntensity: 0.7 });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float roofFlat;\nvarying float vFlat;\nvarying vec3 vObj;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFlat = roofFlat;\nvObj = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying float vFlat;\nvarying vec3 vObj;\n${NOISE}`)
      // Flat roofs: no shingles.
      .replace('#include <map_fragment>', '#ifdef USE_MAP\n diffuseColor.rgb *= mix(texture2D(map, vMapUv).rgb, vec3(1.0), vFlat);\n#endif')
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>\n{ float p = bh_fbm(vObj * 0.35); diffuseColor.rgb *= mix(vec3(1.06), vec3(0.8, 0.79, 0.77), p * 0.5); }`,
      );
  };
  m.customProgramCacheKey = () => 'bh-roofing-1';
  return m;
}
