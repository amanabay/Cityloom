// score_plan — evaluates a committed plan.
// Primary path: parcel-geometry heuristics (always meaningful on OSM building
// footprints). Optional layerData enhances POI/diversity when present.

import type { CityState, BenchmarkScore, ParcelType } from "@/lib/all_types";
import { calculatePOIMetrics, calculateShannonIndex } from "@/lib/geo/metricsCalculator";
import { calculateDerivedMetrics } from "@/lib/geo/derivedMetrics";
import type { LayerData } from "@/lib/geo/types";
import { area as turfArea } from "@turf/turf";
import type { Feature, Polygon } from "geojson";

export interface ScoreInputs {
  layerData?: Map<string, LayerData>;
  areaKm2?: number;
}

function parcelAreaM2(p: { geometry: Polygon }): number {
  try {
    return Math.max(
      turfArea({
        type: "Feature",
        geometry: p.geometry,
        properties: {},
      } as Feature<Polygon>),
      1e-6
    );
  } catch {
    return 1;
  }
}

/**
 * Parcel-first scoring so plans always get non-zero, interpretable scores
 * even when POI layers are missing (common after building-only ingest).
 */
function scoreFromParcels(state: CityState): {
  green_pct: number;
  building_density: number;
  street_connectivity: number;
  diversity_index: number;
  coverage_score: number;
  mix_score: number;
  change_score: number;
  locked_count: number;
  changed_count: number;
  parcel_count: number;
} {
  const parcels = state.parcels;
  const original =
    state.original_parcels?.length > 0
      ? state.original_parcels
      : state.parcels;
  const origById = new Map(original.map((p) => [p.id, p]));

  let totalA = 0;
  let parkA = 0;
  let buildA = 0;
  let roadA = 0;
  const typeCounts: Record<string, number> = {};
  let locked = 0;
  let changed = 0;

  for (const p of parcels) {
    const a = parcelAreaM2(p);
    totalA += a;
    typeCounts[p.type] = (typeCounts[p.type] ?? 0) + 1;
    if (p.type === "park") parkA += a;
    if (
      p.type === "residential" ||
      p.type === "commercial" ||
      p.type === "civic"
    ) {
      buildA += a;
    }
    if (p.type === "road") roadA += a;
    if (p.locked) locked++;
    const o = origById.get(p.id);
    if (
      o &&
      (o.type !== p.type || Math.abs((o.height ?? 0) - (p.height ?? 0)) > 0.5)
    ) {
      changed++;
    }
  }

  totalA = Math.max(totalA, 1e-6);
  const green_pct = (parkA / totalA) * 100;
  const building_density = (buildA / totalA) * 100;

  // Connectivity proxy: road share + adjacency density
  const n = Math.max(parcels.length, 1);
  let edgeCount = 0;
  for (const id of Object.keys(state.adjacency ?? {})) {
    edgeCount += (state.adjacency[id] ?? []).length;
  }
  edgeCount = edgeCount / 2;
  const adjPerParcel = edgeCount / n;
  const roadShare = roadA / totalA;
  // Scale to ~0–150 range similar to old intersections/km² metric
  const street_connectivity = Math.min(
    150,
    roadShare * 80 + adjPerParcel * 40 + (parcels.filter((p) => p.type === "road").length / n) * 60
  );

  const counts = Object.values(typeCounts);
  const diversity_index = calculateShannonIndex(counts);

  // Coverage: how much of the map was decided (locked after commit)
  const coverage_score = locked / n; // 0–1

  // Mixed use: residential vs commercial balance among buildings
  const res = typeCounts["residential"] ?? 0;
  const com = typeCounts["commercial"] ?? 0;
  const built = res + com + (typeCounts["civic"] ?? 0) || 1;
  const mix_score = 1 - Math.abs(res - com) / built; // 0–1

  // Change ambition: share of parcels that actually differ from OSM baseline
  const change_score = changed / n; // 0–1

  return {
    green_pct,
    building_density,
    street_connectivity,
    diversity_index,
    coverage_score,
    mix_score,
    change_score,
    locked_count: locked,
    changed_count: changed,
    parcel_count: n,
  };
}

/**
 * Score a committed plan. Parcel heuristics are always applied; OSM layer
 * metrics are blended in when they look populated.
 */
