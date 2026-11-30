// Three real ParcelIQ runs for the slides, recorded from the tool on Nov 30, 2026 (dev server, the live agent):
// the question, each tool call with the time it was asked for (seconds after the question), a one-line summary of
// what the tool returned, and the answer as the agent wrote it (Lower Merion's: the zoning officer's name and phone left out).

/** ParcelIQ's tools, in agent/schema.ts order (a test keeps this the same as TOOLS). */
export const AGENT_TOOL_NAMES = [
  'get_site', 'test_adu', 'compare_sizes', 'get_rules', 'find_lots', 'set_map', 'get_place_answer', 'get_boundary_answer', 'get_rule_text', 'list_rule_places', 'search_zoning_text', 'list_text_places', 'find_lot',
  'get_area_stats', 'get_methods', 'search_tool_docs', 'get_lot_facts', 'get_lot_rules', 'test_unit_on_lot', 'compare_scenarios', 'lot_money', 'explain_limit', 'get_parcel_info', 'get_property_tax', 'get_next_steps',
] as const;

export type ToolName = (typeof AGENT_TOOL_NAMES)[number];

export type AgentStep = {
  tool: ToolName;
  /** The call's input, as the agent wrote it, in short. */
  input: string;
  /** Seconds after the question when the agent asked for the tool, and when the answer or next call came back. */
  at: number;
  done: number;
  result: string;
  /** Checks the tool returned, shown as ticks. */
  checks?: { label: string; text: string }[];
};

export type AgentRun = { id: string; chip: string; question: string; steps: AgentStep[]; answerAt: number; answer: string };

export const AGENT_RUNS: AgentRun[] = [
  {
    id: 'lot',
    chip: 'A lot',
    question: 'Can I build a backyard home at 305 Alice St in Pittsburgh?',
    steps: [
      { tool: 'find_lot', input: 'address: "305 Alice St"', at: 0.9, done: 2.7, result: '1 exact match: 305 ALICE ST, Pittsburgh city. Searched the address index of all 17 lot places.' },
      {
        tool: 'test_unit_on_lot',
        input: '20 × 30 ft cottage, 1 story',
        at: 2.7,
        done: 5.7,
        result: 'Fits. A 20 × 30 ft backyard cottage fits here; the size cap of 1,000 sq ft is the limit.',
        checks: [
          { label: 'Allowed on this lot', text: 'Up to 2 units per lot' },
          { label: 'Room in the yard', text: 'Fits in the open yard' },
          { label: 'Setbacks', text: '8.2 ft from the side line, 5 ft needed' },
          { label: 'From the house', text: '12.4 ft, the rule asks for 10 ft' },
          { label: 'Size cap', text: '600 sq ft of 1,000 sq ft' },
        ],
      },
    ],
    answerAt: 5.7,
    answer:
      "**Yes**, a 20 x 30 ft backyard cottage fits at [305 Alice St](lot). It needs the Zoning Administrator's approval first [912.08].\n\n**What to do:** Ask the city's Zoning Administrator about the approval, and bring a plot plan and photos. The lot may be steep at the build spot, so ask about the city's grading rules.",
  },
  {
    id: 'town',
    chip: 'A town',
    question: 'What does Lower Merion allow for a backyard home today, and what would HB 2186 change?',
    steps: [
      { tool: 'get_place_answer', input: 'Lower Merion Township, Montgomery', at: 2.7, done: 5.8, result: 'Rule file checked Nov 11, 2026: a detached cottage only by variance; a unit inside the house by special exception, family only.' },
      { tool: 'get_rule_text', input: 'HB 2186, approval', at: 2.7, done: 5.8, result: 'By right under the bill. Passed the House 139-62 on June 1, 2026; in a Senate committee since June 5. Not law.' },
    ],
    answerAt: 5.8,
    answer:
      '**Today:** A detached backyard cottage is not allowed except by variance. A unit inside the house or a garage conversion is allowed by special exception, and only for family members (155-10.2C, checked 2026-11-11). A special exception is decided by the Zoning Hearing Board after a public hearing.\n\n**HB 2186** is a bill, not law. It would allow one ADU per lot by right, but it has not passed the Senate and the 2025-26 session ends Nov 30, 2026.\n\n**What to do:** Call the zoning officer before you design anything.',
  },
  {
    id: 'method',
    chip: 'The method',
    question: 'How does the tool decide if a backyard home fits on a lot?',
    steps: [{ tool: 'get_methods', input: 'topic: fit_test', at: 0.9, done: 2.4, result: 'How the lot fit test works: lot lines, building outlines and street lines, with setbacks from the rule files.' }],
    answerAt: 2.4,
    answer:
      'The tool draws the backyard home on the lot map and checks it against the setback lines, which are the required gaps from each property line. It also checks the house, garage and shed outlines and the size caps. The biggest unit that fits sets the size, and the tool names the limit that stopped it from being bigger. Hand checks of a sample of lots agreed with the tool on about 8 in 10 for a 600 sq ft unit.',
  },
];
