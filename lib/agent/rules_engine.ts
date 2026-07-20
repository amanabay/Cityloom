// Deterministic, geometry-aware rules engine.
// No LLM calls — pure function over real geometries and constraints.

import type { Parcel, Constraints, Conflict, ProposalAction } from "@/lib/all_types";
import { calculatePolygonArea } from "@/lib/geo/geometryUtils";
import {
  estimateConstructionCost,
  sumProposalCosts,
} from "@/lib/agent/costEstimator";

export interface ConflictDetectionInput {
  proposals: Array<{ agent: string; action: ProposalAction }>;
  parcels: Parcel[];
  adjacency: Record<string, string[]>;
  constraints: Constraints;
  currentRound: number;
  /**
   * Per-parcel max height from Zoning MCP (get_height_limits).
   * When present, height checks use min(session max_height, MCP limit).
   */
  heightLimitsByParcel?: Record<string, number>;
}

function parcelAreaM2(parcel: Parcel): number {
  try {
    // calculatePolygonArea returns km²
    const km2 = calculatePolygonArea(parcel.geometry);
    return Math.max(km2 * 1_000_000, 1e-6);
  } catch {
    return 1;
  }
}

function effectiveMaxHeight(
  parcelId: string,
  constraints: Constraints,
  heightLimitsByParcel?: Record<string, number>
): number {
  const mcp = heightLimitsByParcel?.[parcelId];
  if (mcp != null && Number.isFinite(mcp) && mcp > 0) {
    return Math.min(constraints.max_height, mcp);
  }
  return constraints.max_height;
}

/**
 * Projected green ratio (%) if non-park proposals on park parcels succeed
 * and park proposals on non-parks succeed (batch-level view).
 */
export function projectedGreenPct(
  parcels: Parcel[],
  proposals: Array<{ agent: string; action: ProposalAction }>
): number {
  const total = parcels.reduce((s, p) => s + parcelAreaM2(p), 0);
  if (total <= 0) return 0;

  // Last proposal per parcel wins for projection
  const byParcel = new Map<string, ProposalAction>();
  for (const p of proposals) {
    byParcel.set(p.action.parcel_id, p.action);
  }

  let green = 0;
  for (const parcel of parcels) {
    const prop = byParcel.get(parcel.id);
    let isPark = parcel.type === "park";
    if (prop && prop.action !== "no_change") {
      if (prop.action === "reserve" || prop.proposed_type === "park") {
        isPark = true;
      } else if (prop.proposed_type) {
        // Any explicit non-park land use removes green coverage for this parcel
        isPark = false;
      }
    }
    if (isPark) green += parcelAreaM2(parcel);
  }
  return (green / total) * 100;
}

/**
 * Scan a batch of proposals and emit typed Conflict objects.
 * Runs after every round of proposals.
 */
