// Stairs: a straight flight and a ship ladder (loft). Sized by the floor-to-floor rise (item h): the number of
// risers comes from h (IRC R311.7.5: rise <= 7 3/4 in, tread >= 10 in; ship ladder: steeper, for lofts <= 200 sq ft).
// Item front (+y in plan, +z in the model) is the BOTTOM step; the flight climbs toward the back.
import { def, inch } from './define';
import type { Kit } from './kit';
import type { Plan } from './plan2d';

const RISE_MAX = inch(7.75);
const LADDER_RISE = inch(9.5);

/** Steps of a flight: n risers over h, n - 1 treads over the run d. */
export function flight(h: number, d: number, riseMax = RISE_MAX) {
  const n = Math.max(2, Math.ceil(h / riseMax - 1e-9));
  return { n, rise: h / n, tread: d / (n - 1) };
}

function straight(k: Kit) {
  const { w, d, h } = k;
  const f = flight(h, d);
  const front = d / 2;
  // Solid steps (white blocks with a clean line at each nosing, like the reference drawing).
  for (let i = 0; i < f.n - 1; i++) {
    const top = (i + 1) * f.rise;
    k.box('wood', w, top, f.tread, 0, 0, front - (i + 0.5) * f.tread);
  }
  // Handrail on the open (right) side: posts at the bottom and top, a rail 34 in over the nosings.
  const rh = inch(34), x = w / 2 - 0.03;
  const zB = front - f.tread / 2, zT = front - (f.n - 1.5) * f.tread;
  const yB = f.rise, yT = (f.n - 1) * f.rise;
  k.rod('metal', [x, yB, zB], [x, yB + rh, zB], 0.018);
  k.rod('metal', [x, yT, zT], [x, yT + rh, zT], 0.018);
  k.rod('metal', [x, yB + rh, zB], [x, yT + rh, zT], 0.02);
}

function shipLadder(k: Kit) {
  const { w, d, h } = k;
  const f = flight(h, d, LADDER_RISE);
  const front = d / 2, back = -d / 2, sw = 0.04;
  // Two stringers from the floor at the front to the loft edge at the back.
  for (const s of [-1, 1]) {
    const x = s * (w / 2 - sw / 2);
    k.bar('wood', [x, 0, front - 0.1], [x, h, back + 0.1], sw, 0.2);
    k.rod('metal', [x, 0.9, front - 0.05], [x, h + 0.9, back], 0.016);
  }
  for (let i = 0; i < f.n - 1; i++) {
    const t = (i + 1) / f.n;
    k.box('wood', w - 2 * sw, 0.035, Math.max(0.12, f.tread * 1.3), 0, t * h - 0.035, front - t * d);
  }
}

function stairPlan(p: Plan, h: number, riseMax: number, ladder: boolean) {
  const { w, d } = p;
  const f = flight(h, d, riseMax);
  p.outline(0, 'body');
  for (let i = 1; i < f.n - 1; i++) {
    const y = d / 2 - i * f.tread;
    p.line(-w / 2, y, w / 2, y, 'thin');
  }
  if (ladder) for (const s of [-1, 1]) p.line(s * (w / 2 - 0.02), -d / 2, s * (w / 2 - 0.02), d / 2, 'thin');
  // Walk line with an arrow pointing up the flight (toward the back).
  const y0 = d / 2 - Math.min(0.15, f.tread / 2), y1 = -d / 2 + 0.12, a = Math.min(0.1, w / 6);
  p.line(0, y0, 0, y1, 'line');
  p.poly([[-a, y1 + a * 1.4], [0, y1], [a, y1 + a * 1.4]], false, 'none', 'line');
  p.circle(0, y0, 0.03, 'body', 'thin');
}

export const stairs = [
  def({
    id: 'stair.straight', name: 'Stair, straight', category: 'living', size: { w: inch(36), d: 3.6, h: 3.04 },
    min: { w: inch(36), d: 2.2, h: 2.4 }, max: { w: 1.4, d: 6, h: 4 },
    mount: 'floor', rooms: ['living', 'hall', 'studio'], clearance: { front: inch(36) }, finishKinds: ['wood'], follows: ['wood'],
    // the handrail stands 34 in over the top nosing
    bbox: (s) => ({ ...s, h: s.h - flight(s.h, s.d).rise + inch(34) + 0.02 }),
    tags: ['stair', 'stairs', 'staircase', 'steps', 'upstairs', 'flight'],
    draw: straight,
    symbol: (p, it) => stairPlan(p, it.size.h, RISE_MAX, false),
  }),
  def({
    id: 'stair.ship', name: 'Ship ladder', category: 'living', size: { w: inch(24), d: 1.3, h: 3.04 },
    min: { w: inch(20), d: 0.8, h: 2.2 }, max: { w: 0.9, d: 2.2, h: 4 },
    mount: 'floor', rooms: ['living', 'hall', 'studio', 'bedroom'], clearance: { front: inch(30) }, finishKinds: ['wood'], follows: ['wood'],
    bbox: (s) => ({ ...s, h: s.h + 0.9 + 0.02 }),
    tags: ['stair', 'ladder', 'ship ladder', 'loft', 'alternating', 'steep'],
    draw: shipLadder,
    symbol: (p, it) => stairPlan(p, it.size.h, LADDER_RISE, true),
  }),
];
