/**
 * Cityloom derived urban metrics from ingested OSM layers.
 *
 * Each metric is a pure function of layer feature counts / geometries and
 * study-area size. Values are raw (not z-scored); use getMetricInterpretation
 * for low / medium / high bands used in the site brief and plan story.
 */

import { area as turfArea, length as turfLength } from "@turf/turf";
import type {
  Feature,
  LineString,
  MultiLineString,
  Polygon,
  MultiPolygon,
} from "geojson";
import type { LayerData } from "./types";
import { calculateShannonIndex } from "./metricsCalculator";

// ── Public types ───────────────────────────────────────────────────────────

export interface DerivedMetricDefinition {
  id: string;
  name: string;
  description: string;
  formula: string;
  unit: string;
  requiredLayers: string[];
  interpretation: {
    low: string;
    medium: string;
    high: string;
  };
}

export interface DerivedMetricValue {
  metricId: string;
  value: number;
  confidence: "high" | "medium" | "low";
  breakdown?: Record<string, number>;
}

type Confidence = DerivedMetricValue["confidence"];

// ── Catalog ────────────────────────────────────────────────────────────────

export const DERIVED_METRIC_DEFINITIONS: DerivedMetricDefinition[] = [
  {
    id: "diversity_index",
    name: "Diversity Index",
    description:
      "Shannon entropy measuring variety of POI types. Higher = more diverse mix of amenities.",
    formula: "H = -Σ(pᵢ × ln(pᵢ))",
    unit: "",
    requiredLayers: [
      "poi-food-drink",
      "poi-shopping",
      "poi-grocery",
      "poi-health",
      "poi-education",
    ],
    interpretation: {
      low: "< 30: Limited variety, dominated by one type",
      medium: "30-60: Moderate mix of amenities",
      high: "> 60: High diversity, vibrant mixed-use area",
    },
  },
  {
    id: "green_ratio",
    name: "Green Space Ratio",
    description: "Percentage of area covered by parks and green spaces.",
    formula: "(Park Area / Total Area) × 100",
    unit: "%",
    requiredLayers: ["parks", "water"],
    interpretation: {
      low: "< 10%: Limited green space",
      medium: "10-20%: Adequate green coverage",
      high: "> 20%: Excellent green space access",
    },
  },
  {
    id: "street_connectivity",
    name: "Street Connectivity",
    description:
      "Intersection density indicating walkable grid vs cul-de-sac patterns.",
    formula: "Intersections / km²",
    unit: "per km²",
    requiredLayers: ["roads-primary", "roads-residential"],
    interpretation: {
      low: "< 50: Disconnected, car-dependent",
      medium: "50-100: Moderate connectivity",
      high: "> 100: Highly connected, walkable grid",
    },
  },
  {
    id: "building_density",
    name: "Building Density",
    description: "Building footprint coverage as percentage of land area.",
    formula: "(Building Footprint / Total Area) × 100",
    unit: "%",
    requiredLayers: [
      "buildings-residential",
      "buildings-commercial",
      "buildings-industrial",
      "buildings-other",
    ],
    interpretation: {
      low: "< 20%: Low density, suburban",
      medium: "20-40%: Medium density",
      high: "> 40%: High density urban",
    },
  },
  {
    id: "transit_coverage",
    name: "Transit Score (Proxy)",
    description:
      "Estimates transit accessibility using mode-weighted stop density with logarithmic normalization.",
    formula: "log(Σ(stops × mode_weight)) normalized to 0-100",
    unit: "",
    requiredLayers: ["transit-stops", "rail-stations"],
    interpretation: {
      low: "< 25: Minimal Transit",
      medium: "25-50: Some Transit",
      high: "> 50: Excellent Transit",
    },
  },
  {
    id: "mixed_use_score",
    name: "Mixed-Use Score",
    description: "Measure of residential and commercial land use integration.",
    formula: "1 - |Residential% - Commercial%| / 100",
    unit: "",
    requiredLayers: ["buildings-residential", "buildings-commercial"],
    interpretation: {
      low: "< 30: Segregated single-use",
      medium: "30-60: Partial mixed-use",
      high: "> 60: Well-integrated mixed-use",
    },
  },
];

