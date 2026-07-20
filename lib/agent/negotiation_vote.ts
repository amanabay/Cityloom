// Negotiation Vote Function — LLM-powered conflict resolution
// Resolves conflicts between domain agents by scoring competing proposals
// via Qwen Cloud, with weighted mediation fallback for ties.
//
// Coordinator multi-turn: arbitration calls chain previous_response_id
// (or message history) across rounds so reasoning carries forward. Domain
// agents are not multi-turn — only this Coordinator path is.

import type { Conflict, ProposalAction, Resolution } from "@/lib/all_types";
import { MAX_ROUNDS } from "@/lib/all_types";
import { weightedMediation } from "./negotiation";
import { callLLMJson } from "@/lib/llm/client";
import {
  serverCallLLMJsonDetailed,
  type TokenLedger,
} from "@/lib/llm/serverClient";

// Type for a pluggable LLM JSON function — allows the server-side runner
// to pass serverCallLLMJson (direct OpenAI client) instead of the
// default callLLMJson (HTTP-based).
type LLMJsonFn = <T>(
  systemPrompt: string,
  userMessage: string,
  options?: {
    temperature?: number;
    maxTokens?: number;
    ledger?: TokenLedger;
    modelRole?: "domain" | "coordinator" | "citizen";
  }
) => Promise<T>;

/** Await human council pick for a conflict (optional; set by negotiationRunner). */
export type HumanVoteFn = (args: {
  conflict: Conflict;
  candidates: Array<{ agent: string; action: ProposalAction }>;
  round: number;
}) => Promise<string | null>;

/**
 * Session-scoped Coordinator multi-turn history (chat messages).
 * Carries prior arbitration Q/A across rounds without Responses API.
 */
const coordinatorHistory = new Map<
  string,
  Array<{ role: "user" | "assistant"; content: string }>
>();

export function clearCoordinatorResponseChain(sessionKey = "default"): void {
  coordinatorHistory.delete(sessionKey);
}

/**
 * Pick the single field on which the two proposals actually disagree, so
 * the LLM arbitration prompt names a specific claim rather than dumping
 * both proposals in full. Ordered by planning salience — height/type
 * disagreements matter more than rationale prose.
 */
function buildStructuredDiff(
  candidates: Array<{ agent: string; action: ProposalAction }>
): { field: string; valuesByAgent: Record<string, string> } {
  const readField = (name: string, get: (a: ProposalAction) => unknown): { field: string; valuesByAgent: Record<string, string> } | null => {
    const valuesByAgent: Record<string, string> = {};
    const seen = new Set<string>();
    for (const c of candidates) {
      const v = get(c.action);
      const s = v === undefined || v === null ? "(unspecified)" : String(v);
      valuesByAgent[c.agent] = s;
      seen.add(s);
    }
    if (seen.size <= 1) return null;
    return { field: name, valuesByAgent };
  };

  return (
    readField("proposed_type", (a) => a.proposed_type) ??
    readField("proposed_height", (a) => a.proposed_height) ??
    readField("action", (a) => a.action) ??
    readField("budget_impact", (a) => a.budget_impact) ??
    // Fall back to rationale so we always name a field
    {
      field: "rationale_summary",
      valuesByAgent: Object.fromEntries(
        candidates.map((c) => [c.agent, (c.action.rationale ?? "").slice(0, 120)])
      ),
    }
  );
}

/**
 * Build the vote function for runNegotiation.
 * Uses LLM calls for scoring when conflicts arise, with deterministic fallback.
 *
 * @param parcelSummary - Summary of parcel types for context
 * @param llmFn - Optional custom LLM JSON function (e.g. serverCallLLMJson for server-side use)
 */
export function createVoteFn(
  parcelSummary: string,
  llmFn?: LLMJsonFn,
  /** Optional ledger for cache/parse stats on Coordinator arbitration calls */
  ledger?: TokenLedger,
  /** Session key for multi-turn history chain */
  sessionKey = "default",
  /** Stretch B: pause for human council on final-round multi-candidate fights */
  humanVoteFn?: HumanVoteFn
): (
  conflicts: Conflict[],
  candidates: Array<{ agent: string; action: ProposalAction }>,
  round: number
) => Promise<Array<{ conflict_id: string; winner: string; method: Resolution["method"]; details: string }>> {
  return async function voteFn(
    conflicts: Conflict[],
    candidates: Array<{ agent: string; action: ProposalAction }>,
    round: number
  ): Promise<Array<{ conflict_id: string; winner: string; method: Resolution["method"]; details: string }>> {
    const results: Array<{ conflict_id: string; winner: string; method: Resolution["method"]; details: string }> = [];

    for (const conflict of conflicts) {
      const resolution = await resolveConflict(
        conflict,
        candidates,
        round,
        parcelSummary,
        llmFn,
        ledger,
        sessionKey,
        humanVoteFn
      );
      results.push(resolution);
    }

    return results;
  };
}

