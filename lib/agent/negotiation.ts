// Bounded negotiation runner.
// Orchestrates up to MAX_ROUNDS of proposal → conflict → re-propose cycles,
// then falls back to vote → weighted formula.

import type {
  CityState,
  Conflict,
  ProposalAction,
  Resolution,
} from "@/lib/all_types";
import { MAX_ROUNDS, DEFAULT_WEIGHTS } from "@/lib/all_types";
import { detectConflicts } from "./rules_engine";

export interface NegotiationRound {
  round: number;
  proposals: Array<{ agent: string; action: ProposalAction }>;
  conflicts: Conflict[];
  resolutions: Resolution[];
}

export interface NegotiationResult {
  finalProposals: Array<{ agent: string; action: ProposalAction }>;
  rounds: NegotiationRound[];
  resolutions: Resolution[];
  endedEarly: boolean;
}

/**
 * Run the full negotiation loop over a set of proposals.
 *
 * @param proposals - Initial proposals from all domain agents
 * @param state - Current city state
 * @param voteFn - Function that collects votes from all agents
 * @returns The negotiation result
 */
export interface RoundEvent {
  round: number;
  proposals: Array<{ agent: string; action: ProposalAction }>;
  conflicts: Conflict[];
  resolutions: Resolution[];
}

/**
 * Re-proposal callback — called after each round's conflicts are resolved
 * so agents can generate new proposals for the next round, given the set
 * of proposals that survived this round (winners on contested parcels +
 * all proposals from uncontested parcels).
 */
export type ReproposalFn = (
  keptProposals: Array<{ agent: string; action: ProposalAction }>,
  resolvedConflicts: Array<{ conflict_id: string; winner: string; method: Resolution["method"] }>,
  roundConflicts: Conflict[],
  round: number
) => Promise<Array<{ agent: string; action: ProposalAction }>>;

export interface NegotiationOptions {
  /** Per-parcel MCP height limits for geometry-aware height checks. */
  heightLimitsByParcel?: Record<string, number>;
}

export async function runNegotiation(
  proposals: Array<{ agent: string; action: ProposalAction }>,
  state: CityState,
  voteFn: (
    conflicts: Conflict[],
    candidates: Array<{ agent: string; action: ProposalAction }>,
    round: number
  ) => Promise<Array<{ conflict_id: string; winner: string; method: Resolution["method"]; details?: string }>>,
  onRound?: (event: RoundEvent) => void | Promise<void>,
  reproposeFn?: ReproposalFn,
  options?: NegotiationOptions
): Promise<NegotiationResult> {
  const rounds: NegotiationRound[] = [];
  const resolutions: Resolution[] = [];

  let currentProposals = [...proposals];
  let round = 0;

  while (round < MAX_ROUNDS) {
    round++;

    // Detect conflicts
    const conflicts = detectConflicts({
      proposals: currentProposals.map((p) => ({
        agent: p.agent,
        action: p.action,
      })),
      parcels: state.parcels,
      adjacency: state.adjacency,
      constraints: state.constraints,
      currentRound: round,
      heightLimitsByParcel: options?.heightLimitsByParcel,
    });

    // Append-only log so scorePlan violation axis and replays see real fights
    for (const c of conflicts) {
      state.event_log.push({
        type: "conflict_raised",
        agent: "rules_engine",
        payload: {
          conflict_id: c.id,
          parcel_id: c.parcel_id,
          conflict_type: c.conflict_type,
          agents_involved: c.agents_involved,
        },
        round,
        timestamp: new Date().toISOString(),
      });
    }

    if (conflicts.length === 0) {
      // No conflicts — early exit
      rounds.push({
        round,
        proposals: currentProposals,
        conflicts: [],
        resolutions: [],
      });
      if (onRound) {
        await onRound({ round, proposals: currentProposals, conflicts: [], resolutions: [] });
      }
      return {
        finalProposals: currentProposals,
        rounds,
        resolutions,
        endedEarly: true,
      };
    }

    // Resolve via vote (two-stage: agent vote → weighted formula if tied)
    const resolved = await voteFn(conflicts, currentProposals, round);

    // ── Fix #7: Filter by (conflict, parcel) pairs, not by agent ──
    // Build a map: parcel_id → winning agent from the resolution
    const winnersByParcel = new Map<string, string>();
    for (const r of resolved) {
      const conflict = conflicts.find((c) => c.id === r.conflict_id);
      if (conflict) {
        winnersByParcel.set(conflict.parcel_id, r.winner);
      }
    }

    // Keep proposals that are either on uncontested parcels, or are the
    // winning proposal on a contested parcel.
    const keptProposals: Array<{ agent: string; action: ProposalAction }> = [];
    for (const p of currentProposals) {
      const winner = winnersByParcel.get(p.action.parcel_id);
      if (!winner || winner === p.agent) {
        keptProposals.push(p);
      }
    }
    currentProposals = keptProposals;

    // ── Fix #8: Re-proposals for remaining rounds ──
    if (reproposeFn && round < MAX_ROUNDS) {
      const reproposals = await reproposeFn(currentProposals, resolved, conflicts, round);
      if (reproposals.length > 0) {
        currentProposals = [...currentProposals, ...reproposals];
      }
    }

    const roundResolutions = resolved.map((r) => ({
      conflict_id: r.conflict_id,
      winner: r.winner,
      method: r.method,
      // Use the narrated rejection reason from resolveConflict when available,
      // falling back to a generic "resolved via method" description.
      details: r.details ?? `Resolved in round ${round} via ${r.method}`,
    }));
    resolutions.push(...roundResolutions);
    rounds.push({
      round,
      proposals: currentProposals,
      conflicts,
      resolutions: roundResolutions,
    });
    if (onRound) {
      await onRound({ round, proposals: currentProposals, conflicts, resolutions: roundResolutions });
    }
  }

  return {
    finalProposals: currentProposals,
    rounds,
    resolutions,
    endedEarly: false,
  };
}

/**
 * Weighted mediation formula for tie-break.
 * Each agent's vote is weighted by DEFAULT_WEIGHTS.
 */
export function weightedMediation(
  candidates: Array<{ agent: string; action: ProposalAction }>,
  votes: Array<{
    voter: string;
    scores: Record<string, number>; // candidate_agent -> score (1-5)
  }>
): string {
  const scores = new Map<string, number>();

  for (const candidate of candidates) {
    let totalScore = 0;
    let totalWeight = 0;

    for (const vote of votes) {
      const weight =
        DEFAULT_WEIGHTS[vote.voter as keyof typeof DEFAULT_WEIGHTS] ?? 0.2;
      const score = vote.scores[candidate.agent] ?? 1;
      totalScore += score * weight;
      totalWeight += weight;
    }

    scores.set(candidate.agent, totalWeight > 0 ? totalScore / totalWeight : 0);
  }

  // Return agent with highest weighted score
  let best = "";
  let bestScore = -1;
  for (const [agent, score] of scores) {
    if (score > bestScore) {
      bestScore = score;
      best = agent;
    }
  }

  return best;
}