const INTERPRETATION_BANDS: Record<string, { low: number; high: number }> = {
  diversity_index: { low: 30, high: 60 },
  green_ratio: { low: 10, high: 20 },
  street_connectivity: { low: 50, high: 100 },
  building_density: { low: 20, high: 40 },
  transit_coverage: { low: 25, high: 50 },
  mixed_use_score: { low: 30, high: 60 },
};

// ── Layer accessors ────────────────────────────────────────────────────────

function featuresOf(
  layerData: Map<string, LayerData>,
  layerId: string
): Feature[] {
  const layer = layerData.get(layerId);
  return (
    layer?.clippedFeatures?.features ?? layer?.features?.features ?? []
  );
}

function forLayers(
  layerData: Map<string, LayerData>,
  layerIds: string[],
  visit: (f: Feature) => void
): void {
  for (const id of layerIds) {
    for (const f of featuresOf(layerData, id)) {
      if (f.geometry) visit(f);
    }
  }
}

function sumPolygonAreaM2(
  layerData: Map<string, LayerData>,
  layerIds: string[]
): number {
  let total = 0;
  forLayers(layerData, layerIds, (f) => {
    const t = f.geometry?.type;
    if (t !== "Polygon" && t !== "MultiPolygon") return;
    try {
      total += turfArea(f as Feature<Polygon | MultiPolygon>);
    } catch {
      /* malformed */
    }
  });
  return total;
}

function sumLineLengthM(
  layerData: Map<string, LayerData>,
  layerIds: string[]
): number {
  let total = 0;
  forLayers(layerData, layerIds, (f) => {
    const t = f.geometry?.type;
    if (t !== "LineString" && t !== "MultiLineString") return;
    try {
      total +=
        turfLength(f as Feature<LineString | MultiLineString>, {
          units: "kilometers",
        }) * 1000;
    } catch {
      /* malformed */
    }
  });
  return total;
}

function countFeatures(
  layerData: Map<string, LayerData>,
  layerIds: string[]
): number {
  let n = 0;
  for (const id of layerIds) n += featuresOf(layerData, id).length;
  return n;
}

/**
 * Proxy for road intersections: count vertices where 3+ road endpoints
 * share the same rounded coordinate (~1e-6 deg). Cheap and good enough
 * for a walkability connectivity index.
 */
function estimateRoadIntersections(
  layerData: Map<string, LayerData>,
  layerIds: string[]
): number {
  const hits = new Map<string, number>();
  const key = (c: number[]) => `${c[0].toFixed(6)},${c[1].toFixed(6)}`;

  forLayers(layerData, layerIds, (f) => {
    const g = f.geometry;
    if (!g) return;
    const lines: number[][][] =
      g.type === "LineString"
        ? [g.coordinates as number[][]]
        : g.type === "MultiLineString"
          ? (g.coordinates as number[][][])
          : [];
    for (const line of lines) {
      if (line.length < 2) continue;
      for (const pt of [line[0], line[line.length - 1]]) {
        const k = key(pt);
        hits.set(k, (hits.get(k) ?? 0) + 1);
      }
    }
  });

  let intersections = 0;
  for (const count of hits.values()) {
    if (count >= 3) intersections++;
  }
  return intersections;
}

function confFromCount(n: number, highAt: number, midAt: number): Confidence {
  if (n >= highAt) return "high";
  if (n >= midAt) return "medium";
  return "low";
}

// ── Metric calculators (table-driven) ──────────────────────────────────────

type MetricFn = (
  layerData: Map<string, LayerData>,
  areaKm2: number
) => DerivedMetricValue;