/**
 * Resolve a single conflict by scoring competing proposals via LLM.
 * Falls back to weighted mediation if LLM call fails.
 */
async function resolveConflict(
  conflict: Conflict,
  candidates: Array<{ agent: string; action: ProposalAction }>,
  round: number,
  parcelSummary: string,
  llmFn?: LLMJsonFn,
  ledger?: TokenLedger,
  sessionKey = "default",
  humanVoteFn?: HumanVoteFn
): Promise<{ conflict_id: string; winner: string; method: Resolution["method"]; details: string }> {
  const involved = conflict.agents_involved;

  // Get the proposals from the involved agents (one entry per agent — last wins).
  // Duplicate agent rows can appear if an agent emitted multiple proposes on the
  // same parcel; council UI keys and winner selection both use agent name.
  const competingProposals = (() => {
    const byAgent = new Map<string, { agent: string; action: ProposalAction }>();
    for (const c of candidates) {
      if (!involved.includes(c.agent)) continue;
      byAgent.set(c.agent, c);
    }
    return [...byAgent.values()];
  })();

  if (competingProposals.length === 0) {
    const winner = involved[0] || candidates[0]?.agent;
    return {
      conflict_id: conflict.id,
      winner: winner || "coordinator",
      method: "concession",
      details: "No proposals found for this conflict — first involved agent wins by default.",
    };
  }

  if (competingProposals.length === 1) {
    return {
      conflict_id: conflict.id,
      winner: competingProposals[0].agent,
      method: "concession",
      details: `Only ${competingProposals[0].agent} submitted a proposal for this parcel — uncontested win.`,
    };
  }

  // Stretch B: final-round multi-candidate fights pause for human council
  // before auto-mediation. Timeout falls through to LLM / weighted formula.
  if (round >= MAX_ROUNDS && humanVoteFn && competingProposals.length >= 2) {
    try {
      const humanWinner = await humanVoteFn({
        conflict,
        candidates: competingProposals,
        round,
      });
      if (humanWinner && competingProposals.some((c) => c.agent === humanWinner)) {
        const losers = competingProposals
          .filter((c) => c.agent !== humanWinner)
          .map((c) => c.agent)
          .join(", ");
        return {
          conflict_id: conflict.id,
          winner: humanWinner,
          method: "vote",
          details: `Council Vote: human selected ${humanWinner}${losers ? ` — ${losers} stand down` : ""}.`,
        };
      }
    } catch (err) {
      console.warn(
        `[negotiation_vote] Council vote unavailable for ${conflict.id}:`,
        err instanceof Error ? err.message : err
      );
    }
  }

  // Round 1: deterministic rule-based resolution when possible (fast).
  // Rounds 2/3: LLM structured-diff first; on failure or final-round tie path
  // use multi-agent 1–5 scores → weighted formula (never empty votes).
  if (round >= 2) {
    try {
      return await llmScoreConflict(
        conflict,
        competingProposals,
        parcelSummary,
        llmFn,
        ledger,
        sessionKey
      );
    } catch (error) {
      console.warn(
        `Round ${round} LLM arbitration failed, multi-agent vote → weighted formula:`,
        error
      );
      return multiAgentVoteThenWeight(
        conflict,
        competingProposals,
        parcelSummary,
        llmFn,
        ledger
      );
    }
  }

  if (conflict.conflict_type === "height_violation") {
    const sorted = [...competingProposals].sort(
      (a, b) => (a.action.proposed_height ?? 999) - (b.action.proposed_height ?? 999)
    );
    const winner = sorted[0];
    const loser = sorted.slice(1);
    const loserNames = loser.map((l) => `${l.agent} (proposed ${l.action.proposed_height ?? "?"}m)`).join(", ");
    return {
      conflict_id: conflict.id,
      winner: winner.agent,
      method: "concession",
      details: `${loserNames} exceeded the height limit — ${winner.agent}'s lower proposal (${winner.action.proposed_height ?? "?"}m) wins by rule.`,
    };
  }

  if (conflict.conflict_type === "green_space_violation") {
    const preserver = competingProposals.find(
      (p) => p.action.proposed_type === "park" || p.action.action === "reserve"
    );
    const winnerAgent = preserver?.agent || competingProposals[0].agent;
    const losers = competingProposals.filter((p) => p.agent !== winnerAgent);
    const loserStr = losers.map((l) => `${l.agent} (wanted ${l.action.proposed_type ?? l.action.action})`).join(", ");
    return {
      conflict_id: conflict.id,
      winner: winnerAgent,
      method: "concession",
      details: `${loserStr} would convert protected green space — ${winnerAgent}'s green-preserving proposal wins by rule.`,
    };
  }

  if (conflict.conflict_type === "budget_overrun") {
    const sorted = [...competingProposals].sort(
      (a, b) => a.action.budget_impact - b.action.budget_impact
    );
    const winner = sorted[0];
    const losers = sorted.slice(1);
    const loserStr = losers
      .map((l) => `${l.agent} ($${(l.action.budget_impact / 1000).toFixed(0)}K)`)
      .join(", ");
    return {
      conflict_id: conflict.id,
      winner: winner.agent,
      method: "concession",
      details: `${loserStr} pushed cumulative spend over budget cap — ${winner.agent}'s lower-cost proposal ($${(winner.action.budget_impact / 1000).toFixed(0)}K) wins by rule.`,
    };
  }

  if (conflict.conflict_type === "broken_connectivity") {
    const connector = competingProposals.find(
      (p) => p.action.action === "infrastructure" || p.action.proposed_type === "road"
    );
    const winnerAgent = connector?.agent || competingProposals[0].agent;
    const losers = competingProposals.filter((p) => p.agent !== winnerAgent);
    const loserStr = losers.map((l) => l.agent).join(", ");
    return {
      conflict_id: conflict.id,
      winner: winnerAgent,
      method: "concession",
      details: `${loserStr}'s development left this parcel without road access — ${winnerAgent}'s road/infrastructure proposal wins by connectivity rule.`,
    };
  }

  // For same_parcel conflicts, use LLM structured-diff scoring.
  try {
    return await llmScoreConflict(
      conflict,
      competingProposals,
      parcelSummary,
      llmFn,
      ledger,
      sessionKey
    );
  } catch (error) {
    console.warn(
      `LLM conflict resolution failed, multi-agent vote → weighted formula:`,
      error
    );
    return multiAgentVoteThenWeight(
      conflict,
      competingProposals,
      parcelSummary,
      llmFn,
      ledger
    );
  }
}

