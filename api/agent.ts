// Vercel serverless function (Node): POST /api/agent
// The browser sends the conversation and a context object. Claude answers or asks for tools. Tools run in the
// browser (with the report's own code), and their results come back in the next request. No key in the client.
import Anthropic from '@anthropic-ai/sdk';
import type { MessageParam, Tool, ToolUseBlock, TextBlock } from '@anthropic-ai/sdk/resources/messages';
import { DEFAULT_MODEL, MAX_ROUNDS, SYSTEM_PROMPT, TOOLS, type AgentContext, type AgentResponse } from '../agent/schema.js';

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

// ------------------------------------------------------------------ rate limit (per instance, in memory)
const WINDOW_MS = 10 * 60 * 1000;
const MAX_REQUESTS = 80; // one question can take up to MAX_ROUNDS + 1 requests
const hits = new Map<string, number[]>();

export function rateLimited(ip: string, now = Date.now()) {
  const list = (hits.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 5000) hits.clear();
  return list.length > MAX_REQUESTS;
}

// ------------------------------------------------------------------ daily cap (per instance, in memory)
/** Model requests per UTC day before the agent says it is resting. AGENT_DAILY_CAP overrides. */
export const DEFAULT_DAILY_CAP = 2000;
let day = { key: '', count: 0 };

export function overDailyCap(now = Date.now(), cap = Number(process.env.AGENT_DAILY_CAP) || DEFAULT_DAILY_CAP) {
  const key = new Date(now).toISOString().slice(0, 10);
  if (day.key !== key) day = { key, count: 0 };
  day.count++;
  return day.count > cap;
}

/** Longest reply, in tokens. Answers are 1 to 4 short sentences, but the model's thinking counts too: at 1024 one
 *  eval answer was cut off mid-list, and at 2048 a text-search answer (eval ladder-14, Nov 15: about 1,800 tokens of
 *  thinking over long quoted passages) lost its next step. Only tokens used are billed. */
export const MAX_OUTPUT_TOKENS = 4096;

/** Tool rounds since the user's last question (trailing tool_result turns). */
export function roundsSoFar(messages: MessageParam[]) {
  let n = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role !== 'user') continue;
    const blocks = Array.isArray(m.content) ? m.content : [];
    if (blocks.some((b) => (b as { type?: string }).type === 'tool_result')) n++;
    else break;
  }
  return n;
}

function valid(body: unknown): body is { messages: MessageParam[]; context: AgentContext } {
  const b = body as { messages?: unknown; context?: unknown } | null;
  return !!b && Array.isArray(b.messages) && b.messages.length > 0 && b.messages.length <= 60 && typeof b.context === 'object' && JSON.stringify(b).length < 200_000;
}

const THINKING = new Set(['thinking', 'redacted_thinking']);

/** Claude's thinking blocks are tied to the exact conversation they came from, and that includes the context in the
 *  system prompt, which changes as the user moves the map. A block sent back after that change fails with a 400
 *  ("Invalid `signature` in `thinking` block. The block is bound to a different conversation"). Blocks from earlier,
 *  finished questions are not needed, so they are taken out. `all` also takes out the ones of the current question
 *  (the tool rounds since the last question), for a retry. */
export function dropThinking(messages: MessageParam[], all = false): MessageParam[] {
  let lastQuestion = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    const c = messages[i].content;
    if (messages[i].role === 'user' && !(Array.isArray(c) && c.some((b) => (b as { type?: string }).type === 'tool_result'))) {
      lastQuestion = i;
      break;
    }
  }
  return messages.map((m, i) => {
    if (m.role !== 'assistant' || !Array.isArray(m.content) || (!all && i > lastQuestion)) return m;
    if (!m.content.some((b) => THINKING.has((b as { type?: string }).type ?? ''))) return m;
    const kept = m.content.filter((b) => !THINKING.has((b as { type?: string }).type ?? ''));
    return { ...m, content: kept.length ? kept : [{ type: 'text' as const, text: '(no text)' }] };
  });
}

/** The API's 400 for a thinking block bound to a different conversation. */
export function isThinkingMismatch(e: unknown) {
  const m = String((e as Error)?.message ?? '');
  return /thinking/i.test(m) && /signature|bound to a different conversation/i.test(m);
}

