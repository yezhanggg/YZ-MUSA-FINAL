import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FACTS, HOME_FACTS, PLACE_BARS } from './slideFacts';

const limits = readFileSync('docs/LIMITS.md', 'utf8');
const rules = readFileSync('docs/RULES.md', 'utf8');

describe('slide numbers match the docs', () => {
  it('the all-places row', () => {
    expect(limits).toContain(`| All ${FACTS.places} | ${FACTS.towns} towns | ${FACTS.lots} | ${FACTS.legalToday} | ${FACTS.detachedToday} | ${FACTS.detachedBill} |`);
    expect(HOME_FACTS.lots).toBe(FACTS.lots);
  });
  it('each place bar', () => {
    for (const p of PLACE_BARS) {
      const row = limits.split('\n').find((l) => l.startsWith(`| ${p.name} |`));
      expect(row, p.name).toBeTruthy();
      const cells = row!.split('|').map((c) => c.trim());
      expect(parseFloat(cells[5]), `${p.name} today`).toBe(p.today);
      expect(parseFloat(cells[6]), `${p.name} bill`).toBe(p.bill);
    }
  });
  it('the hand-label agreement', () => {
    expect(limits).toContain(`${FACTS.handPhilly} of Philadelphia lots`);
    expect(limits).toContain(`${FACTS.handPitt} of Pittsburgh lots`);
    expect(limits).toContain(`and ${FACTS.handDataErrors} are product data errors`);
  });
  it('the zoning rule files', () => {
    expect(limits).toContain(`${FACTS.ruleFiles} places have a rule file: Philadelphia, Pittsburgh and ${FACTS.ruleTowns} towns`);
  });
  it('the bill facts', () => {
    expect(rules).toContain(`Passed House ${FACTS.billVote}`);
    expect(rules).toMatch(/Maximum size \(sq ft\) \| 850 \| town may not go under/);
    expect(rules).toMatch(/Side setback \(ft\) \| 4 \| town may not go over/);
    expect(rules).toMatch(/Parking spaces required \| 0/);
  });
});

describe('the ParcelIQ slide', () => {
  it("names the agent's real tool count", async () => {
    const { AGENT_TOOLS } = await import('./Slides');
    const { TOOLS } = await import('../../../agent/schema');
    expect(AGENT_TOOLS).toBe(TOOLS.length);
  });

  it('lists the same tools the agent has, and replays only calls to them', async () => {
    const { AGENT_RUNS, AGENT_TOOL_NAMES } = await import('./agentRuns');
    const { TOOLS } = await import('../../../agent/schema');
    expect([...AGENT_TOOL_NAMES]).toEqual(TOOLS.map((t) => t.name));
    for (const r of AGENT_RUNS) {
      for (const s of r.steps) {
        expect(AGENT_TOOL_NAMES, r.id).toContain(s.tool);
        expect(s.done, r.id).toBeGreaterThanOrEqual(s.at);
        expect(s.done, r.id).toBeLessThanOrEqual(r.answerAt);
      }
    }
  });
});