const PANEL_VOTERS = [
  "zoning",
  "transportation",
  "sustainability",
  "economic",
  "coordinator",
] as const;

/**
 * Domain-affinity heuristic scores when an LLM ballot fails — ensures
 * weightedMediation never receives empty votes.
 */
export function heuristicBallot(
  voter: string,
  candidates: Array<{ agent: string; action: ProposalAction }>
): Record<string, number> {
  const scores: Record<string, number> = {};
  for (const c of candidates) {
    let s = 3;
    // Prefer own domain's proposal
    if (c.agent === voter) s = 5;
    else if (voter === "coordinator") s = 3;
    // Soft domain preferences
    if (voter === "sustainability") {
      if (c.action.proposed_type === "park" || c.action.action === "reserve") s = Math.max(s, 5);
      if (c.action.proposed_type === "commercial") s = Math.min(s, 2);
    }
    if (voter === "economic") {
      if (c.action.proposed_type === "commercial") s = Math.max(s, 5);
      if (c.action.proposed_type === "park") s = Math.min(s, 2);
    }
    if (voter === "transportation") {
      if (
        c.action.proposed_type === "road" ||
        c.action.action === "infrastructure"
      )
        s = Math.max(s, 5);
    }
    if (voter === "zoning") {
      if ((c.action.proposed_height ?? 0) > 40) s = Math.min(s, 2);
    }
    // Grounding warning soft-penalizes
    if (c.action.grounding_warning) s = Math.max(1, s - 1);
    scores[c.agent] = Math.min(5, Math.max(1, s));
  }
  return scores;
}