/** The API refuses because the account's money is used up: the spend limit set in the Anthropic Console (the $25
 *  cap on this agent's workspace) or no credit left. The cap itself lives there, not here: only Anthropic knows the
 *  real bill, and this function runs as many separate copies. */
export function isOverBudget(e: unknown) {
  const m = String((e as Error)?.message ?? '');
  return /spend(ing)? limit|usage limit|credit balance|billing/i.test(m);
}

export const BUDGET_MESSAGE = 'ParcelIQ has used its budget for this month. The rest of the tool still works: search a lot and read its answer.';

// Tools and the main system prompt are cached (they never change). The context block comes after the breakpoint.
const CACHED_TOOLS: Tool[] = TOOLS.map((t, i) => ({ ...(t as unknown as Tool), ...(i === TOOLS.length - 1 ? { cache_control: { type: 'ephemeral' as const } } : {}) }));

export function createHandler(makeClient: (key: string) => Client = (key) => new Anthropic({ apiKey: key })) {
  return async function handler(req: Req, res: Res) {
    const send = (code: number, body: AgentResponse) => {
      res.setHeader('Cache-Control', 'no-store');
      res.status(code).json(body);
    };
    if (req.method !== 'POST') return send(405, { type: 'error', error: 'bad_request', message: 'POST only' });
    const key = process.env.ANTHROPIC_API_KEY;
    if (!key) return send(503, { type: 'error', error: 'not_configured', message: 'Agent not set up yet (needs ANTHROPIC_API_KEY on Vercel)' });
    const ip = String(req.headers['x-forwarded-for'] ?? req.socket?.remoteAddress ?? 'unknown').split(',')[0].trim();
    if (rateLimited(ip)) return send(429, { type: 'error', error: 'rate_limited', message: 'Too many questions. Try again in a few minutes.' });
    if (overDailyCap()) return send(429, { type: 'error', error: 'rate_limited', message: 'The assistant has answered its share of questions for today. Try again tomorrow.' });
    const body = typeof req.body === 'string' ? safeJson(req.body) : req.body;
    if (!valid(body)) return send(400, { type: 'error', error: 'bad_request', message: 'Expected { messages, context }' });

    const rounds = roundsSoFar(body.messages);
    const lastRound = rounds >= MAX_ROUNDS;
    const client = makeClient(key);
    const call = (messages: MessageParam[]) =>
      client.messages.create({
        model: process.env.AGENT_MODEL || DEFAULT_MODEL,
        max_tokens: MAX_OUTPUT_TOKENS,
        system: [
          { type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } },
          { type: 'text', text: `Context (what the user sees now):\n${JSON.stringify(body.context)}${lastRound ? '\n\nTool limit reached. Answer now with the facts you have.' : ''}` },
        ],
        tools: CACHED_TOOLS,
        ...(lastRound ? { tool_choice: { type: 'none' as const } } : {}),
        messages,
      });
    try {
      let msg;
      try {
        msg = await call(dropThinking(body.messages));
      } catch (e) {
        // A thinking block of the current question can still fail (the map moved between tool rounds): ask again without any.
        if (!isThinkingMismatch(e)) throw e;
        msg = await call(dropThinking(body.messages, true));
      }
      const calls = msg.content.filter((b): b is ToolUseBlock => b.type === 'tool_use');
      if (msg.stop_reason === 'tool_use' && calls.length && !lastRound) {
        return send(200, { type: 'tool_use', content: msg.content, calls: calls.map((c) => ({ id: c.id, name: c.name, input: c.input as Record<string, unknown> })) });
      }
      const text = msg.content
        .filter((b): b is TextBlock => b.type === 'text')
        .map((b) => b.text)
        .join('\n')
        .trim();
      return send(200, { type: 'final', content: msg.content, text: text || 'I could not find an answer with the tools I have.' });
    } catch (e) {
      if (isOverBudget(e)) return send(429, { type: 'error', error: 'rate_limited', message: BUDGET_MESSAGE });
      return send(502, { type: 'error', error: 'upstream', message: (e as Error).message.slice(0, 300) });
    }
  };
}

function safeJson(s: string) {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

export default createHandler();
