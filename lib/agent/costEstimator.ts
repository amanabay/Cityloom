// Deterministic construction-cost estimator.
// Used by Economic (and any budget-bearing) proposals so budget_impact is
// geometry-based, not LLM-invented.

import type { Parcel, ParcelType } from "@/lib/all_types";
import { calculatePolygonArea } from "@/lib/geo/geometryUtils";

/**
 * $/m²/floor reference rates (order-of-magnitude public planning figures).
 *
 * Sources / reasoning (approximate mid-range new-build hard costs, USD 2020s,
 * mid-density urban — not quantity-surveyor precision):
 * - Residential mid-rise shell + fit-out often ~$1,800–2,800/m² gross floor;
 *   we use $2,200/m² per floor-slab equivalent.
 * - Commercial (office/retail) typically higher fit-out (~$2,800–3,800/m²);
 *   we use $3,200.
 * - Industrial / warehouse is cheaper shell (~$1,200–1,800/m²); mapped onto
 *   commercial ParcelType when agents propose industrial-like use → we treat
 *   "civic" separately and use industrial rate only if type table key matches.
 * - Civic (schools, public) often between residential and commercial → $2,600.
 * - Park / road / empty: soft cost or negligible structure → near-zero.
 *
 * "Floor" proxy = max(1, round(height_m / 3.5)) so a 14 m building ≈ 4 floors.
 * totalCost = footprint_m² × floors × rate.
 */
const COST_PER_SQM_PER_FLOOR: Record<string, number> = {
  residential: 2_200,
  commercial: 3_200,
  // industrial is not a ParcelType; agents proposing warehouse-like commercial
  // use commercial rate. Civic for public buildings:
  civic: 2_600,
  park: 80, // landscaping / softscape per m² (single "floor")
  road: 450, // pavement + base course rough proxy per m²
  empty: 50,
};

const FLOOR_HEIGHT_M = 3.5;

export interface CostEstimate {
  totalCost: number;
  costPerSqm: number;
  footprintM2: number;
  floors: number;
  formula: string;
  ratePerSqmFloor: number;
  proposedType: string;
}

function footprintM2(parcel: Parcel): number {
  try {
    // calculatePolygonArea returns km²
    const km2 = calculatePolygonArea(parcel.geometry);
    return Math.max(km2 * 1_000_000, 1);
  } catch {
    return 1;
  }
}

function floorsFromHeight(heightM: number | undefined | null): number {
  if (heightM == null || !Number.isFinite(heightM) || heightM <= 0) return 1;
  return Math.max(1, Math.round(heightM / FLOOR_HEIGHT_M));
}

/**
 * Estimate hard construction cost for a proposed land use on a parcel.
 */
export function estimateConstructionCost(
  parcel: Parcel,
  proposedType: ParcelType | string | undefined,
  proposedHeight: number | undefined | null
): CostEstimate {
  const type = (proposedType ?? parcel.type ?? "empty") as string;
  const rate =
    COST_PER_SQM_PER_FLOOR[type] ?? COST_PER_SQM_PER_FLOOR.empty ?? 50;
  const area = footprintM2(parcel);
  // Parks/roads don't stack floors meaningfully
  const floors =
    type === "park" || type === "road" || type === "empty"
      ? 1
      : floorsFromHeight(proposedHeight ?? parcel.height);
  const totalCost = Math.round(area * floors * rate);
  const costPerSqm = Math.round((totalCost / area) * 100) / 100;
  const formula = `${area.toFixed(1)} m² × ${floors} floor(s) × $${rate}/m²/floor = $${totalCost.toLocaleString()}`;

  return {
    totalCost,
    costPerSqm,
    footprintM2: Math.round(area * 10) / 10,
    floors,
    formula,
    ratePerSqmFloor: rate,
    proposedType: type,
  };
}

/** Sum deterministic costs for a proposal batch (for rules-engine budget check). */
export function sumProposalCosts(
  proposals: Array<{
    parcel_id: string;
    proposed_type?: ParcelType | string;
    proposed_height?: number;
    budget_impact?: number;
  }>,
  parcels: Parcel[]
): number {
  const byId = new Map(parcels.map((p) => [p.id, p]));
  let sum = 0;
  for (const prop of proposals) {
    const parcel = byId.get(prop.parcel_id);
    if (!parcel) {
      sum += prop.budget_impact ?? 0;
      continue;
    }
    sum += estimateConstructionCost(
      parcel,
      prop.proposed_type,
      prop.proposed_height
    ).totalCost;
  }
  return sum;
}
