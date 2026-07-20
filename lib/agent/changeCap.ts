// Deterministic post-negotiation change cap.
// If more than MAX_CHANGED_RATIO of total parcels would commit as "changed",
// keep only the top-ranked subset and revert the rest to original state.
// Forced / contested proposals are NOT exempt — they compete in the same ranking.

import type { Parcel, ProposalAction } from "@/lib/all_types";

/** Cap: at most this fraction of total parcels may commit as changed. */
export const MAX_CHANGED_PARCEL_RATIO = 0.65;

export interface RankedProposal {
  agent: string;
  action: ProposalAction;
  rank: number;
  wouldChange: boolean;
}

function isRealChange(
  action: ProposalAction,
  original: Parcel | undefined
): boolean {
  if (action.action === "no_change") return false;
  if (!original) {
    return !!(action.proposed_type || action.proposed_height != null);
  }
  const typeChanged = !!(
    action.proposed_type && action.proposed_type !== original.type
  );
  const heightChanged = !!(
    action.proposed_height != null &&
    Math.abs(action.proposed_height - (original.height ?? 0)) > 0.5
  );
  return typeChanged || heightChanged;
}

/**
 * Higher is better. Uses existing fields only:
 * - grounding confidence (no warning)
 * - magnitude of type/height delta vs original
 * - budget_impact as weak tie-break (larger investment ≈ more intentional)
 */
export function rankChangeProposal(
  action: ProposalAction,
  original: Parcel | undefined
): number {
  let score = 0;
  if (!action.grounding_warning) score += 100;
  else score += 10;

  if (original) {
    if (action.proposed_type && action.proposed_type !== original.type) {
      score += 20;
    }
    const dh = Math.abs(
      (action.proposed_height ?? original.height ?? 0) - (original.height ?? 0)
    );
    score += Math.min(40, dh);
  } else {
    score += 5;
  }

  // Weak intentionality signal already on the proposal
  score += Math.min(15, Math.log10(Math.max(1, action.budget_impact || 1)));

  return score;
}

export interface ChangeCapResult {
  proposals: Array<{ agent: string; action: ProposalAction }>;
  stats: {
    totalParcels: number;
    maxAllowedChanges: number;
    changedBefore: number;
    changedAfter: number;
    revertedCount: number;
  };
  /** Audit log lines for server console / SSE. */
  log: string[];
}

/**
 * Apply the change cap to the final negotiated proposal set.
 * Lower-ranked changes become `no_change` with original type/height so
 * commitPlan leaves those parcels at their ingested state.
 */
export function applyChangeCap(
  proposals: Array<{ agent: string; action: ProposalAction }>,
  parcels: Parcel[],
  originalParcels?: Parcel[]
): ChangeCapResult {
  const baseline =
    originalParcels && originalParcels.length > 0 ? originalParcels : parcels;
  const origById = new Map(baseline.map((p) => [p.id, p]));
  const totalParcels = baseline.length;
  const maxAllowed = Math.max(
    1,
    Math.floor(totalParcels * MAX_CHANGED_PARCEL_RATIO)
  );

  // Dedupe by parcel: keep highest-ranked proposal per parcel_id
  const bestByParcel = new Map<
    string,
    { agent: string; action: ProposalAction; rank: number }
  >();
  const extras: Array<{ agent: string; action: ProposalAction }> = [];

  for (const p of proposals) {
    const orig = origById.get(p.action.parcel_id);
    const rank = rankChangeProposal(p.action, orig);
    const existing = bestByParcel.get(p.action.parcel_id);
    if (!existing || rank > existing.rank) {
      if (existing) extras.push({ agent: existing.agent, action: existing.action });
      bestByParcel.set(p.action.parcel_id, {
        agent: p.agent,
        action: p.action,
        rank,
      });
    } else {
      extras.push(p);
    }
  }

  const changers: Array<{
    agent: string;
    action: ProposalAction;
    rank: number;
  }> = [];
  const nonChangers: Array<{ agent: string; action: ProposalAction }> = [];

  for (const entry of bestByParcel.values()) {
    const orig = origById.get(entry.action.parcel_id);
    if (isRealChange(entry.action, orig)) {
      changers.push(entry);
    } else {
      nonChangers.push({ agent: entry.agent, action: entry.action });
    }
  }

  changers.sort((a, b) => b.rank - a.rank);
  const changedBefore = changers.length;

  const keptChanges = changers.slice(0, maxAllowed);
  const droppedChanges = changers.slice(maxAllowed);

  const log: string[] = [];
  if (changedBefore > maxAllowed) {
    log.push(
      `[changeCap] ${changedBefore}/${totalParcels} parcels would change ` +
        `(${((changedBefore / Math.max(1, totalParcels)) * 100).toFixed(1)}%); ` +
        `capping to ${maxAllowed} (${(MAX_CHANGED_PARCEL_RATIO * 100).toFixed(0)}%)`
    );
  }

  const reverted: Array<{ agent: string; action: ProposalAction }> = [];
  for (const d of droppedChanges) {
    const orig = origById.get(d.action.parcel_id);
    const revertedAction: ProposalAction = {
      ...d.action,
      action: "no_change",
      proposed_type: orig?.type ?? d.action.proposed_type,
      proposed_height: orig?.height ?? d.action.proposed_height,
      budget_impact: 0,
      rationale: `[change-cap] Reverted — ranked below top ${(MAX_CHANGED_PARCEL_RATIO * 100).toFixed(0)}% selectivity. Was: ${d.action.rationale}`,
    };
    reverted.push({ agent: d.agent, action: revertedAction });
    log.push(
      `[changeCap] revert parcel=${d.action.parcel_id} agent=${d.agent} rank=${d.rank.toFixed(1)}`
    );
  }

  // Extras that lost parcel dedupe also become no_change for audit (not applied)
  const result: Array<{ agent: string; action: ProposalAction }> = [
    ...keptChanges.map((c) => ({ agent: c.agent, action: c.action })),
    ...nonChangers,
    ...reverted,
  ];

  return {
    proposals: result,
    stats: {
      totalParcels,
      maxAllowedChanges: maxAllowed,
      changedBefore,
      changedAfter: keptChanges.length,
      revertedCount: droppedChanges.length,
    },
    log,
  };
}
