// Post-ingest site brief — formula-only, same metrics family as score_plan.
// Source-tracked chips for Aino-style “stand behind findings” without LLM.

import { calculatePolygonArea } from "@/lib/geo/geometryUtils";
import { calculatePOIMetrics } from "@/lib/geo/metricsCalculator";
import { calculateDerivedMetrics } from "@/lib/geo/derivedMetrics";
import type { LayerData } from "@/lib/geo/types";
import type { Polygon } from "geojson";
import type { CityState, BenchmarkScore, Parcel } from "@/lib/all_types";
import { scorePlan } from "@/lib/benchmark/score";
import { buildAdjacencyGraph } from "@/lib/geo/adjacency";

export type Confidence = "high" | "medium" | "low";

export interface SiteBriefChip {
  id: string;
  label: string;
  value: string;
  hint: string;
  /** OSM / formula attribution (shown in tooltip) */
  source: string;
  confidence: Confidence;
}

export interface SiteBrief {
  featureCount: number;
  areaKm2: number;
  greenRatio: number;
  buildingDensity: number;
  streetConnectivity: number;
  diversityIndex: number;
  coverageScore: number;
  chips: SiteBriefChip[];
  plainSummary: string;
  /** True when data is thin — show caution before commission */
  weakCoverage: boolean;
  baselineScore: BenchmarkScore | null;
}

function featureCount(layerData: Map<string, LayerData>): number {
  let n = 0;
  for (const d of layerData.values()) {
    n +=
      d.clippedFeatures?.features?.length ??
      d.features?.features?.length ??
      0;
  }
  return n;
}

function confFromDerived(
  derived: { metricId: string; confidence: Confidence }[],
  id: string
): Confidence {
  return derived.find((d) => d.metricId === id)?.confidence ?? "medium";
}

/**
 * Build a citizen-facing, source-tracked site brief from ingested OSM layers.
 */
export function buildSiteBrief(
  layerData: Map<string, LayerData>,
  polygon: Polygon,
  areaName?: string
): SiteBrief {
  const areaKm2 = Math.max(calculatePolygonArea(polygon), 1e-9);
  const count = featureCount(layerData);
  const derived = calculateDerivedMetrics(layerData, areaKm2);
  const byId = new Map(derived.map((d) => [d.metricId, d.value]));
  const poi = calculatePOIMetrics(layerData, areaKm2);

  const greenRatio = Number(byId.get("green_ratio") ?? 0);
  const buildingDensity = Number(byId.get("building_density") ?? 0);
  const streetConnectivity = Number(byId.get("street_connectivity") ?? 0);
  const diversityIndex = poi.diversityIndex;
  const coverageScore = poi.coverageScore;

  const chips: SiteBriefChip[] = [
    {
      id: "green",
      label: "Green space",
      value: `${greenRatio.toFixed(1)}%`,
      hint: "Parks & water vs total area",
      source: "OSM parks+water / area · green_ratio",
      confidence: confFromDerived(derived, "green_ratio"),
    },
    {
      id: "density",
      label: "Building density",
      value: buildingDensity.toFixed(0),
      hint: "Built footprints per km²",
      source: "OSM building layers · building_density",
      confidence: confFromDerived(derived, "building_density"),
    },
    {
      id: "streets",
      label: "Street connectivity",
      value: streetConnectivity.toFixed(0),
      hint: "Intersections per km²",
      source: "OSM roads · street_connectivity",
      confidence: confFromDerived(derived, "street_connectivity"),
    },
    {
      id: "features",
      label: "OSM features",
      value: String(count),
      hint: "Buildings, roads, parks, amenities loaded",
      source: "Overpass multi-layer ingest",
      confidence: count >= 50 ? "high" : count >= 15 ? "medium" : "low",
    },
  ];

  const weakCoverage =
    count < 15 ||
    chips.some((c) => c.confidence === "low" && c.id !== "features");

  const name = areaName?.trim() || "This area";
  const greenWord =
    greenRatio < 10
      ? "limited greenery"
      : greenRatio < 20
        ? "moderate greenery"
        : "strong greenery";
  const walkWord =
    streetConnectivity < 50
      ? "a more car-oriented street pattern"
      : streetConnectivity < 100
        ? "moderately connected streets"
        : "a walkable street grid";
  const denseWord =
    buildingDensity < 20
      ? "relatively open built form"
      : buildingDensity < 45
        ? "mixed building coverage"
        : "dense building stock";

  const plainSummary = `${name} covers about ${
    areaKm2 < 0.01
      ? `${(areaKm2 * 1e6).toFixed(0)} m²`
      : `${areaKm2.toFixed(2)} km²`
  } with ${count} mapped features. It shows ${greenWord}, ${denseWord}, and ${walkWord}. Diversity ${diversityIndex.toFixed(2)} · coverage ${coverageScore.toFixed(0)}%. This is the grounded baseline before the commission proposes changes.`;

  return {
    featureCount: count,
    areaKm2,
    greenRatio,
    buildingDensity,
    streetConnectivity,
    diversityIndex,
    coverageScore,
    chips,
    plainSummary,
    weakCoverage,
    baselineScore: null,
  };
}

/**
 * Pre-commission score using the same scorePlan formulas as post-commit.
 */
export function scoreAreaBaseline(args: {
  parcels: Parcel[];
  layerData: Map<string, LayerData>;
  polygon: Polygon;
}): BenchmarkScore | null {
  try {
    const { parcels, layerData, polygon } = args;
    if (parcels.length === 0) return null;
    const adjacency = buildAdjacencyGraph(
      parcels.map((p) => ({ id: p.id, geometry: p.geometry }))
    );
    const state: CityState = {
      parcels,
      original_parcels: parcels,
      adjacency,
      constraints: {
        budget_cap: 50_000_000,
        budget_spent: 0,
        green_space_min_pct: 15,
        max_height: 60,
        target_density: "medium",
      },
      event_log: [],
      round: 0,
      conflicts: [],
      resolutions: [],
    };
    const areaKm2 = Math.max(calculatePolygonArea(polygon), 1e-9);
    return scorePlan(state, { layerData, areaKm2 });
  } catch {
    return null;
  }
}
