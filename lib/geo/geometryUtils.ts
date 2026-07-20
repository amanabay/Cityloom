/**
 * Cityloom geometry helpers — clipping, bbox math, and layer statistics.
 * Built on turf.js named imports for reliable tree-shaking under Next.js.
 */

import {
  area as turfArea,
  bbox as turfBbox,
  booleanIntersects as turfBooleanIntersects,
  booleanPointInPolygon as turfBooleanPointInPolygon,
  booleanWithin as turfBooleanWithin,
  centroid as turfCentroid,
  feature as turfFeature,
  featureCollection as turfFeatureCollection,
  intersect as turfIntersect,
  length as turfLength,
  lineSplit as turfLineSplit,
  simplify as turfSimplify,
} from "@turf/turf";
import type {
  FeatureCollection,
  Feature,
  Polygon,
  MultiPolygon,
  LineString,
  Point,
  BBox,
} from "geojson";
import type { LayerConfig, LayerStats } from "./types";

type ClipGeomKind = "polygon" | "line" | "point";
type LonLatBbox = [number, number, number, number];
type PolyLike = Polygon | MultiPolygon;

// ── Clipping ───────────────────────────────────────────────────────────────

/**
 * Keep only the portion of each feature that lies inside `clipPolygon`.
 * Features that miss the boundary entirely are dropped.
 */
export function clipFeaturesToPolygon(
  features: FeatureCollection,
  clipPolygon: PolyLike,
  geometryType: ClipGeomKind
): FeatureCollection {
  const clip = turfFeature(clipPolygon);
  const kept: Feature[] = [];

  for (const feature of features.features) {
    try {
      const piece = clipOneFeature(feature, clip, geometryType);
      if (piece) kept.push(piece);
    } catch (err) {
      console.warn("[geometry] clip skipped feature:", err);
    }
  }

  return { type: "FeatureCollection", features: kept };
}

function clipOneFeature(
  feature: Feature,
  clip: Feature<PolyLike>,
  kind: ClipGeomKind
): Feature | null {
  if (!feature.geometry) return null;

  if (kind === "point") {
    const pt = feature as Feature<Point>;
    return turfBooleanPointInPolygon(pt, clip) ? feature : null;
  }

  if (kind === "polygon") {
    const poly = feature as Feature<PolyLike>;
    const hit = turfIntersect(
      turfFeatureCollection([poly, clip as Feature<Polygon>])
    );
    return hit ? { ...feature, geometry: hit.geometry } : null;
  }

  // line
  const line = feature as Feature<LineString>;
  if (!turfBooleanIntersects(line, clip)) return null;

  const split = turfLineSplit(line, clip);
  if (split.features.length === 0) {
    return turfBooleanWithin(line, clip) ? feature : null;
  }

  const inside = split.features.filter((seg) =>
    turfBooleanWithin(turfCentroid(seg), clip)
  );
  if (inside.length === 0) {
    return turfBooleanWithin(turfCentroid(line), clip) ? feature : null;
  }
  if (inside.length === 1) {
    return { ...feature, geometry: inside[0].geometry };
  }
  return {
    ...feature,
    geometry: {
      type: "MultiLineString",
      coordinates: inside.map((s) => s.geometry.coordinates),
    },
  };
}

// ── Layer statistics ───────────────────────────────────────────────────────

/** Count / density / length / footprint stats for one ingested layer. */
export function calculateLayerStats(
  features: FeatureCollection,
  layer: LayerConfig,
  polygonAreaKm2: number
): LayerStats {
  const stats: LayerStats = {
    layerId: layer.id,
    featureCount: features.features.length,
    coveredArea: 0,
  };

  if (polygonAreaKm2 > 0) {
    stats.density = features.features.length / polygonAreaKm2;
  }

  if (layer.geometryType === "line") {
    stats.totalLength = sumSafe(features.features, (f) =>
      turfLength(f as Feature<LineString>, { units: "meters" })
    );
  }

  if (layer.geometryType === "polygon") {
    stats.coveredArea = sumSafe(features.features, (f) =>
      turfArea(f as Feature<Polygon>)
    );
  }

  return stats;
}

function sumSafe(
  features: Feature[],
  measure: (f: Feature) => number
): number {
  let total = 0;
  for (const f of features) {
    try {
      total += measure(f);
    } catch {
      /* skip bad geometry */
    }
  }
  return total;
}

// ── Polygon measures ───────────────────────────────────────────────────────

/** Area of a polygon in square kilometres. */
export function calculatePolygonArea(polygon: PolyLike): number {
  return turfArea(turfFeature(polygon)) / 1_000_000;
}

/** Centroid as [lon, lat]. */
export function getPolygonCentroid(polygon: PolyLike): [number, number] {
  const c = turfCentroid(turfFeature(polygon));
  return c.geometry.coordinates as [number, number];
}

/** Axis-aligned bbox [minLon, minLat, maxLon, maxLat]. */
export function getPolygonBbox(polygon: PolyLike): LonLatBbox {
  return turfBbox(turfFeature(polygon)) as LonLatBbox;
}

// ── Bounding boxes ─────────────────────────────────────────────────────────

/** Build a bbox from an arbitrary list of [lon, lat] vertices. */
export function createBbox(coordinates: [number, number][]): LonLatBbox {
  let minLon = Infinity;
  let minLat = Infinity;
  let maxLon = -Infinity;
  let maxLat = -Infinity;

  for (const [lon, lat] of coordinates) {
    if (lon < minLon) minLon = lon;
    if (lat < minLat) minLat = lat;
    if (lon > maxLon) maxLon = lon;
    if (lat > maxLat) maxLat = lat;
  }

  return [minLon, minLat, maxLon, maxLat];
}

/** Expand a bbox by a fraction of its width/height on each side. */
export function expandBbox(
  bbox: LonLatBbox,
  marginPercent: number = 0.1
): LonLatBbox {
  const [minLng, minLat, maxLng, maxLat] = bbox;
  const padLng = (maxLng - minLng) * marginPercent;
  const padLat = (maxLat - minLat) * marginPercent;
  return [minLng - padLng, minLat - padLat, maxLng + padLng, maxLat + padLat];
}

/** True when every corner of `inner` sits inside `outer`. */
export function isBboxWithin(inner: LonLatBbox, outer: LonLatBbox): boolean {
  return (
    inner[0] >= outer[0] &&
    inner[1] >= outer[1] &&
    inner[2] <= outer[2] &&
    inner[3] <= outer[3]
  );
}

// ── Simplification ─────────────────────────────────────────────────────────

/** Douglas–Peucker simplify every feature; invalids pass through unchanged. */
export function simplifyFeatures(
  features: FeatureCollection,
  tolerance: number = 0.00001
): FeatureCollection {
  return {
    type: "FeatureCollection",
    features: features.features.map((feature) => {
      try {
        return turfSimplify(feature, { tolerance, highQuality: true });
      } catch {
        return feature;
      }
    }),
  };
}

/** @internal re-export for callers that need raw turf BBox typing */
export type { BBox };