/**
 * Stage 1: multi-agent 1–5 scores (parallel LLM ballots with heuristic fallback).
 * Stage 2: if top scores tie, weightedMediation with those votes.
 */
async function multiAgentVoteThenWeight(
  conflict: Conflict,
  competingProposals: Array<{ agent: string; action: ProposalAction }>,
  parcelSummary: string,
  llmFn?: LLMJsonFn,
  ledger?: TokenLedger
): Promise<{
  conflict_id: string;
  winner: string;
  method: Resolution["method"];
  details: string;
}> {
  const candidateNames = competingProposals.map((c) => c.agent);
  const candidateBlurb = competingProposals
    .map(
      (c) =>
        `- ${c.agent}: ${c.action.action}/${c.action.proposed_type ?? "?"} h=${c.action.proposed_height ?? "?"} $${c.action.budget_impact} ${c.action.grounding_warning ? "⚠" : ""}`
    )
    .join("\n");

  const ballots = await Promise.all(
    PANEL_VOTERS.map(async (voter) => {
      if (!llmFn) {
        return { voter, scores: heuristicBallot(voter, competingProposals) };
      }
      try {
        const systemPrompt = `You are the ${voter} agent casting a conflict ballot.
Score each candidate agent 1-5 (5=best for your domain). JSON only:
{ "scores": { "<agent_name>": number } }
Score every candidate: ${candidateNames.join(", ")}.`;
        const userMessage = [
          `Conflict: ${conflict.conflict_type} on ${conflict.parcel_id}`,
          parcelSummary ? `Area: ${parcelSummary}` : "",
          `Candidates:\n${candidateBlurb}`,
        ]
          .filter(Boolean)
          .join("\n");

        const result = await llmFn<{ scores: Record<string, number> }>(
          systemPrompt,
          userMessage,
          {
            temperature: 0.2,
            maxTokens: 256,
            ledger,
            modelRole: voter === "coordinator" ? "coordinator" : "domain",
          }
        );
        const scores: Record<string, number> = {};
        for (const name of candidateNames) {
          const raw = result.scores?.[name];
          const n = typeof raw === "number" ? raw : Number(raw);
          scores[name] = Number.isFinite(n)
            ? Math.min(5, Math.max(1, Math.round(n)))
            : 3;
        }
        return { voter, scores };
      } catch {
        return { voter, scores: heuristicBallot(voter, competingProposals) };
      }
    })
  );

  // Sum unweighted first for majority read
  const totals = new Map<string, number>();
  for (const name of candidateNames) totals.set(name, 0);
  for (const b of ballots) {
    for (const name of candidateNames) {
      totals.set(name, (totals.get(name) ?? 0) + (b.scores[name] ?? 1));
    }
  }

  const ranked = [...totals.entries()].sort((a, b) => b[1] - a[1]);
  const topScore = ranked[0]?.[1] ?? 0;
  const tied = ranked.filter(([, s]) => s === topScore).map(([a]) => a);

  if (tied.length === 1) {
    const winner = tied[0];
    const tally = ranked.map(([a, s]) => `${a}:${s}`).join(", ");
    return {
      conflict_id: conflict.id,
      winner,
      method: "vote",
      details: `Multi-agent vote (1–5 panel): ${winner} wins — tally [${tally}].`,
    };
  }

  // Tie → weighted formula using the same ballots
  const winner =
    weightedMediation(competingProposals, ballots) || competingProposals[0].agent;
  const tally = ranked.map(([a, s]) => `${a}:${s}`).join(", ");
  return {
    conflict_id: conflict.id,
    winner,
    method: "weighted_formula",
    details: `Multi-agent vote tied (${tied.join(" vs ")}) — weighted mediation selected ${winner}. Tally [${tally}].`,
  };
}

/**
 * Use LLM to score competing proposals for a same-parcel conflict.
 * Asks Qwen Cloud to evaluate each proposal against urban planning best practices.
 */