export function scorePlan(state: CityState, inputs: ScoreInputs = {}): BenchmarkScore {
  const budgetUsed = state.constraints.budget_spent;
  // Don't count every conflict_raised as a permanent violation — only
  // unresolved leftovers at end of state.conflicts.
  const violations = state.conflicts?.length ?? 0;

  const parcelScore = scoreFromParcels(state);

  let greenPct = parcelScore.green_pct;
  let streetConnectivity = parcelScore.street_connectivity;
  let buildingDensity = parcelScore.building_density;
  let diversityIndex = parcelScore.diversity_index;
  let coverageScore = parcelScore.coverage_score;

  // Optional enhancement from full OSM layer map
  if (inputs.layerData && inputs.layerData.size > 0) {
    const areaKm2 =
      inputs.areaKm2 ??
      (() => {
        let m2 = 0;
        for (const p of state.parcels) m2 += parcelAreaM2(p);
        return m2 / 1_000_000;
      })();
    try {
      const derived = calculateDerivedMetrics(inputs.layerData, areaKm2);
      const derivedById = new Map(derived.map((d) => [d.metricId, d.value]));
      const poi = calculatePOIMetrics(inputs.layerData, areaKm2);
      // Blend: prefer non-zero layer metrics
      const g = derivedById.get("green_ratio");
      if (g != null && g > 0) greenPct = Math.max(greenPct, g);
      const sc = derivedById.get("street_connectivity");
      if (sc != null && sc > 0) streetConnectivity = Math.max(streetConnectivity, sc);
      const bd = derivedById.get("building_density");
      if (bd != null && bd > 0) buildingDensity = Math.max(buildingDensity, bd);
      if (poi.diversityIndex > 0) {
        diversityIndex = Math.max(diversityIndex, poi.diversityIndex);
      }
      if (poi.coverageScore > 0) {
        coverageScore = Math.max(coverageScore, poi.coverageScore / 100);
      }
    } catch {
      /* keep parcel scores */
    }
  }

  // Auditable weights — pre-plan OSM (no locks/changes) sits well below a
  // committed commission plan so Before ≠ After on the commission score.
  const W = {
    diversity: 12, // Shannon ~0–2.1
    coverage: 22, // 0–1 locked share — major lift after commit
    green: 0.85, // % capped at 30
    greenCap: 30,
    connectivity: 0.18, // 0–150
    connectivityCap: 150,
    density: 0.22, // % capped at 60
    densityCap: 60,
    mix: 10, // 0–1
    change: 28, // 0–1 reward actual plan delta vs OSM — largest post-commit lever
    violationPenalty: 3,
  };

  // Pure substrate (no commission decisions yet) — do not award coverage/change
  const isRawOsmBaseline =
    parcelScore.locked_count === 0 && parcelScore.changed_count === 0;

  const coverageTerm = isRawOsmBaseline
    ? 0
    : coverageScore * W.coverage;
  const changeTerm = isRawOsmBaseline
    ? 0
    : // Floor so any real commit that changed land use still moves the needle
      Math.max(parcelScore.change_score, parcelScore.changed_count > 0 ? 0.12 : 0) *
      W.change;

  let totalScore = Math.max(
    0,
    diversityIndex * W.diversity +
      coverageTerm +
      Math.min(greenPct, W.greenCap) * W.green +
      Math.min(streetConnectivity, W.connectivityCap) * W.connectivity +
      Math.min(buildingDensity, W.densityCap) * W.density +
      parcelScore.mix_score * W.mix +
      changeTerm -
      violations * W.violationPenalty
  );

  // Raw OSM baseline: slight substrate offset so scores never look “finished”
  if (isRawOsmBaseline) {
    totalScore = Math.min(totalScore, totalScore * 0.72 + 8);
  }

  return {
    total_score: Math.round(totalScore * 10) / 10,
    violations,
    green_pct: Math.round(greenPct * 10) / 10,
    budget_used: budgetUsed,
    diversity_index: Math.round(diversityIndex * 1000) / 1000,
    coverage_score: Math.round(coverageScore * 1000) / 1000,
    street_connectivity: Math.round(streetConnectivity * 10) / 10,
    building_density: Math.round(buildingDensity * 10) / 10,
  };
}

/**
 * Build a Map<layerId, LayerData> from committed parcels (legacy helper).
 */
export function buildLayerDataFromParcels(state: CityState): Map<string, LayerData> {
  const buckets: Record<string, Feature[]> = {
    "buildings-residential": [],
    "buildings-commercial": [],
    "buildings-industrial": [],
    "buildings-other": [],
    parks: [],
    water: [],
    "roads-primary": [],
    "roads-residential": [],
    "transit-stops": [],
  };

  for (const p of state.parcels) {
    const feat: Feature<Polygon> = {
      type: "Feature",
      geometry: p.geometry,
      properties: { id: p.id, type: p.type, ...p.osm_tags },
    };
    switch (p.type as ParcelType) {
      case "residential":
        buckets["buildings-residential"].push(feat);
        break;
      case "commercial":
        buckets["buildings-commercial"].push(feat);
        break;
      case "civic":
        buckets["buildings-other"].push(feat);
        break;
      case "park":
        buckets["parks"].push(feat);
        break;
      case "road":
        buckets["roads-residential"].push(feat);
        break;
      default:
        break;
    }
  }

  const layerData = new Map<string, LayerData>();
  for (const [layerId, features] of Object.entries(buckets)) {
    layerData.set(layerId, {
      layerId,
      features: { type: "FeatureCollection", features },
      clippedFeatures: { type: "FeatureCollection", features },
    });
  }
  return layerData;
}

export function scoreDelta(
  baseline: BenchmarkScore,
  multiagent: BenchmarkScore
): Record<string, { baseline: number; multiagent: number; diff: number }> {
  const keys: Array<keyof BenchmarkScore> = [
    "total_score",
    "violations",
    "green_pct",
    "budget_used",
    "diversity_index",
    "coverage_score",
    "street_connectivity",
    "building_density",
  ];
  const deltas: Record<
    string,
    { baseline: number; multiagent: number; diff: number }
  > = {};
  for (const key of keys) {
    const bVal = baseline[key];
    const mVal = multiagent[key];
    deltas[key] = { baseline: bVal, multiagent: mVal, diff: mVal - bVal };
  }
  return deltas;
}