export function detectConflicts(input: ConflictDetectionInput): Conflict[] {
  const conflicts: Conflict[] = [];
  const {
    proposals,
    parcels,
    adjacency,
    constraints,
    currentRound,
    heightLimitsByParcel,
  } = input;

  // Group proposals by parcel_id
  const byParcel = new Map<
    string,
    Array<{ agent: string; action: ProposalAction }>
  >();
  for (const p of proposals) {
    const existing = byParcel.get(p.action.parcel_id) ?? [];
    existing.push(p);
    byParcel.set(p.action.parcel_id, existing);
  }

  // Batch budget: use deterministic construction-cost sum, not LLM figures
  // no_change proposals have zero construction impact
  const batchBudgetImpact = sumProposalCosts(
    proposals
      .filter((p) => p.action.action !== "no_change")
      .map((p) => ({
        parcel_id: p.action.parcel_id,
        proposed_type: p.action.proposed_type,
        proposed_height: p.action.proposed_height,
        budget_impact: p.action.budget_impact,
      })),
    parcels
  );
  const batchOverBudget =
    constraints.budget_spent + batchBudgetImpact > constraints.budget_cap;

  // Area-based green ratio if this batch of proposals were applied
  const greenAfter = projectedGreenPct(parcels, proposals);
  const greenShortfall = greenAfter < constraints.green_space_min_pct;

  for (const [parcelId, parcelProposals] of byParcel) {
    const parcel = parcels.find((p) => p.id === parcelId);
    if (!parcel) continue;

    // 1. Same-parcel conflict: two agents proposing different uses for same parcel
    if (parcelProposals.length > 1) {
      const types = new Set(
        parcelProposals.map((p) => p.action.proposed_type ?? p.action.action)
      );
      if (types.size > 1) {
        conflicts.push({
          id: `conflict-same_parcel-${parcelId}-${currentRound}`,
          parcel_id: parcelId,
          agents_involved: [...new Set(parcelProposals.map((p) => p.agent))],
          conflict_type: "same_parcel",
          round: currentRound,
        });
      }
    }

    // 2. Budget overrun — deterministic cost per proposal (not LLM-reported $)
    const parcelBudgetImpact = parcelProposals.reduce((sum, p) => {
      if (p.action.action === "no_change") return sum;
      const est = estimateConstructionCost(
        parcel,
        p.action.proposed_type,
        p.action.proposed_height
      );
      return sum + est.totalCost;
    }, 0);
    if (
      constraints.budget_spent + parcelBudgetImpact > constraints.budget_cap ||
      (batchOverBudget && parcelBudgetImpact > 0)
    ) {
      conflicts.push({
        id: `conflict-budget_parcel-${parcelId}-${currentRound}`,
        parcel_id: parcelId,
        agents_involved: [...new Set(parcelProposals.map((p) => p.agent))],
        conflict_type: "budget_overrun",
        round: currentRound,
      });
    }

    // 3-6. Individual proposal checks
    for (const p of parcelProposals) {
      if (p.action.action === "no_change") continue;

      const maxH = effectiveMaxHeight(
        parcelId,
        constraints,
        heightLimitsByParcel
      );

      // 3. Height violation — session cap AND MCP zone limit when known
      if (
        p.action.proposed_height != null &&
        p.action.proposed_height > maxH
      ) {
        conflicts.push({
          id: `conflict-height-${parcelId}-${p.agent}-${currentRound}`,
          parcel_id: parcelId,
          agents_involved: [p.agent],
          conflict_type: "height_violation",
          round: currentRound,
        });
      }

      // 4a. Green space — converting an existing park to non-park
      if (
        parcel.type === "park" &&
        p.action.proposed_type &&
        p.action.proposed_type !== "park"
      ) {
        conflicts.push({
          id: `conflict-greenspace-${parcelId}-${p.agent}-${currentRound}`,
          parcel_id: parcelId,
          agents_involved: [p.agent],
          conflict_type: "green_space_violation",
          round: currentRound,
        });
      }

      // 4b. Green space — batch projected green % below min, and this proposal
      // reduces green (park → non-park) or fails to reserve when shortfall exists
      if (
        greenShortfall &&
        parcel.type === "park" &&
        p.action.proposed_type &&
        p.action.proposed_type !== "park"
      ) {
        // Already emitted 4a; skip duplicate id
      } else if (
        greenShortfall &&
        parcel.type === "empty" &&
        p.action.action !== "reserve" &&
        p.action.proposed_type !== "park" &&
        (p.action.proposed_type === "commercial" ||
          p.action.proposed_type === "residential")
      ) {
        // Projected green ratio is below min; developing empty lots as
        // hardscape instead of park contributes to the shortfall.
        conflicts.push({
          id: `conflict-greenspace-ratio-${parcelId}-${p.agent}-${currentRound}`,
          parcel_id: parcelId,
          agents_involved: [p.agent],
          conflict_type: "green_space_violation",
          round: currentRound,
        });
      }

      // 5. Broken connectivity — develop on non-road without road neighbor
      if (p.action.action === "develop" && parcel.type !== "road") {
        const adjacentIds = adjacency[parcelId] ?? [];
        const hasRoadAdjacent = adjacentIds.some((aid) => {
          const ap = parcels.find((pp) => pp.id === aid);
          return ap?.type === "road";
        });
        // Also treat a concurrent infrastructure/road proposal on this parcel as OK
        const selfRoad = parcelProposals.some(
          (q) =>
            q.action.proposed_type === "road" ||
            q.action.action === "infrastructure"
        );
        if (!hasRoadAdjacent && !selfRoad) {
          conflicts.push({
            id: `conflict-connectivity-${parcelId}-${p.agent}-${currentRound}`,
            parcel_id: parcelId,
            agents_involved: [p.agent],
            conflict_type: "broken_connectivity",
            round: currentRound,
          });
        }
      }
    }
  }

  return conflicts;
}

/**
 * Check if a single proposal satisfies basic constraints.
 */
export function validateProposal(
  action: ProposalAction,
  parcel: Parcel,
  constraints: Constraints,
  heightLimitsByParcel?: Record<string, number>
): string[] {
  const violations: string[] = [];
  const maxH = effectiveMaxHeight(
    parcel.id,
    constraints,
    heightLimitsByParcel
  );

  if (action.budget_impact > constraints.budget_cap - constraints.budget_spent) {
    violations.push("Budget overrun");
  }
  if (action.proposed_height && action.proposed_height > maxH) {
    violations.push(`Height exceeds limit of ${maxH}m`);
  }
  if (
    parcel.type === "park" &&
    action.proposed_type &&
    action.proposed_type !== "park"
  ) {
    violations.push("Cannot convert green space");
  }

  return violations;
}
