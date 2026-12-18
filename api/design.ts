// Vercel serverless function (Node): POST /api/design
// Design Studio AI. Two actions:
//   furnish: the cottage shell + a brief + the catalog -> one complete layout (walls, openings, rooms, items, finishes)
//   import:  a floor plan image (or PDF) -> walls, openings and rooms in image pixels, with a scale and a confidence
// Claude answers in a strict JSON schema (structured outputs). The answer is checked here (types only from the
// catalog sent, walls that exist, numbers inside the footprint) and again in the browser (ai/repair.ts) against the
// real catalog and model. The key stays on the server (ANTHROPIC_API_KEY); the browser never sees it.
// Each answer carries `usage` (input/output/cache tokens and wall time) for cost tracking; the catalog + instructions
// block is cached, so repeat calls within 5 minutes read it at a tenth of the price.
import Anthropic from '@anthropic-ai/sdk';
import type { MessageCreateParamsNonStreaming, TextBlock } from '@anthropic-ai/sdk/resources/messages';
import {
  FURNISH_SYSTEM,
  IMPORT_SCHEMA,
  IMPORT_SYSTEM,
  MAX_BODY,
  catalogText,
  checkBody,
  finishesText,
  furnishSchema,
  furnishUserText,
  importUserText,
  sanitizeFurnish,
  sanitizeImport,
  splitCatalogIds,
  type DesignResponse,
  type DesignUsage,
  type FurnishBody,
  type ImportBody,
} from '../app/src/tool/design/ai/schema.js';

interface Req {
  method?: string;
  body?: unknown;
  headers: Record<string, string | string[] | undefined>;
  socket?: { remoteAddress?: string };
}
interface Res {
  status(code: number): Res;
  json(body: unknown): void;
  setHeader(name: string, value: string): void;
}

type Client = Pick<Anthropic, 'messages'>;

/** Sonnet: good spatial sense and vision at a usable speed. DESIGN_MODEL overrides. */
export const DEFAULT_DESIGN_MODEL = 'claude-sonnet-5-5';
/** Thinking depth. Furnish stays light so three options come back inside the function's time limit. */
export const DEFAULT_EFFORT = { furnish: 'low', import: 'medium' } as const;
/** Room for thinking plus a full layout (about 60 items) or a dense plan trace. */
export const MAX_OUTPUT_TOKENS = 16_000;

// ------------------------------------------------------------------ rate limit (per instance, in memory)
const WINDOW_MS = 10 * 60 * 1000;
/** One "Suggest" asks for up to three options at once, so the window allows about eight rounds. */
export const MAX_REQUESTS = 24;
const hits = new Map<string, number[]>();

export function rateLimited(ip: string, now = Date.now()) {
  const list = (hits.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 5000) hits.clear();
  return list.length > MAX_REQUESTS;
}

/** Model requests per UTC day for this instance. DESIGN_DAILY_CAP overrides. */
export const DEFAULT_DAILY_CAP = 400;
let day = { key: '', count: 0 };
export function overDailyCap(now = Date.now(), cap = Number(process.env.DESIGN_DAILY_CAP) || DEFAULT_DAILY_CAP) {
  const key = new Date(now).toISOString().slice(0, 10);
  if (day.key !== key) day = { key, count: 0 };
  day.count++;
  return day.count > cap;
}

/** Spend limit or no credit left on the account. */
export function isOverBudget(e: unknown) {
  const m = String((e as Error)?.message ?? '');
  return /spend(ing)? limit|usage limit|credit balance|billing/i.test(m);
}

const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
type Effort = (typeof EFFORTS)[number];
const effortFor = (action: 'furnish' | 'import'): Effort => {
  const v = process.env[action === 'furnish' ? 'DESIGN_FURNISH_EFFORT' : 'DESIGN_IMPORT_EFFORT'] as Effort | undefined;
  return v && EFFORTS.includes(v) ? v : DEFAULT_EFFORT[action];
};

/** Token counts and wall time of one call (no content): for cost tracking in the panel and in QA runs. */
export function usageOf(u: Partial<Record<'input_tokens' | 'output_tokens' | 'cache_read_input_tokens' | 'cache_creation_input_tokens', number | null>> | undefined, ms: number): DesignUsage {
  const n = (v: number | null | undefined) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  return { input: n(u?.input_tokens), output: n(u?.output_tokens), cacheRead: n(u?.cache_read_input_tokens), cacheWrite: n(u?.cache_creation_input_tokens), ms };
}

