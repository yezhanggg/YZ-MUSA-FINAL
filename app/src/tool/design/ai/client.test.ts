// The browser client end to end with the real handler and a mocked Anthropic client: brief -> options -> repaired
// doc; offline paths (no endpoint, no key); plan import -> doc in metres.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDesignHandler } from '../../../../../api/design';
import { blankDoc } from '../model';
import { adoptImport, furnish, furnishOptions, importPlan, rebase } from './client';
import type { CatalogLite } from './repair';

const CAT: CatalogLite[] = [
  { id: 'bed.queen', name: 'Queen bed', category: 'bedroom', size: { w: 1.6, d: 2.1, h: 0.6 }, mount: 'floor' },
  { id: 'sofa.3', name: 'Sofa', category: 'living', size: { w: 2.1, d: 0.9, h: 0.8 }, mount: 'floor' },
  { id: 'door.single', name: 'Door', category: 'door', size: { w: 0.86, d: 0.1, h: 2.03 }, mount: 'floor', opening: { kind: 'door', defaultSill: 0 } },
];
const empty = { exterior: '', roof: '', trim: '', defaultFloor: '', defaultWall: '', cabinets: '', counters: '', backsplash: '', bathTile: '' };

function fakeRes() {
  const r = { code: 0, body: undefined as unknown };
  return Object.assign(r, {
    status(c: number) {
      r.code = c;
      return this;
    },
    json(b: unknown) {
      r.body = b;
    },
    setHeader() {},
  });
}

