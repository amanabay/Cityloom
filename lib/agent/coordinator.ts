// Coordinator — brief decomposition + commit report.
// Uses the stronger coordinator model when available; falls back to templates.

import {
  cloneParcels,
  type CityState,
  type ProposalAction,
} from "@/lib/all_types";
import {
  serverCallLLMJson,
  type TokenLedger,
} from "@/lib/llm/serverClient";

export interface FramingInstruction {
  agent: string;
  goal: string;
  constraints: string[];
  parcelIds: string[];
  /** Parcel IDs all agents MUST submit a proposal for. */
  priorityParcelIds: string[];
}

const DOMAIN_AGENTS = [
  "zoning",
  "transportation",
  "sustainability",
  "economic",
] as const;

/**
 * Deterministic framing — always available, used as fallback or when
 * useLlm=false for speed.
 */
export function decomposeBriefBasic(
  brief: string,
  state: CityState,
  priorityParcelIds: string[]
): FramingInstruction[] {
  const allParcelIds = state.parcels.map((p) => p.id);
  const priorityNote =
    priorityParcelIds.length > 0
      ? `You MUST submit a proposal for EACH of the following high-priority contested parcels (in addition to any others you choose): ${priorityParcelIds.slice(0, 10).join(", ")}.`
      : "";

  return [
    {
      agent: "zoning",
      goal: `Evaluate land use and density for: "${brief}". Propose rezoning or development to match the brief's vision. ${priorityNote}`,
      constraints: [
        `Max height: ${state.constraints.max_height}m`,
        `Target density: ${state.constraints.target_density}`,
      ],
      parcelIds: allParcelIds,
      priorityParcelIds,
    },
    {
      agent: "transportation",
      goal: `Ensure road connectivity and transit access for: "${brief}". Propose infrastructure improvements. ${priorityNote}`,
      constraints: [
        "Every developed parcel must have road access",
        "Maximize intersection density",
      ],
      parcelIds: allParcelIds,
      priorityParcelIds,
    },
    {
      agent: "sustainability",
      goal: `Protect and enhance green space for: "${brief}". Ensure ${state.constraints.green_space_min_pct}% minimum green coverage. ${priorityNote}`,
      constraints: [
        `Minimum green space: ${state.constraints.green_space_min_pct}%`,
      ],
      parcelIds: allParcelIds,
      priorityParcelIds,
    },
    {
      agent: "economic",
      goal: `Optimize budget and commercial value for: "${brief}". Budget cap: $${state.constraints.budget_cap.toLocaleString()}. ${priorityNote}`,
      constraints: [
        `Budget cap: $${state.constraints.budget_cap.toLocaleString()}`,
        "Maximize commercial/residential mix for tax base",
      ],
      parcelIds: allParcelIds,
      priorityParcelIds,
    },
  ];
}

/**
 * LLM-backed decomposition with template fallback.
 * Surfaces as Coordinator work in the event feed when goals differ from defaults.
 */
export async function decomposeBrief(
  brief: string,
  state: CityState,
  priorityParcelIds: string[],
  options?: { tokenLedger?: TokenLedger; useLlm?: boolean }
): Promise<{ instructions: FramingInstruction[]; method: "llm" | "template" }> {
  const basic = decomposeBriefBasic(brief, state, priorityParcelIds);
  if (options?.useLlm === false) {
    return { instructions: basic, method: "template" };
  }

  const systemPrompt = `You are the Cityloom Coordinator. Decompose an urban planning brief into four domain framing goals.

Respond with JSON only:
{
  "framings": [
    { "agent": "zoning"|"transportation"|"sustainability"|"economic", "goal": string, "constraints": string[] }
  ]
}

Rules:
- Exactly one framing per agent (all four required).
- Goals must be specific to the brief (not generic).
- Constraints are short bullet strings (2-4 each).
- Do not invent parcel IDs.`;

  const userMessage = [
    `Brief: "${brief}"`,
    `Parcels: ${state.parcels.length}`,
    `Budget cap: $${state.constraints.budget_cap}`,
    `Max height: ${state.constraints.max_height}m`,
    `Green min: ${state.constraints.green_space_min_pct}%`,
    `Target density: ${state.constraints.target_density}`,
    priorityParcelIds.length > 0
      ? `Priority contested parcels (all agents must address): ${priorityParcelIds.slice(0, 12).join(", ")}`
      : "",
  ]
    .filter(Boolean)
    .join("\n");

  try {
    const result = await serverCallLLMJson<{
      framings: Array<{
        agent: string;
        goal: string;
        constraints: string[];
      }>;
    }>(systemPrompt, userMessage, {
      temperature: 0.4,
      maxTokens: 2048,
      timeout: 45_000,
      ledger: options?.tokenLedger,
      modelRole: "coordinator",
      enableExplicitCache: false,
    });

    const byAgent = new Map(
      (result.framings ?? []).map((f) => [f.agent.toLowerCase(), f])
    );
    const allParcelIds = state.parcels.map((p) => p.id);
    const priorityNote =
      priorityParcelIds.length > 0
        ? ` You MUST propose on priority parcels: ${priorityParcelIds.slice(0, 10).join(", ")}.`
        : "";

    const instructions: FramingInstruction[] = DOMAIN_AGENTS.map((agent) => {
      const llm = byAgent.get(agent);
      const fallback = basic.find((b) => b.agent === agent)!;
      return {
        agent,
        goal: (llm?.goal?.trim() || fallback.goal) + priorityNote,
        constraints:
          llm?.constraints?.length && llm.constraints.length > 0
            ? llm.constraints
            : fallback.constraints,
        parcelIds: allParcelIds,
        priorityParcelIds,
      };
    });

    return { instructions, method: "llm" };
  } catch (err) {
    console.warn(
      "[coordinator] LLM decompose failed, using template:",
      err instanceof Error ? err.message : err
    );
    return { instructions: basic, method: "template" };
  }
}