const METRIC_FNS: Record<string, MetricFn> = {
  diversity_index(layerData) {
    const cats = [
      countFeatures(layerData, ["poi-food-drink"]),
      countFeatures(layerData, ["poi-shopping"]),
      countFeatures(layerData, ["poi-grocery"]),
      countFeatures(layerData, ["poi-health"]),
      countFeatures(layerData, ["poi-education"]),
    ];
    const total = cats.reduce((s, n) => s + n, 0);
    const shannon = calculateShannonIndex(cats);
    // Max Shannon for 5 equal categories ≈ ln(5)
    const normalized = (shannon / Math.log(5)) * 100;
    return {
      metricId: "diversity_index",
      value: Number.isFinite(normalized) ? normalized : 0,
      confidence: confFromCount(total, 20, 5),
      breakdown: { shannon, categories: cats.length, total_pois: total },
    };
  },

  green_ratio(layerData, areaKm2) {
    const areaM2 = areaKm2 * 1_000_000;
    const greenM2 = sumPolygonAreaM2(layerData, ["parks", "water"]);
    return {
      metricId: "green_ratio",
      value: areaM2 > 0 ? (greenM2 / areaM2) * 100 : 0,
      confidence: areaM2 > 0 ? "high" : "low",
      breakdown: { green_area_m2: greenM2, total_area_m2: areaM2 },
    };
  },

  street_connectivity(layerData, areaKm2) {
    const roads = ["roads-primary", "roads-residential"];
    const intersections = estimateRoadIntersections(layerData, roads);
    const roadKm = sumLineLengthM(layerData, roads) / 1000;
    return {
      metricId: "street_connectivity",
      value: areaKm2 > 0 ? intersections / areaKm2 : 0,
      confidence: confFromCount(intersections, 10, 3),
      breakdown: { intersections, road_km: roadKm, area_km2: areaKm2 },
    };
  },

  building_density(layerData, areaKm2) {
    const areaM2 = areaKm2 * 1_000_000;
    const buildingArea = sumPolygonAreaM2(layerData, [
      "buildings-residential",
      "buildings-commercial",
      "buildings-industrial",
      "buildings-other",
    ]);
    return {
      metricId: "building_density",
      value: areaM2 > 0 ? (buildingArea / areaM2) * 100 : 0,
      confidence: buildingArea > 0 ? "high" : "low",
      breakdown: { building_area_m2: buildingArea, total_area_m2: areaM2 },
    };
  },

  transit_coverage(layerData) {
    const busStops = countFeatures(layerData, ["transit-stops"]);
    const railStations = countFeatures(layerData, ["rail-stations"]);
    const weighted = busStops + railStations * 3;
    // log1p map: ~100 weighted stops-equivalent → 100
    const value =
      weighted > 0
        ? Math.min(100, (Math.log1p(weighted) / Math.log1p(100)) * 100)
        : 0;
    return {
      metricId: "transit_coverage",
      value,
      confidence: confFromCount(weighted, 10, 2),
      breakdown: {
        bus_stops: busStops,
        rail_stations: railStations,
        weighted_total: weighted,
      },
    };
  },

  mixed_use_score(layerData) {
    const resArea = sumPolygonAreaM2(layerData, ["buildings-residential"]);
    const comArea = sumPolygonAreaM2(layerData, ["buildings-commercial"]);
    const totalBuild = resArea + comArea;
    const resPct = totalBuild > 0 ? (resArea / totalBuild) * 100 : 0;
    const comPct = totalBuild > 0 ? (comArea / totalBuild) * 100 : 0;
    const balance =
      totalBuild > 0 ? (1 - Math.abs(resPct - comPct) / 100) * 100 : 0;
    return {
      metricId: "mixed_use_score",
      value: balance,
      confidence: totalBuild > 0 ? "high" : "low",
      breakdown: { residential_pct: resPct, commercial_pct: comPct },
    };
  },
};

/**
 * Compute every derived metric for the study area.
 * Order matches DERIVED_METRIC_DEFINITIONS.
 */
export function calculateDerivedMetrics(
  layerData: Map<string, LayerData>,
  areaKm2: number
): DerivedMetricValue[] {
  return DERIVED_METRIC_DEFINITIONS.map((def) => {
    const fn = METRIC_FNS[def.id];
    if (!fn) {
      return {
        metricId: def.id,
        value: 0,
        confidence: "low" as const,
      };
    }
    return fn(layerData, areaKm2);
  });
}

export function getMetricInterpretation(
  value: number,
  metricId: string
): "low" | "medium" | "high" {
  const band = INTERPRETATION_BANDS[metricId];
  if (!band) return "medium";
  if (value < band.low) return "low";
  if (value >= band.high) return "high";
  return "medium";
}

export function getMetricDefinition(
  metricId: string
): DerivedMetricDefinition | undefined {
  return DERIVED_METRIC_DEFINITIONS.find((d) => d.id === metricId);
}
