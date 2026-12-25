// The sky dome of the full-screen 3D view. The sky map (sky_env.hdr) gives the day's colours by height; the rest
// follows the sun of the slider: the sun's disc with a soft glow round it, a warm band along the horizon on the sun's
// side as it gets low (rose-grey opposite), the high sky deepening, and a deep blue once it is down. A little thin
// high cloud keeps the sky from being one clean gradient. The haze toward the horizon (and the fog over the far
// ground, hazeColour) dims and warms with the sun, so the far ground and the sky still meet in one colour.
// The dome is a backdrop only: the scene is lit by the sky map and the sun as before.

/** The horizon haze of the sky map by day (linear). */
export const HAZE: readonly [number, number, number] = [0.8, 0.79, 0.76];

/** Where the map is read for its colours by height: the side away from the sun painted into it (lon 135 degrees). */
export const MAP_U = 0.37;

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** How low the sun stands, 1 at the horizon to 0 from about 25 degrees up. `dirY`: the unit direction's up part. */
export const lowSun = (dirY: number) => 1 - smooth(0.03, 0.42, Math.max(0, dirY));

/**
 * The haze now (linear): the day's haze dimmed as the sun's strength (`light`, 0 to 1 of the full day's) falls,
 * a little warm while the sun is low and still up, toward blue-grey when it is down.
 */
export function hazeColour(light: number, dirY: number): [number, number, number] {
  const l = Math.min(1, Math.max(0, light));
  const k = 0.4 + 0.6 * l;
  const warm = lowSun(dirY) * smooth(0, 0.35, l) * 0.6;
  const cold = 1 - smooth(0, 0.3, l);
  const tint = [1 + 0.06 * warm - 0.12 * cold, 1 - 0.05 * warm - 0.04 * cold, 1 - 0.16 * warm + 0.14 * cold];
  return [HAZE[0] * k * tint[0], HAZE[1] * k * tint[1], HAZE[2] * k * tint[2]];
}

/** The dome's warm band along the horizon (linear), by how far a plan direction faces the sun's side (0 to 1). */
const warmBand = (light: number, toward: number): [number, number, number] => {
  const k = Math.pow(Math.min(1, Math.max(0, toward)), 2.5), l = 0.5 + 0.5 * Math.min(1, Math.max(0, light));
  return [(0.66 + (1.3 - 0.66) * k) * l, (0.55 + (0.74 - 0.55) * k) * l, (0.6 + (0.36 - 0.6) * k) * l];
};

/**
 * The haze as the dome shows it at the horizon toward one side: `toward` is 1 facing the sun's plan direction and 0
 * facing away. The fog over the far ground takes this colour for the side the camera looks to, so ground and sky
 * meet. Kept in step with the dome's shader below.
 */
export function hazeToward(light: number, dirY: number, toward: number): [number, number, number] {
  const base = hazeColour(light, dirY), warm = warmBand(light, toward);
  const t = Math.min(1, Math.max(0, toward));
  const k = lowSun(dirY) * smooth(0, 0.25, Math.min(1, Math.max(0, light))) * 0.55 * t * t;
  return [base[0] + (warm[0] * 0.9 - base[0]) * k, base[1] + (warm[1] * 0.9 - base[1]) * k, base[2] + (warm[2] * 0.9 - base[2]) * k];
}

export const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize((modelMatrix * vec4(position, 0.0)).xyz);
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww;
}`;

export const SKY_FRAG = /* glsl */ `
uniform sampler2D map;
uniform vec3 haze;
uniform float strength;
uniform vec3 sunDir;
uniform float light;
varying vec3 vDir;

float skHash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float skNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(skHash(i), skHash(i + vec2(1.0, 0.0)), u.x), mix(skHash(i + vec2(0.0, 1.0)), skHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float skFbm(vec2 p) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 5; i++) { s += a * skNoise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 7.3; a *= 0.5; }
  return s;
}

void main() {
  vec3 d = normalize(vDir);
  float up = clamp(d.y, -1.0, 1.0);
  // the day's colours by height, read away from the sun painted into the map (the sun here follows the slider)
  float v = asin(up) * 0.31830989 + 0.5;
  vec3 sky = texture2D(map, vec2(${MAP_U.toFixed(2)}, max(v, 0.505))).rgb * strength;

  float e = clamp(sunDir.y, 0.0, 1.0);
  float low = 1.0 - smoothstep(0.03, 0.42, e);
  float dusk = 1.0 - smoothstep(0.0, 0.6, light);
  float seen = smoothstep(0.0, 0.25, light);
  vec2 dh = normalize(d.xz + vec2(1e-5)), sh = normalize(sunDir.xz + vec2(1e-5));
  // (held to 0..1: a hair under 0, straight away from the sun, and the powers below have no value)
  float toward = clamp(0.5 + 0.5 * dot(dh, sh), 0.0, 1.0);
  float band = exp(-max(up, 0.0) * 5.5);
  vec3 sunCol = mix(vec3(1.0, 0.6, 0.32), vec3(1.0, 0.965, 0.918), smoothstep(0.035, 0.42, e));

  // a low sun: the high sky a little deeper, the horizon warm on the sun's side and rose-grey opposite
  sky *= mix(vec3(1.0), vec3(0.8, 0.86, 1.0), low * 0.7);
  vec3 warm = mix(vec3(0.66, 0.55, 0.6), vec3(1.3, 0.74, 0.36), pow(toward, 2.5)) * (0.5 + 0.5 * light);
  sky = mix(sky, warm, low * band * 0.85);
  // the sun down: toward a deep blue, the last warmth low on its side
  vec3 night = mix(vec3(0.05, 0.075, 0.15), vec3(0.4, 0.24, 0.19), band * pow(toward, 3.0));
  sky = mix(sky, night, dusk * 0.82);

  // thin high cloud, sparse, in the sun's colour
  float cl = skFbm(d.xz / (max(up, 0.0) + 0.2) * 0.85 + vec2(3.1, 1.7));
  float cov = smoothstep(0.5, 0.8, cl) * smoothstep(0.04, 0.3, up);
  vec3 ccol = mix(vec3(0.92, 0.94, 1.0), sunCol * 1.1, low * (0.35 + 0.65 * pow(toward, 2.0))) * (0.3 + 0.7 * light) * (0.75 + 0.5 * cl);
  sky = mix(sky, max(sky, ccol), cov * 0.32);

  // into the haze toward the horizon and under it (the map's own ground is dark)
  vec3 hz = mix(haze, warm * 0.9, low * seen * 0.55 * pow(toward, 2.0));
  vec3 c = mix(hz, sky, smoothstep(-0.02, 0.22, up));

  // the sun: its glow, wider and stronger through the thick air near the horizon, and its disc
  float m = max(dot(d, sunDir), 0.0);
  float glow = 0.1 * pow(m, 6.0) + 0.3 * pow(m, 48.0) + 1.2 * pow(m, 500.0);
  float disc = smoothstep(0.999940, 0.999972, m);
  c += sunCol * seen * smoothstep(-0.04, 0.01, up) * (glow * (0.4 + 0.9 * low) + disc * 24.0);

  gl_FragColor = vec4(max(c, 0.0), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/**
 * How strong the sun's shade lies on the ground (0 to 1) for the sun's strength against the default view's (1): full
 * from about 5 degrees up, thinning through the last degrees, none once the sun is down (the sky alone lights the
 * ground then, evenly, and a shadow map of a sun on the horizon would streak across the whole street).
 */
export function shadeShare(light: number): number {
  const t = Math.min(1, Math.max(0, light / 0.35));
  return t * t * (3 - 2 * t);
}
