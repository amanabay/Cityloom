// accordSignature.ts — Computes the 8-axis "Accord Signature" profile for
// a completed Cityloom negotiation session.
//
// Three traces:
//   original   — pre-negotiation ingested state  (axes 1-5 only)
//   baseline   — single-agent run_baseline output (axes 1-5 only)
//   multiagent — multi-agent committed result     (all 8 axes)
//
// Axes 6-8 are structurally absent from the original and baseline traces:
// they measure properties that only exist because a multi-agent negotiation
// happened (rounds, grounding, parity). Returning undefined signals the
// renderer to leave those positions visually blank, not plot a 0.

import type { CityState, Event, BenchmarkScore } from "@/lib/all_types";

// ── Public types ──────────────────────────────────────────────────────────

export interface AccordAxis {
  id: string;
  label: string;
  /** 0-1 normalized value. undefined = not applicable for this trace. */
  original?: number;
  baseline?: number;
  multiagent: number;
}

export interface AccordSignatureData {
  axes: AccordAxis[];
  sessionId?: string;
}

// ── Input shape ───────────────────────────────────────────────────────────

export interface AccordInputs {
  /** Pre-negotiation ingested parcels + OSM-derived metrics */
  originalScore: BenchmarkScore;
  /** Single-agent baseline score from run_baseline() */
  baselineScore: BenchmarkScore;
  /** Multi-agent committed score from scorePlan(finalState) */
  multiagentScore: BenchmarkScore;
  /** The full post-negotiation CityState (parcels, event_log, resolutions) */
  finalState: CityState;
  /** Session-level token of proposal events with grounding_warning field */
  groundingStats: { clean: number; warned: number; total: number };
}

// ── Normalisation helpers ─────────────────────────────────────────────────

/** Clamp to [0, 1] */
function clamp(v: number): number {
  return Math.max(0, Math.min(1, v));
}

/**
 * Axis 1 — Density Shift
 * Normalised average height across committed parcels relative to a 60m
 * reference cap (mid-range high-rise). Higher = denser committed state.
 */
function densityShift(score: BenchmarkScore): number {
  // building_density is in units per km² up to ~60 cap.
  return clamp(score.building_density / 60);
}

/**
 * Axis 2 — Green Commitment
 * green_pct relative to 30% practical cap (beyond which the cap in
 * scorePlan applies anyway).
 */
function greenCommitment(score: BenchmarkScore): number {
  return clamp(score.green_pct / 30);
}

/**
 * Axis 3 — Mobility Priority
 * street_connectivity normalised to the 150-edge cap used in scorePlan.
 */
function mobilityPriority(score: BenchmarkScore): number {
  return clamp(score.street_connectivity / 150);
}

/**
 * Axis 4 — Economic Intensity
 * budget_used as a fraction of the 1B cap, inverted so "spent wisely"
 * (high utilisation, few violations) scores high. Penalised by violations.
 */
function economicIntensity(score: BenchmarkScore): number {
  const utilisation = clamp(score.budget_used / 1_000_000_000);
  const violation_penalty = clamp(score.violations / 20) * 0.3;
  return clamp(utilisation - violation_penalty);
}

/**
 * Axis 5 — Diversity Index
 * Shannon diversity is already on a 0-2.08 scale (max ln(8)).
 * Normalise to 0-1.
 */
function diversityIndex(score: BenchmarkScore): number {
  return clamp(score.diversity_index / Math.log(8));
}

/**
 * Axis 6 — Consensus Difficulty (multi-agent only)
 * Average rounds-to-resolution across all conflicts, normalised to [0, 1]:
 *   0 rounds (early exit) = 0, MAX_ROUNDS (3) = 1.
 * High value = hard-fought negotiation (interesting!), low = easy agreement.
 */
function consensusDifficulty(finalState: CityState): number {
  const resolutionEvents = finalState.event_log.filter(
    (e) => e.type === "negotiation_round"
  );
  if (resolutionEvents.length === 0) return 0;
  // Max round seen in event log
  const maxRound = resolutionEvents.reduce(
    (m, e) => Math.max(m, e.round ?? 0),
    0
  );
  const MAX_ROUNDS = 3;
  return clamp(maxRound / MAX_ROUNDS);
}

/**
 * Axis 7 — Grounding Confidence (multi-agent only)
 * Fraction of proposals whose cited_mcp_calls matched a real ledger record.
 * clean / (clean + warned), or 0 if no proposals.
 */
function groundingConfidence(stats: AccordInputs["groundingStats"]): number {
  if (stats.total === 0) return 0;
  return clamp(stats.clean / stats.total);
}

/**
 * Axis 8 — Agent Parity (multi-agent only)
 * Evenness of parcel ownership in the committed state.
 * 1 - (normalised variance of parcel-count per agent).
 * High = agents each got roughly the same number of parcels.
 * Low = one agent dominated.
 */
function agentParity(finalState: CityState): number {
  const locked = finalState.parcels.filter((p) => p.locked && p.owner);
  if (locked.length === 0) return 0;
  const counts: Record<string, number> = {};
  for (const p of locked) {
    const owner = p.owner!;
    counts[owner] = (counts[owner] ?? 0) + 1;
  }
  const values = Object.values(counts);
  if (values.length <= 1) return values.length === 1 ? 0 : 0;
  const mean = values.reduce((s, v) => s + v, 0) / values.length;
  const variance = values.reduce((s, v) => s + (v - mean) ** 2, 0) / values.length;
  // Normalise variance by max possible (when one agent has all parcels)
  const maxVariance = mean ** 2 * (values.length - 1);
  if (maxVariance === 0) return 1;
  return clamp(1 - variance / maxVariance);
}

// ── Main export ───────────────────────────────────────────────────────────

export function computeAccordSignature(inputs: AccordInputs): AccordSignatureData {
  const { originalScore, baselineScore, multiagentScore, finalState, groundingStats } = inputs;

  const axes: AccordAxis[] = [
    {
      id: "density",
      label: "Density Shift",
      original: densityShift(originalScore),
      baseline: densityShift(baselineScore),
      multiagent: densityShift(multiagentScore),
    },
    {
      id: "green",
      label: "Green Commitment",
      original: greenCommitment(originalScore),
      baseline: greenCommitment(baselineScore),
      multiagent: greenCommitment(multiagentScore),
    },
    {
      id: "mobility",
      label: "Mobility Priority",
      original: mobilityPriority(originalScore),
      baseline: mobilityPriority(baselineScore),
      multiagent: mobilityPriority(multiagentScore),
    },
    {
      id: "economic",
      label: "Economic Intensity",
      original: economicIntensity(originalScore),
      baseline: economicIntensity(baselineScore),
      multiagent: economicIntensity(multiagentScore),
    },
    {
      id: "diversity",
      label: "Diversity",
      original: diversityIndex(originalScore),
      baseline: diversityIndex(baselineScore),
      multiagent: diversityIndex(multiagentScore),
    },
    {
      id: "consensus",
      label: "Consensus Difficulty",
      // Axes 6-8: undefined on original and baseline — these values only
      // exist because multi-agent negotiation happened.
      original: undefined,
      baseline: undefined,
      multiagent: consensusDifficulty(finalState),
    },
    {
      id: "grounding",
      label: "Grounding Confidence",
      original: undefined,
      baseline: undefined,
      multiagent: groundingConfidence(groundingStats),
    },
    {
      id: "parity",
      label: "Agent Parity",
      original: undefined,
      baseline: undefined,
      multiagent: agentParity(finalState),
    },
  ];

  return { axes };
}
