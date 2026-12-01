// One full agent round with the Anthropic client mocked: question -> tool_use -> tool_result (run in "the browser")
// -> final answer.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BUDGET_MESSAGE, DEFAULT_DAILY_CAP, MAX_OUTPUT_TOKENS, createHandler, dropThinking, isOverBudget, isThinkingMismatch, overDailyCap, roundsSoFar } from './agent';
import { ask } from '../app/src/agent/client';
import { nodeProvider } from '../agent/nodeProvider';
import { MAX_ROUNDS } from '../agent/schema';

const LOT = '42041-09-12-2995-100';
const context = { selected: { lot_id: LOT }, adu: { bedrooms: 1, size_sqft: 600, stories: 1 }, rule: 'current' as const };

function fakeRes() {
  const r = { code: 0, body: undefined as unknown, headers: {} as Record<string, string> };
  return Object.assign(r, {
    status(c: number) {
      r.code = c;
      return this;
    },
    json(b: unknown) {
      r.body = b;
    },
    setHeader(k: string, v: string) {
      r.headers[k] = v;
    },
  });
}

describe('api/agent', () => {
  const create = vi.fn();
  const handler = createHandler(() => ({ messages: { create } }) as never);
  beforeEach(() => {
    process.env.ANTHROPIC_API_KEY = 'test-key';
    create.mockReset();
  });
  afterEach(() => {
    delete process.env.ANTHROPIC_API_KEY;
  });

  it('says not_configured without a key', async () => {
    delete process.env.ANTHROPIC_API_KEY;
    const res = fakeRes();
    await handler({ method: 'POST', body: { messages: [{ role: 'user', content: 'hi' }], context }, headers: {} }, res);
    expect(res.code).toBe(503);
    expect(res.body).toMatchObject({ type: 'error', error: 'not_configured' });
  });

  it('runs one full tool round: tool_use -> tool_result -> answer', async () => {
    create
      .mockResolvedValueOnce({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'tu_1', name: 'test_adu', input: { lot_id: LOT, size_sqft: 600, stories: 1, bedrooms: 1 } }] })
      .mockImplementationOnce(async (req: { messages: { role: string; content: unknown }[] }) => {
        // the browser ran the tool with the report logic and sent the result back
        const last = req.messages[req.messages.length - 1];
        const result = JSON.parse((last.content as { content: string }[])[0].content);
        expect(result.room_on_lot).toBe('fits');
        expect(result.payoff.monthly_cost_mid).toBe(1094);
        return { stop_reason: 'end_turn', content: [{ type: 'text', text: `Yes. A 600 sq ft ADU fits on [lot ${LOT}](lot:${LOT}). Monthly cost is $${result.payoff.monthly_cost_mid}.` }] };
      });
    // the browser side (client.ts) talks to the handler through a fake fetch
    const fetcher = (async (_url: string, init: { body: string }) => {
      const res = fakeRes();
      await handler({ method: 'POST', body: JSON.parse(init.body), headers: { 'x-forwarded-for': '1.2.3.4' } }, res);
      return { json: async () => res.body } as Response;
    }) as unknown as typeof fetch;
    const out = await ask('Can I build a 1 BR here?', [], context, nodeProvider({ selectedLotId: LOT }), { fetcher });
    expect(out.ok).toBe(true);
    expect(out.tools).toEqual(['test_adu']);
    expect(out.text).toContain('$1094');
    expect(create).toHaveBeenCalledTimes(2);
    // cached system prompt and tools
    const first = create.mock.calls[0][0];
    expect(first.system[0].cache_control).toEqual({ type: 'ephemeral' });
    expect(first.tools[first.tools.length - 1].cache_control).toEqual({ type: 'ephemeral' });
    expect(first.model).toBe('claude-haiku-5-5');
  });

  it('stops tools after MAX_ROUNDS', () => {
    const toolTurn = { role: 'user' as const, content: [{ type: 'tool_result' as const, tool_use_id: 'x', content: '{}' }] };
    const msgs = [{ role: 'user' as const, content: 'q' }, ...Array.from({ length: MAX_ROUNDS }, () => [{ role: 'assistant' as const, content: 'a' }, toolTurn]).flat()];
    expect(roundsSoFar(msgs)).toBe(MAX_ROUNDS);
  });

  it('rejects bad requests', async () => {
    const res = fakeRes();
    await handler({ method: 'POST', body: { nope: 1 }, headers: {} }, res);
    expect(res.code).toBe(400);
  });

  it('uses AGENT_MODEL when set, caps output and keeps the prompt cached', async () => {
    process.env.AGENT_MODEL = 'claude-test-model';
    create.mockResolvedValueOnce({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'ok' }] });
    await handler({ method: 'POST', body: { messages: [{ role: 'user', content: 'q' }], context }, headers: { 'x-forwarded-for': '10.0.0.9' } }, fakeRes());
    delete process.env.AGENT_MODEL;
    const req = create.mock.calls[0][0];
    expect(req.model).toBe('claude-test-model');
    expect(req.max_tokens).toBe(MAX_OUTPUT_TOKENS);
    // Thinking counts toward the limit: 2048 cut a text-search answer before its next step (eval ladder-14).
    expect(MAX_OUTPUT_TOKENS).toBeGreaterThanOrEqual(4096);
    expect(req.system[0].cache_control).toEqual({ type: 'ephemeral' });
  });

  it('takes thinking blocks of earlier questions out, keeps the ones of the current question', () => {
    const think = { type: 'thinking' as const, thinking: 't', signature: 's' };
    const msgs = [
      { role: 'user' as const, content: 'first question' },
      { role: 'assistant' as const, content: [think, { type: 'text' as const, text: 'first answer' }] },
      { role: 'user' as const, content: 'Explain more' },
      { role: 'assistant' as const, content: [think, { type: 'tool_use' as const, id: 'tu', name: 'get_rules', input: {} }] },
      { role: 'user' as const, content: [{ type: 'tool_result' as const, tool_use_id: 'tu', content: '{}' }] },
    ];
    const out = dropThinking(msgs as never);
    expect(out[1].content).toEqual([{ type: 'text', text: 'first answer' }]);
    expect(out[3].content).toEqual(msgs[3].content);
    expect(dropThinking(msgs as never, true)[3].content).toEqual([{ type: 'tool_use', id: 'tu', name: 'get_rules', input: {} }]);
  });

  it('asks again without thinking blocks when one is bound to a different conversation', async () => {
    const think = { type: 'thinking', thinking: 't', signature: 's' };
    create
      .mockRejectedValueOnce(new Error('400 {"type":"error","error":{"type":"invalid_request_error","message":"messages.1.content.0: Invalid `signature` in `thinking` block. The block is bound to a different conversation."}}'))
      .mockResolvedValueOnce({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'More detail.' }] });
    const res = fakeRes();
    const messages = [
      { role: 'user', content: 'q' },
      { role: 'assistant', content: [think, { type: 'tool_use', id: 'tu', name: 'get_rules', input: {} }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu', content: '{}' }] },
    ];
    await handler({ method: 'POST', body: { messages, context }, headers: { 'x-forwarded-for': '10.0.0.7' } }, res);
    expect(res.code).toBe(200);
    expect(res.body).toMatchObject({ type: 'final', text: 'More detail.' });
    expect(create).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(create.mock.calls[1][0].messages)).not.toContain('"thinking"');
    expect(isThinkingMismatch(new Error('500 overloaded'))).toBe(false);
  });

  it('says the budget is used up when the spend limit is reached, without the raw error', async () => {
    process.env.ANTHROPIC_API_KEY = 'test-key';
    const create = vi.fn().mockRejectedValue(new Error('400 {"type":"error","error":{"type":"invalid_request_error","message":"You have reached your specified workspace API usage limits."}}'));
    const handler = createHandler(() => ({ messages: { create } }) as never);
    const res = fakeRes();
    await handler({ method: 'POST', headers: {}, body: { messages: [{ role: 'user', content: 'hi' }], context: {} } } as never, res as never);
    expect(res.code).toBe(429);
    expect(res.body).toEqual({ type: 'error', error: 'rate_limited', message: BUDGET_MESSAGE });
    expect(isOverBudget(new Error('Your credit balance is too low to access the Anthropic API.'))).toBe(true);
    expect(isOverBudget(new Error('529 overloaded'))).toBe(false);
  });

    it('stops for the day after the daily cap', () => {
    const t = Date.UTC(2030, 0, 1, 12);
    expect(overDailyCap(t, 2)).toBe(false);
    expect(overDailyCap(t, 2)).toBe(false);
    expect(overDailyCap(t, 2)).toBe(true);
    expect(overDailyCap(t + 86_400_000, 2)).toBe(false);
    expect(DEFAULT_DAILY_CAP).toBeGreaterThan(0);
  });
});
