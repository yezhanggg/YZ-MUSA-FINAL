// Dev-only: the app's Vite config on another port (5410), with /api/design answered by the real handler and a fake
// Claude that returns canned layouts/traces. Never used by the app or its build.
import { resolve } from 'node:path';
import type { Plugin } from 'vite';
import { mergeConfig } from 'vite';
import base from '../../../../../../vite.config';

const ROOT = resolve(import.meta.dirname, '../../../../../..');
type P = { messages: { content: string | { type: string; text?: string }[] }[] };

const r2 = (v: number) => Math.round(v * 100) / 100;
export function furnishAnswer(text: string) {
  const shell = JSON.parse(/SHELL \(level \d+\): (\{.*\})/.exec(text)![1]) as { w: number; d: number; walls: { id: string; a: [number, number]; b: [number, number]; kind: string }[] };
  const variant = /open and airy/.test(text) ? 1 : /storage and privacy/.test(text) ? 2 : 0;
  const { w, d } = shell;
  const ext = (side: 'top' | 'bottom' | 'left' | 'right') =>
    shell.walls.find((x) => x.kind === 'exterior' && (side === 'top' ? x.a[1] < 0.2 && x.b[1] < 0.2 : side === 'bottom' ? x.a[1] > d - 0.2 && x.b[1] > d - 0.2 : side === 'left' ? x.a[0] < 0.2 && x.b[0] < 0.2 : x.a[0] > w - 0.2 && x.b[0] > w - 0.2))!;
  const tAt = (wall: { a: [number, number]; b: [number, number] }, x: number, y: number) => r2(Math.hypot(x - wall.a[0], y - wall.a[1]));
  const top = ext('top');
  const bottom = ext('bottom');
  const left = ext('left');
  const right = ext('right');
  const I = (type: string, x: number, y: number, rot = 0, extra: Record<string, unknown> = {}) => ({ type, x, y, rot, w: 0, d: 0, h: 0, elev: -1, finish: '', label: '', lift: false, accent: false, ...extra });
  const split = variant === 1 ? 4.6 : 4.2;
  const walls = variant === 1 ? [{ ref: 'w1', x1: split, y1: 0.075, x2: split + 0.03, y2: 3.4 }, { ref: 'w2', x1: split, y1: 3.4, x2: w - 0.075, y2: 3.38 }] : [{ ref: 'w1', x1: split, y1: 0.075, x2: split, y2: d - 0.075 }, { ref: 'w2', x1: split, y1: 3.6, x2: w - 0.1, y2: 3.62 }];
  const bathY = variant === 1 ? 3.4 : 3.6;
  const option = {
    title: ['Calm one bedroom', 'Open loft living', 'Private and stowed'][variant],
    summary: ['Bedroom and bath share the quiet side; the kitchen runs along the back wall and the living space opens to the front door.', 'A sleeping corner behind a short wall keeps the main room one open space from kitchen to sofa.', 'A closed bedroom with a full wardrobe wall and a bath off the hall; the living room keeps its own corner.'][variant],
    walls,
    openings: [
      { wall: 'w1', kind: 'door', type: 'door.single', t: variant === 1 ? 2.2 : 2.1, width: 0.86, swingLeft: false, hinge: 'a' },
      { wall: 'w1', kind: 'door', type: 'door.pocket', t: variant === 1 ? 3.0 : 4.7, width: 0.81, swingLeft: false, hinge: 'a' },
      { wall: bottom.id, kind: 'door', type: 'door.single', t: tAt(bottom, 3.3, d - 0.075), width: 0.91, swingLeft: true, hinge: 'b' },
      { wall: top.id, kind: 'window', type: 'window.casement', t: tAt(top, 5.8, 0.075), width: 1.2, swingLeft: false, hinge: 'a' },
      { wall: left.id, kind: 'window', type: 'window.picture', t: tAt(left, 0.075, 4.4), width: 1.5, swingLeft: false, hinge: 'a' },
      { wall: right.id, kind: 'window', type: 'window.casement', t: tAt(right, w - 0.075, 1.8), width: 0.9, swingLeft: false, hinge: 'a' },
    ],
    rooms: [
      { name: 'Bedroom', kind: 'bedroom', x: 5.7, y: 1.6, floor: 'floor.oak' },
      { name: 'Bath', kind: 'bath', x: 5.7, y: bathY + 1.1, floor: '' },
      { name: variant === 1 ? 'Great Room' : 'Living + Kitchen', kind: 'living', x: 2.1, y: 3.2, floor: '' },
    ],
    items: [
      I('bed.queen', 5.7, 1.25, 0, { label: 'QUEEN BED', lift: true }),
      I('nightstand', 4.65, 0.4),
      I('nightstand', 6.75, 0.4),
      variant === 2 ? I('wardrobe', 4.6, 2.85, 270, { label: 'WARDROBE WALL', lift: true }) : I('dresser', 5.7, 3.25, 180),
      I('kitchen.fridge', 0.62, 0.55, 0),
      I('kitchen.base', 1.4, 0.47),
      I('kitchen.base', 2.0, 0.47),
      I('kitchen.range', 2.65, 0.48, 0, { accent: true }),
      I('kitchen.base', 3.3, 0.47),
      I('kitchen.wall', 2.0, 0.3, 0, { elev: 1.4 }),
      I('table.round', 2.6, 2.3, 0, { label: 'DINING NOOK', lift: true }),
      I('chair.dining', 2.0, 2.3, 270),
      I('chair.dining', 3.2, 2.3, 90),
      I('sofa.3', 1.6, 5.45, 180, { accent: variant !== 1 }),
      I('table.coffee', 1.6, 4.6),
      I('rug.rect', 1.6, 4.7),
      I('chair.arm', 0.62, 3.6, 270),
      I('bookshelf.low', 3.7, 3.4, 90),
    ],
    finishes: { exterior: '', roof: '', trim: '', defaultFloor: 'floor.oak', defaultWall: '', cabinets: '', counters: '', backsplash: '', bathTile: '' },
    notes: variant === 0 ? ['The bath is small; a 36 in shower fits, a tub does not.'] : [],
  };
  return option;
}

