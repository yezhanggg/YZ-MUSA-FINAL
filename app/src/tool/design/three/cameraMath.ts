// Camera poses for the design's 3D view, as plain numbers (no three objects), so fitting and the moves between modes
// are testable.
//
// A pose is a target point, an orbit direction (theta = azimuth round +Y from +Z, as OrbitControls measures it;
// phi = angle down from straight up), the height of the view at the target (viewH, metres) and a field of view
// (fov degrees; 0 = orthographic). An orthographic camera shows viewH metres top to bottom; a perspective one at
// distance viewH / (2 tan(fov/2)) shows the same at the target, so the two can hand over without a jump.
//
// Axon (the reference drawing): from the front-left, above. The front is plan y = d = three +Z, left is x = 0 = −X,
// so the camera sits at −X, +Z: theta = −45°. Elevation 35° (phi 55°).

export type P3 = [number, number, number];

export interface Pose {
  target: P3;
  theta: number;
  phi: number;
  viewH: number;
  /** Degrees; 0 = orthographic. */
  fov: number;
}

const DEG = Math.PI / 180;
export const AXON_DIR = { theta: -45 * DEG, phi: 55 * DEG };
/** Straight down, plan up = screen up (OrbitControls clamps phi a hair above 0). */
export const TOP_DIR = { theta: 0, phi: 1e-4 };
export const ORBIT_DIR = { theta: -32 * DEG, phi: 62 * DEG };
export const ORBIT_FOV = 40;
/** While moving between modes, an orthographic end is shown by a perspective camera with this narrow fov. */
export const ORTHO_STAND_IN_FOV = 3;

/** Limits OrbitControls gets in axon mode: a little orbit round the drawing's angle. */
export const AXON_LIMITS = { minAz: -100 * DEG, maxAz: 10 * DEG, minPolar: 28 * DEG, maxPolar: 78 * DEG };

/** Unit vector from the target toward the camera. */
export function dirOf(theta: number, phi: number): P3 {
  return [Math.sin(phi) * Math.sin(theta), Math.cos(phi), Math.sin(phi) * Math.cos(theta)];
}

/** Camera right and up vectors for a direction (right stays level; up is screen up). */
export function basisOf(theta: number, phi: number): { right: P3; up: P3; fwd: P3 } {
  const o = dirOf(theta, phi);
  const fwd: P3 = [-o[0], -o[1], -o[2]];
  const right: P3 = [Math.cos(theta), 0, -Math.sin(theta)];
  const up: P3 = [
    right[1] * fwd[2] - right[2] * fwd[1],
    right[2] * fwd[0] - right[0] * fwd[2],
    right[0] * fwd[1] - right[1] * fwd[0],
  ];
  const l = Math.hypot(...up) || 1;
  return { right, up: [up[0] / l, up[1] / l, up[2] / l], fwd };
}