describe('ai/client', () => {
  const create = vi.fn();
  const handler = createDesignHandler(() => ({ messages: { create } }) as never);
  let n = 0;
  const fetcher = (async (_url: string, init: { body: string }) => {
    const res = fakeRes();
    await handler({ method: 'POST', body: init.body, headers: { 'x-forwarded-for': `client-${n++}` } }, res);
    return { status: res.code, json: async () => res.body } as Response;
  }) as unknown as typeof fetch;
  beforeEach(() => {
    process.env.ANTHROPIC_API_KEY = 'test-key';
    create.mockReset();
  });
  afterEach(() => {
    delete process.env.ANTHROPIC_API_KEY;
  });

  it('furnish: brief in, repaired doc out', async () => {
    const doc = blankDoc({ w: 7.3, d: 6.1 });
    create.mockImplementation(async (req: { messages: { content: string }[] }) => {
      expect(req.messages[0].content).toContain('home office');
      return {
        stop_reason: 'end_turn',
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              title: 'Office and guest',
              summary: 'Desk by the window.',
              walls: [{ ref: 'w1', x1: 3.5, y1: 0.2, x2: 3.52, y2: 5.9 }],
              openings: [{ wall: 'w1', kind: 'door', type: 'door.single', t: 3, width: 0.86, swingLeft: false, hinge: 'a' }],
              rooms: [
                { name: 'Office', kind: 'office', x: 1.8, y: 3, floor: '' },
                { name: 'Guest', kind: 'bedroom', x: 5.4, y: 3, floor: '' },
              ],
              items: [
                { type: 'bed.queen', x: 5.4, y: 1.3, rot: 0, w: 0, d: 0, h: 0, elev: -1, finish: '', label: '', lift: false, accent: false },
                { type: 'sofa.3', x: 5.4, y: 1.3, rot: 0, w: 0, d: 0, h: 0, elev: -1, finish: '', label: '', lift: false, accent: false },
              ],
              finishes: empty,
              notes: [],
            }),
          },
        ],
      };
    });
    const r = await furnish({ doc, brief: 'home office + guest', catalog: CAT }, { fetcher });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.source).toBe('ai');
    const inner = r.doc.walls.filter((w) => w.kind === 'interior');
    expect(inner).toHaveLength(1);
    expect(inner[0].a.x).toBe(inner[0].b.x);
    expect(r.doc.items).toHaveLength(2);
    expect(r.report.overlaps).toBe(0);
    // rebase onto a doc the user changed meanwhile: still one interior wall, locked item kept
    const live = { ...doc, items: [{ id: 'lock', type: 'sofa.3', level: 0, pos: { x: 1.5, y: 5.4 }, rot: 0, size: CAT[1].size, elev: 0, locked: true }] };
    const next = rebase(r, live, CAT);
    expect(next.items.find((i) => i.id === 'lock')).toBeTruthy();
    expect(next.walls.filter((w) => w.kind === 'interior')).toHaveLength(1);
  });

  it('later options wait for the first to start (prompt cache), up to staggerMs', async () => {
    create.mockResolvedValue({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ title: 't', summary: '', walls: [], openings: [], rooms: [], items: [], finishes: empty, notes: [] }) }] });
    const starts: number[] = [];
    const t0 = Date.now();
    const slow: typeof fetch = async (u, init) => {
      starts.push(Date.now() - t0);
      await new Promise((r) => setTimeout(r, 30));
      return fetcher(u, init);
    };
    const { options } = await furnishOptions({ doc: blankDoc({ w: 6, d: 6 }), brief: 'studio', catalog: CAT }, 3, { fetcher: slow, staggerMs: 1000 });
    expect(options).toHaveLength(3);
    expect(starts[0]).toBeLessThan(20);
    expect(Math.min(starts[1], starts[2])).toBeGreaterThanOrEqual(25); // after the first answered, not after 1 s
    expect(Math.max(starts[1], starts[2])).toBeLessThan(900);
  });

  it('three options are three parallel requests with different emphasis', async () => {
    create.mockResolvedValue({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ title: 't', summary: '', walls: [], openings: [], rooms: [], items: [], finishes: empty, notes: [] }) }] });
    const { options, failure } = await furnishOptions({ doc: blankDoc({ w: 6, d: 6 }), brief: 'studio', catalog: CAT }, 3, { fetcher, staggerMs: 0 });
    expect(failure).toBeNull();
    expect(options).toHaveLength(3);
    const prompts = create.mock.calls.map((c) => c[0].messages[0].content as string);
    expect(new Set(prompts.map((p) => p.split('\n')[1])).size).toBe(3);
  });

  it('no endpoint (dev server 404) or no key: clear offline failure (templates absent here)', async () => {
    const notFound = (async () => ({ status: 404, json: async () => Promise.reject(new Error('not json')) }) as unknown as Response) as unknown as typeof fetch;
    const r = await furnishOptions({ doc: blankDoc({ w: 6, d: 6 }), brief: 'studio', catalog: CAT }, 2, { fetcher: notFound, staggerMs: 0 });
    expect(r.options.length + (r.failure ? 1 : 0)).toBeGreaterThan(0);
    if (!r.options.length) expect(r.failure!.message).toMatch(/not available|templates/);

    delete process.env.ANTHROPIC_API_KEY;
    const k = await furnish({ doc: blankDoc({ w: 6, d: 6 }), brief: 'studio', catalog: CAT }, { fetcher });
    expect(k.ok).toBe(false);
    if (!k.ok) expect(k.error).toBe('not_configured');
    const imp = await importPlan(new Blob(['x']), { fetcher, prepared: { data: 'AAAA', mediaType: 'image/png', width: 100, height: 100, previewUrl: null } });
    expect(imp.ok).toBe(false);
    if (!imp.ok) expect(imp.message).toMatch(/draw the walls by hand/);
  });

  it('a network error and an abort are told apart', async () => {
    const down = (async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;
    const r = await furnish({ doc: blankDoc({ w: 6, d: 6 }), brief: '', catalog: [] }, { fetcher: down });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe('offline');
    const stop = (async () => {
      throw Object.assign(new Error('aborted'), { name: 'AbortError' });
    }) as unknown as typeof fetch;
    const s = await furnish({ doc: blankDoc({ w: 6, d: 6 }), brief: '', catalog: [] }, { fetcher: stop });
    if (!s.ok) expect(s.error).toBe('aborted');
  });

  it('import: plan image -> doc in metres, adopted into the current doc', async () => {
    create.mockResolvedValueOnce({
      stop_reason: 'end_turn',
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            imageWidth: 800,
            imageHeight: 600,
            metresPerPixel: 0.0125,
            scaleSource: 'dimension',
            scaleEvidence: '24\'-7" side',
            walls: [
              { x1: 100, y1: 100, x2: 700, y2: 102, exterior: true },
              { x1: 700, y1: 100, x2: 700, y2: 500, exterior: true },
              { x1: 700, y1: 500, x2: 100, y2: 500, exterior: true },
              { x1: 100, y1: 500, x2: 101, y2: 100, exterior: true },
              { x1: 400, y1: 110, x2: 400, y2: 495, exterior: false },
            ],
            openings: [{ kind: 'door', style: 'single', x: 250, y: 500, widthPx: 70 }],
            rooms: [{ name: 'BED', kind: 'bedroom', x: 550, y: 300, areaSqft: -1 }],
            confidence: 0.9,
            notes: [],
          }),
        },
      ],
    });
    const r = await importPlan(new Blob(['x']), { fetcher, prepared: { data: 'AAAA', mediaType: 'image/png', width: 800, height: 600, previewUrl: null } });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.outcome.doc.footprint.w).toBeCloseTo(600 * 0.0125 + 0.15, 1);
    expect(r.outcome.doc.walls).toHaveLength(5);
    expect(r.outcome.doc.openings).toHaveLength(1);
    const cur = blankDoc({ w: 7, d: 6 });
    cur.meta.lotId = 'lot-1';
    cur.footprint.limits = { maxW: 9 };
    const next = adoptImport(r.outcome.doc, cur);
    expect(next.id).toBe(cur.id);
    expect(next.meta.lotId).toBe('lot-1');
    expect(next.meta.source).toBe('import');
    expect(next.footprint.limits).toEqual({ maxW: 9 });
  });
});
