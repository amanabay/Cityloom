/**
 * Cityloom POI / amenity metrics for a study area.
 *
 * Aggregates feature counts across layerManifest amenity layers, then
 * computes Shannon diversity, category shares, and a simple coverage score
 * (fraction of amenity categories present).
 */

import type { LayerData } from "./types";

// ── Category catalog ───────────────────────────────────────────────────────

export const POI_CATEGORIES = {
  food: {
    id: "food",
    name: "Food & Dining",
    layerIds: ["poi-food-drink"] as const,
    color: [255, 87, 51] as [number, number, number],
  },
  shopping: {
    id: "shopping",
    name: "Retail & Shopping",
    layerIds: ["poi-shopping"] as const,
    color: [255, 195, 0] as [number, number, number],
  },
  grocery: {
    id: "grocery",
    name: "Grocery & Convenience",
    layerIds: ["poi-grocery"] as const,
    color: [76, 175, 80] as [number, number, number],
  },
  health: {
    id: "health",
    name: "Healthcare",
    layerIds: ["poi-health"] as const,
    color: [244, 67, 54] as [number, number, number],
  },
  education: {
    id: "education",
    name: "Education",
    layerIds: ["poi-education"] as const,
    color: [103, 58, 183] as [number, number, number],
  },
  bike: {
    id: "bike",
    name: "Cycling Infrastructure",
    layerIds: ["poi-bike-parking", "bike-lanes"] as const,
    color: [0, 188, 212] as [number, number, number],
  },
  transit: {
    id: "transit",
    name: "Public Transit",
    layerIds: ["transit-stops", "rail-stations", "rail-lines"] as const,
    color: [0, 128, 255] as [number, number, number],
  },
  green: {
    id: "green",
    name: "Green Space",
    layerIds: ["parks", "trees"] as const,
    color: [34, 139, 34] as [number, number, number],
  },
} as const;

export type POICategoryId = keyof typeof POI_CATEGORIES;

export interface CategoryMetric {
  id: string;
  name: string;
  count: number;
  density: number;
  share: number;
  color: [number, number, number];
}

export interface POIMetrics {
  totalCount: number;
  density: number;
  diversityIndex: number;
  diversityLabel: string;
  categoryBreakdown: CategoryMetric[];
  coverageScore: number;
  coverageLabel: string;
  areaKm2: number;
  timestamp: string;
}

// ── Core math ──────────────────────────────────────────────────────────────

/** Shannon entropy H = -Σ pᵢ ln pᵢ over non-zero counts (nats). */
export function calculateShannonIndex(counts: number[]): number {
  const n = counts.reduce((sum, c) => sum + c, 0);
  if (n <= 0) return 0;

  let h = 0;
  for (const c of counts) {
    if (c <= 0) continue;
    const p = c / n;
    h -= p * Math.log(p);
  }
  return h;
}

const DIVERSITY_BANDS: Array<{ max: number; label: string }> = [
  { max: 0, label: "None" },
  { max: 0.5, label: "Very Low" },
  { max: 1.0, label: "Low" },
  { max: 1.5, label: "Moderate" },
  { max: 2.0, label: "High" },
];

export function interpretDiversityIndex(index: number): string {
  if (index <= 0) return "None";
  for (const band of DIVERSITY_BANDS) {
    if (index < band.max) return band.label;
  }
  return "Very High";
}

/** Percent of categories that have ≥1 feature. */
export function calculateCoverageScore(breakdown: CategoryMetric[]): number {
  if (breakdown.length === 0) return 0;
  const present = breakdown.reduce((n, c) => n + (c.count > 0 ? 1 : 0), 0);
  return (present / breakdown.length) * 100;
}

export function interpretCoverageScore(score: number): string {
  if (score >= 90) return "Excellent";
  if (score >= 70) return "Good";
  if (score >= 50) return "Partial";
  return "Limited";
}

// ── Aggregation ────────────────────────────────────────────────────────────

function featureCount(
  layerData: Map<string, LayerData>,
  layerIds: readonly string[]
): number {
  let n = 0;
  for (const id of layerIds) {
    n += layerData.get(id)?.features?.features?.length ?? 0;
  }
  return n;
}

/** Full amenity profile for the study area. */
export function calculatePOIMetrics(
  layerData: Map<string, LayerData>,
  areaKm2: number
): POIMetrics {
  const categoryBreakdown: CategoryMetric[] = [];
  let totalCount = 0;

  for (const cat of Object.values(POI_CATEGORIES)) {
    const count = featureCount(layerData, cat.layerIds);
    totalCount += count;
    categoryBreakdown.push({
      id: cat.id,
      name: cat.name,
      count,
      density: areaKm2 > 0 ? count / areaKm2 : 0,
      share: 0,
      color: [...cat.color] as [number, number, number],
    });
  }

  for (const row of categoryBreakdown) {
    row.share = totalCount > 0 ? (row.count / totalCount) * 100 : 0;
  }

  const diversityIndex = calculateShannonIndex(
    categoryBreakdown.map((c) => c.count)
  );
  const coverageScore = calculateCoverageScore(categoryBreakdown);

  return {
    totalCount,
    density: areaKm2 > 0 ? totalCount / areaKm2 : 0,
    diversityIndex,
    diversityLabel: interpretDiversityIndex(diversityIndex),
    categoryBreakdown,
    coverageScore,
    coverageLabel: interpretCoverageScore(coverageScore),
    areaKm2,
    timestamp: new Date().toISOString(),
  };
}

/** Percent change from B → A: ((A − B) / |B|) × 100. */
export function calculateDelta(valueA: number, valueB: number): number {
  if (valueB === 0) return valueA > 0 ? 100 : 0;
  return ((valueA - valueB) / Math.abs(valueB)) * 100;
}

/** Side-by-side headline metrics for two areas (or before/after). */
export function compareAreaMetrics(metricsA: POIMetrics, metricsB: POIMetrics) {
  const rows = [
    {
      metricId: "totalCount",
      metricName: "Total features",
      unit: "count",
      a: metricsA.totalCount,
      b: metricsB.totalCount,
    },
    {
      metricId: "density",
      metricName: "Feature density",
      unit: "per km²",
      a: metricsA.density,
      b: metricsB.density,
    },
    {
      metricId: "diversityIndex",
      metricName: "Diversity index",
      unit: "index",
      a: metricsA.diversityIndex,
      b: metricsB.diversityIndex,
    },
  ];

  return rows.map((r) => ({
    metricId: r.metricId,
    metricName: r.metricName,
    values: [r.a, r.b] as [number, number],
    delta: calculateDelta(r.a, r.b),
    unit: r.unit,
  }));
}