function safeJson(s: string) {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

/** The JSON text of the answer (structured outputs put it in the text block). */
function answerJson(content: { type: string }[]) {
  const t = content
    .filter((b): b is TextBlock => b.type === 'text')
    .map((b) => b.text)
    .join('')
    .trim();
  return t ? safeJson(t) : null;
}

export function furnishParams(body: FurnishBody, model: string): MessageCreateParamsNonStreaming {
  const { openingIds, itemIds } = splitCatalogIds(body.catalog);
  return {
    model,
    max_tokens: MAX_OUTPUT_TOKENS,
    // Instructions, then catalog + finishes: both stable within a session, so both are cached.
    system: [
      { type: 'text', text: FURNISH_SYSTEM },
      { type: 'text', text: `${catalogText(body.catalog)}\n\n${finishesText(body.finishes)}`, cache_control: { type: 'ephemeral' } },
    ],
    messages: [{ role: 'user', content: furnishUserText(body) }],
    output_config: { format: { type: 'json_schema', schema: furnishSchema(itemIds, openingIds) }, effort: effortFor('furnish') },
  };
}

export function importParams(body: ImportBody, model: string): MessageCreateParamsNonStreaming {
  const file =
    body.mediaType === 'application/pdf'
      ? ({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: body.data } } as const)
      : ({ type: 'image', source: { type: 'base64', media_type: body.mediaType, data: body.data } } as const);
  return {
    model,
    max_tokens: MAX_OUTPUT_TOKENS,
    system: [{ type: 'text', text: IMPORT_SYSTEM, cache_control: { type: 'ephemeral' } }],
    messages: [{ role: 'user', content: [file, { type: 'text', text: importUserText(body) }] }],
    output_config: { format: { type: 'json_schema', schema: IMPORT_SCHEMA }, effort: effortFor('import') },
  };
}

export function createDesignHandler(makeClient: (key: string) => Client = (key) => new Anthropic({ apiKey: key, maxRetries: 0, timeout: 58_000 })) {
  return async function handler(req: Req, res: Res) {
    const send = (code: number, body: DesignResponse) => {
      res.setHeader('Cache-Control', 'no-store');
      res.status(code).json(body);
    };
    if (req.method !== 'POST') return send(405, { type: 'error', error: 'bad_request', message: 'POST only' });
    const key = process.env.ANTHROPIC_API_KEY;
    if (!key) return send(503, { type: 'error', error: 'not_configured', message: 'Design AI is not set up here (needs ANTHROPIC_API_KEY on the server).' });

    const raw = typeof req.body === 'string' ? req.body : req.body == null ? '' : JSON.stringify(req.body);
    if (raw.length > MAX_BODY) return send(413, { type: 'error', error: 'too_large', message: 'The request is too large. Use an image under about 3 MB.' });
    const parsed = typeof req.body === 'string' ? safeJson(req.body) : req.body;
    const checked = checkBody(parsed);
    if (!checked.ok) return send(400, { type: 'error', error: 'bad_request', message: checked.reason });

    const ip = String(req.headers['x-forwarded-for'] ?? req.socket?.remoteAddress ?? 'unknown').split(',')[0].trim();
    if (rateLimited(ip)) return send(429, { type: 'error', error: 'rate_limited', message: 'Too many design requests. Try again in a few minutes.' });
    if (overDailyCap()) return send(429, { type: 'error', error: 'rate_limited', message: 'The design assistant has done its share for today. Try again tomorrow.' });

    const body = checked.body;
    const model = process.env.DESIGN_MODEL || DEFAULT_DESIGN_MODEL;
    const client = makeClient(key);
    try {
      const params = body.action === 'furnish' ? furnishParams(body, model) : importParams(body, model);
      const t0 = Date.now();
      const msg = await client.messages.create(params);
      const usage = usageOf(msg.usage, Date.now() - t0);
      if (msg.stop_reason === 'refusal') return send(422, { type: 'error', error: 'refused', message: 'The assistant declined this request. Try a different brief or image.' });
      if (msg.stop_reason === 'max_tokens') return send(502, { type: 'error', error: 'upstream', message: 'The answer was too long and got cut off. Try a smaller brief or a simpler plan.' });
      const json = answerJson(msg.content);
      if (!json) return send(502, { type: 'error', error: 'upstream', message: 'The assistant did not return a design.' });
      if (body.action === 'furnish') {
        const { openingIds, itemIds } = splitCatalogIds(body.catalog);
        const { option, dropped } = sanitizeFurnish(json, {
          w: body.doc.w,
          d: body.doc.d,
          catalogIds: new Set(itemIds),
          openingIds: new Set(openingIds),
          wallIds: new Set(body.doc.walls.map((w) => w.id)),
          finishIds: new Set(body.finishes),
        });
        return send(200, { type: 'furnish', option, dropped, model, usage });
      }
      const { plan, dropped } = sanitizeImport(json, { width: body.width, height: body.height });
      return send(200, { type: 'import', plan, dropped, model, usage });
    } catch (e) {
      if (isOverBudget(e)) return send(429, { type: 'error', error: 'rate_limited', message: 'The design assistant has used its budget for this month.' });
      if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) return send(503, { type: 'error', error: 'not_configured', message: `The server key was refused${(e as { status?: number }).status ? ` (HTTP ${(e as { status?: number }).status})` : ''}.` });
      if (e instanceof Anthropic.RateLimitError) return send(429, { type: 'error', error: 'rate_limited', message: 'The assistant is busy. Try again in a minute.' });
      return send(502, { type: 'error', error: 'upstream', message: String((e as Error)?.message ?? e).slice(0, 300) });
    }
  };
}

export default createDesignHandler();