export function importAnswer() {
  const P = (x: number, y: number) => [80 + x * 60, 80 + y * 60];
  const seg = (x1: number, y1: number, x2: number, y2: number, exterior: boolean, j = 0) => {
    const [a, b] = P(x1, y1);
    const [c, e] = P(x2, y2);
    return { x1: a + j, y1: b - j, x2: c - j, y2: e + j, exterior };
  };
  return {
    imageWidth: 760,
    imageHeight: 670,
    metresPerPixel: 10.0076 / 600,
    scaleSource: 'dimension',
    scaleEvidence: '32\'-10" overall across the top',
    walls: [
      seg(0, 0, 10, 0, true, 2), seg(10, 0, 10, 7.5, true, -2), seg(10, 7.5, 6.1, 7.5, true, 1), seg(5.2, 7.5, 0, 7.5, true), seg(0, 7.5, 0, 0, true, 2),
      seg(4, 0, 4, 2.0, false, 1), seg(4, 2.8, 4, 7.5, false), seg(4, 3.5, 7.0, 3.5, false, -1), seg(7.8, 3.5, 10, 3.5, false, 2),
    ],
    openings: [
      { kind: 'door', style: 'single', x: 80 + 5.65 * 60, y: 530, widthPx: 54 },
      { kind: 'opening', style: 'cased', x: 320, y: 80 + 2.4 * 60, widthPx: 48 },
      { kind: 'door', style: 'single', x: 80 + 7.4 * 60, y: 290, widthPx: 48 },
      { kind: 'window', style: 'casement', x: 200, y: 80, widthPx: 96 },
      { kind: 'window', style: 'casement', x: 566, y: 80, widthPx: 72 },
      { kind: 'window', style: 'casement', x: 680, y: 170, widthPx: 60 },
    ],
    rooms: [
      { name: 'LIVING ROOM', kind: 'living', x: 200, y: 308, areaSqft: -1 },
      { name: 'BEDROOM', kind: 'bedroom', x: 500, y: 182, areaSqft: -1 },
      { name: 'KITCHEN', kind: 'kitchen', x: 500, y: 410, areaSqft: -1 },
    ],
    confidence: 0.86,
    notes: ['The door swing at the entry is drawn; its leaf is ignored.'],
  };
}

function mockDesign(): Plugin {
  return {
    name: 'mock-design',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/api/design', async (req, res) => {
        const chunks: Buffer[] = [];
        for await (const c of req) chunks.push(c as Buffer);
        const text = Buffer.concat(chunks).toString('utf8');
        const mod = await server.ssrLoadModule(resolve(ROOT, 'api/design.ts'));
        const fake = {
          messages: {
            create: async (p: P) => {
              await new Promise((r) => setTimeout(r, 1200));
              const c = p.messages[0].content;
              const json = typeof c === 'string' ? furnishAnswer(c) : importAnswer();
              return { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(json) }] };
            },
          },
        };
        const handler = mod.createDesignHandler(() => fake);
        const nokey = text.includes('#nokey');
        const had = process.env.ANTHROPIC_API_KEY;
        if (nokey) delete process.env.ANTHROPIC_API_KEY;
        else process.env.ANTHROPIC_API_KEY = had || 'mock-not-a-key';
        let code = 200;
        let body: unknown = null;
        const shim = { status: (x: number) => ((code = x), shim), json: (b: unknown) => void (body = b), setHeader: (k: string, v: string) => res.setHeader(k, v) };
        const run = handler({ method: req.method, body: text, headers: req.headers, socket: req.socket }, shim);
        if (had) process.env.ANTHROPIC_API_KEY = had;
        else delete process.env.ANTHROPIC_API_KEY;
        await run;
        res.statusCode = code;
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify(body));
      });
    },
  };
}

export default mergeConfig(base, { server: { port: 5410, strictPort: true, host: '127.0.0.1', hmr: false, watch: null }, plugins: [mockDesign()] });