async function llmScoreConflict(
  conflict: Conflict,
  candidates: Array<{ agent: string; action: ProposalAction }>,
  parcelSummary: string,
  llmFn?: LLMJsonFn,
  ledger?: TokenLedger,
  sessionKey = "default"
): Promise<{ conflict_id: string; winner: string; method: Resolution["method"]; details: string }> {
  // Structured diff framing: instead of showing full rebuttal-style
  // proposals, extract the single field the two agents actually disagree
  // on and present it side-by-side with the MCP citation each side relied
  // on. Forces the arbitration to be about a named field + cited value
  // rather than open-ended prose — mitigates the multi-agent-debate
  // failure mode where agents argue past each other over complete final
  // answers.
  const diff = buildStructuredDiff(candidates);

  const structuredClaims = candidates
    .map((c) => {
      const cites = (c.action.cited_mcp_calls ?? [])
        .slice(0, 3)
        .map((mc) => `    - ${mc.tool}(${JSON.stringify(mc.parameters)}) → ${mc.returned_value}`)
        .join("\n");
      const flag = c.action.grounding_warning ? " ⚠ grounding_warning" : "";
      return `- ${c.agent}${flag} claims ${diff.field}: ${diff.valuesByAgent[c.agent] ?? "(unspecified)"}\n  Cited MCP calls:\n${cites || "    (none — treat this claim as ungrounded)"}`;
    })
    .join("\n");

  const systemPrompt = `You are an urban planning arbitrator resolving a targeted field-level conflict.

Do NOT re-evaluate the full proposals. Only decide which agent's specific claim on the disputed field is best supported by their cited MCP call(s). If one agent's citation is missing or was flagged with a grounding warning, the other agent's grounded claim wins by default.

Respond with JSON:
{
  "winner": string (the winning agent's name),
  "rationale": string (one sentence naming the field and the citation that decided it),
  "method": "vote"
}

Do not split — choose one winner. Your prior arbitration decisions in this session (if any) should remain consistent unless new citations clearly overturn them.`;

  const userMessage = [
    `## Conflict on Parcel ${conflict.parcel_id}`,
    `Conflict type: ${conflict.conflict_type}`,
    `Round: ${conflict.round}`,
    "",
    `## Field in dispute: ${diff.field}`,
    structuredClaims,
    "",
    parcelSummary ? `## Area Context\n${parcelSummary}\n` : "",
    `Decide the specific field-level conflict on ${diff.field}. Ignore the rest of each proposal. Output JSON only.`,
  ]
    .filter(Boolean)
    .join("\n");

  // Coordinator multi-turn: chat history (not Responses API — that 400s on
  // dashscope-intl for our payload shape). Prior turns keep field-level
  // decisions consistent across rounds without cold-starting each vote.
  let result: { winner: string; rationale: string; method: "vote" };

  if (!llmFn) {
    result = await callLLMJson(systemPrompt, userMessage, { temperature: 0.3 });
  } else {
    const history = coordinatorHistory.get(sessionKey) ?? [];
    try {
      const detailed = await serverCallLLMJsonDetailed<{
        winner: string;
        rationale: string;
        method: "vote";
      }>(systemPrompt, userMessage, {
        temperature: 0.3,
        maxTokens: 512,
        timeout: 45_000,
        ledger,
        modelRole: "coordinator",
        // Short arbitration prompts — skip explicit cache (min 1024 tokens)
        enableExplicitCache: false,
        history,
      });
      result = detailed.data;
      // Append this turn so the next round sees prior mediation context
      const nextHistory = [
        ...history,
        { role: "user" as const, content: userMessage },
        {
          role: "assistant" as const,
          content: JSON.stringify(detailed.data),
        },
      ];
      // Cap history length to avoid context bloat (keep last 6 turns = 12 msgs)
      coordinatorHistory.set(sessionKey, nextHistory.slice(-12));
    } catch (err) {
      console.warn(
        "[negotiation_vote] Coordinator arbitration failed, trying plain llmFn:",
        err instanceof Error ? err.message : err
      );
      result = await llmFn(systemPrompt, userMessage, {
        temperature: 0.3,
        maxTokens: 512,
        ledger,
      });
    }
  }

  const validWinner = candidates.find((c) => c.agent === result.winner);
  if (!validWinner) {
    return {
      conflict_id: conflict.id,
      winner: candidates[0].agent,
      method: "concession",
      details: "LLM returned an unrecognised agent name — first candidate wins by fallback.",
    };
  }

  const losers = candidates.filter((c) => c.agent !== result.winner);
  const loserStr = losers.map((l) => l.agent).join(", ");
  return {
    conflict_id: conflict.id,
    winner: result.winner,
    method: result.method ?? "vote",
    details: `${result.rationale ?? "LLM arbitration"}${loserStr ? ` — ${loserStr} concede${losers.length === 1 ? "s" : ""}` : ""}.`,
  };
}