const dot = (a: P3, b: P3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * The target and view height that frame all `pts` for a camera looking along (theta, phi) at a viewport of `aspect`
 * (width / height), leaving `margin` (share of the view) free round the edge, and `padTop` (share of the view
 * height, e.g. 72 px / pane height for the pane's toolbar) free over the top margin: the points sit centred in the
 * band under it.
 */
export function fitPoints(pts: readonly P3[], theta: number, phi: number, aspect: number, margin = 0.08, padTop = 0): { target: P3; viewH: number } {
  if (!pts.length) return { target: [0, 0, 0], viewH: 10 };
  const c: P3 = [0, 0, 0];
  for (const p of pts) for (let k = 0; k < 3; k++) c[k] += p[k] / pts.length;
  const { right, up } = basisOf(theta, phi);
  let r0 = Infinity, r1 = -Infinity, u0 = Infinity, u1 = -Infinity;
  for (const p of pts) {
    const q: P3 = [p[0] - c[0], p[1] - c[1], p[2] - c[2]];
    const r = dot(q, right), u = dot(q, up);
    r0 = Math.min(r0, r); r1 = Math.max(r1, r);
    u0 = Math.min(u0, u); u1 = Math.max(u1, u);
  }
  const pad = Math.min(0.5, Math.max(0, Number.isFinite(padTop) ? padTop : 0));
  const free = Math.max(0.2, 1 - 2 * margin);
  const viewH = Math.max((u1 - u0) / Math.max(0.15, free - pad), Math.max((r1 - r0) / Math.max(0.1, aspect), 0.5) / free);
  // Centred in the band under the pad: the target sits pad/2 of the view over the points' middle.
  const rm = (r0 + r1) / 2, um = (u0 + u1) / 2 + (pad * viewH) / 2;
  const target: P3 = [c[0] + right[0] * rm + up[0] * um, c[1] + right[1] * rm + up[1] * um, c[2] + right[2] * rm + up[2] * um];
  return { target, viewH };
}

/**
 * The camera fit's answer to the lifted callouts (three/Design3D CalloutFit), as a small state machine so it cannot
 * oscillate. A new callout set (key) always refits once on what it measures; after that, for the same set, the fit only
 * ever grows (when copies or labels still reach into the pane's top band or off its sides), at most `maxGrows` times.
 * It never shrinks until the set changes.
 */
export interface CalloutFitState {
  key: string;
  grows: number;
}
export type CalloutFitStep = 'reset' | 'fit' | 'grow' | 'hold';
export function calloutFitStep(
  st: CalloutFitState,
  now: { key: string; topPx: number; leftPx: number; rightPx: number; width: number; padPx: number },
  opts: { tol?: number; side?: number; maxGrows?: number } = {},
): CalloutFitStep {
  const tol = opts.tol ?? 6, side = opts.side ?? 4, maxGrows = opts.maxGrows ?? 3;
  if (now.key !== st.key) return now.key ? 'fit' : 'reset';
  if (!now.key) return 'hold';
  if (st.grows >= maxGrows) return 'hold';
  const crowded = now.topPx < now.padPx - tol || now.leftPx < side - tol || now.rightPx > now.width - side + tol;
  return crowded ? 'grow' : 'hold';
}

/** The 8 corners of a box. */
export function boxCorners(min: P3, max: P3): P3[] {
  const out: P3[] = [];
  for (const x of [min[0], max[0]]) for (const y of [min[1], max[1]]) for (const z of [min[2], max[2]]) out.push([x, y, z]);
  return out;
}

/** Distance of a perspective camera that shows viewH at the target. */
export const perspDistance = (viewH: number, fovDeg: number) => viewH / (2 * Math.tan((Math.max(0.5, fovDeg) * DEG) / 2));

/** Camera position for a pose (orthographic: `orthoDist` back along the direction). */
export function positionOf(p: Pose, orthoDist = 80): P3 {
  const o = dirOf(p.theta, p.phi);
  const dist = p.fov > 0 ? perspDistance(p.viewH, p.fov) : orthoDist;
  return [p.target[0] + o[0] * dist, p.target[1] + o[1] * dist, p.target[2] + o[2] * dist];
}

/** Angle a → b the short way round. */
export function lerpAngle(a: number, b: number, t: number) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

export const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/**
 * A pose part way from a to b. Orthographic ends are stood in for by a narrow perspective (ORTHO_STAND_IN_FOV);
 * view height and fov move in log space so the zoom feels even.
 */
export function lerpPose(a: Pose, b: Pose, t: number): Pose {
  const fa = a.fov || ORTHO_STAND_IN_FOV, fb = b.fov || ORTHO_STAND_IN_FOV;
  const L = (x: number, y: number) => x + (y - x) * t;
  const G = (x: number, y: number) => Math.exp(L(Math.log(x), Math.log(y)));
  return {
    target: [L(a.target[0], b.target[0]), L(a.target[1], b.target[1]), L(a.target[2], b.target[2])],
    theta: lerpAngle(a.theta, b.theta, t),
    phi: L(a.phi, b.phi),
    viewH: G(a.viewH, b.viewH),
    fov: G(fa, fb),
  };
}

/** Theta and phi of a camera at `pos` looking at `target`. */
export function anglesOf(pos: P3, target: P3): { theta: number; phi: number; dist: number } {
  const v: P3 = [pos[0] - target[0], pos[1] - target[1], pos[2] - target[2]];
  const dist = Math.hypot(...v) || 1e-9;
  return { theta: Math.atan2(v[0], v[2]), phi: Math.acos(Math.min(1, Math.max(-1, v[1] / dist))), dist };
}

/** Clamp a pose's direction into the axon limits. */
export function clampAxon(theta: number, phi: number) {
  return {
    theta: Math.min(AXON_LIMITS.maxAz, Math.max(AXON_LIMITS.minAz, theta)),
    phi: Math.min(AXON_LIMITS.maxPolar, Math.max(AXON_LIMITS.minPolar, phi)),
  };
}

/** Unit plan vector (x, y) from the target toward the camera, level (for picking the walls that face it). */
export function planToward(theta: number): { x: number; y: number } {
  return { x: Math.sin(theta), y: Math.cos(theta) };
}

/** The finite points of a list (a missing list is empty). */
export function finitePoints(pts: readonly P3[] | null | undefined): readonly P3[] {
  if (!Array.isArray(pts)) return [];
  const ok = (p: P3) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]) && Number.isFinite(p[2]);
  return pts.every(ok) ? pts : pts.filter(ok);
}