/**
 * Apply final proposals and generate a decision rationale report.
 */
export async function commitPlan(
  brief: string,
  state: CityState,
  finalProposals: Array<{ agent: string; action: ProposalAction }>,
  tokenLedger?: TokenLedger
): Promise<{ report: string; updatedState: CityState }> {
  const updatedState: CityState = JSON.parse(JSON.stringify(state));
  updatedState.original_parcels =
    state.original_parcels.length > 0
      ? cloneParcels(state.original_parcels)
      : cloneParcels(state.parcels);

  for (const { agent, action } of finalProposals) {
    const parcel = updatedState.parcels.find((p) => p.id === action.parcel_id);
    if (!parcel) continue;

    // no_change: leave parcel at original ingested state (do not lock/mutate)
    if (action.action === "no_change") {
      updatedState.event_log.push({
        type: "commit",
        agent: "coordinator",
        payload: {
          parcel_id: action.parcel_id,
          action: "no_change",
          assigned_to: agent,
          rationale: action.rationale,
        },
        round: state.round,
        timestamp: new Date().toISOString(),
      });
      continue;
    }

    parcel.owner = agent;
    parcel.locked = true;
    if (action.proposed_type) parcel.type = action.proposed_type;
    // Height 0 is valid (parks/roads) — do not treat falsy as "unset"
    if (action.proposed_height != null) parcel.height = action.proposed_height;
    updatedState.constraints.budget_spent += action.budget_impact;

    updatedState.event_log.push({
      type: "commit",
      agent: "coordinator",
      payload: {
        parcel_id: action.parcel_id,
        action: action.action,
        assigned_to: agent,
        rationale: action.rationale,
      },
      round: state.round,
      timestamp: new Date().toISOString(),
    });
  }

  const proposalSummary = finalProposals
    .map(
      (p) =>
        `- ${p.agent}: ${p.action.action} on parcel ${p.action.parcel_id} ($${p.action.budget_impact}) - ${p.action.rationale}`
    )
    .join("\n");

  const systemPrompt = `You are an urban planning report writer. Generate a decision rationale report.

Respond with JSON:
{
  "report_title": string,
  "executive_summary": string,
  "key_proposals": [{ "parcel_id": string, "agent": string, "action": string, "impact": string }],
  "metrics": { "total_budget_used": number, "green_space_pct": number, "commercial_ratio": number },
  "conclusion": string
}`;

  const userMessage = [
    `Original brief: "${brief}"`,
    `\nFinal proposals:\n${proposalSummary}`,
    `\nTotal parcels: ${updatedState.parcels.length}`,
    `Budget used: $${updatedState.constraints.budget_spent}`,
    `Write the decision rationale report.`,
  ].join("\n");

  try {
    const result = await serverCallLLMJson<{
      report_title: string;
      executive_summary: string;
      key_proposals: Array<{
        parcel_id: string;
        agent: string;
        action: string;
        impact: string;
      }>;
      metrics: {
        total_budget_used: number;
        green_space_pct: number;
        commercial_ratio: number;
      };
      conclusion: string;
    }>(systemPrompt, userMessage, {
      temperature: 0.5,
      maxTokens: 2048,
      timeout: 90_000,
      ledger: tokenLedger,
      modelRole: "coordinator",
      enableExplicitCache: false,
    });

    const report = [
      `# ${result.report_title}`,
      "",
      `## Executive Summary`,
      result.executive_summary,
      "",
      `## Key Proposals`,
      ...result.key_proposals.map(
        (p) =>
          `- **${p.agent}**: ${p.action} on ${p.parcel_id} - ${p.impact}`
      ),
      "",
      `## Metrics`,
      `- Budget used: $${result.metrics.total_budget_used.toLocaleString()}`,
      `- Green space: ${result.metrics.green_space_pct.toFixed(1)}%`,
      `- Commercial ratio: ${result.metrics.commercial_ratio.toFixed(1)}%`,
      "",
      `## Conclusion`,
      result.conclusion,
    ].join("\n");

    return { report, updatedState };
  } catch {
    const report = [
      `# Decision Rationale Report`,
      "",
      `## Session Summary`,
      `Brief: "${brief}"`,
      `Total parcels committed: ${finalProposals.length}`,
      `Budget used: $${updatedState.constraints.budget_spent.toLocaleString()} / $${updatedState.constraints.budget_cap.toLocaleString()}`,
      "",
      `## Proposals`,
      proposalSummary,
    ].join("\n");
    return { report, updatedState };
  }
}
