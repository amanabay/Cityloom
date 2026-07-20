"use client";

// Conflict Heatmap — deck.gl overlay of contestedness intensity per parcel.
//
// Color ramp (token-aligned, cool → hot):
//   low  — blueprint ink / steel blue (predictive contestedness)
//   mid  — amber accent (contention heating up)
//   high — redline (active multi-agent conflicts)
//
// Data sources (merged by buildConflictIntensityMap):
//   1. Predictive contestedness from lib/geo/contestedness.ts
//   2. Accumulated conflict hits across negotiation rounds
//   3. Multi-agent proposal contention counts
//
// Rendered as a flat GeoJsonLayer under volumetric conflict blends so the
// heatmap is the "where" and the blend layers are the "who".

import { useMemo } from "react";
import { GeoJsonLayer } from "@deck.gl/layers";
import type { Feature, Polygon } from "geojson";
import type { Parcel } from "@/lib/all_types";

// Token RGB — see components/map/constants.ts / globals.css
const BLUEPRINT: [number, number, number] = [58, 96, 136];
const AMBER: [number, number, number] = [214, 162, 76];
const REDLINE: [number, number, number] = [193, 67, 43];

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpRgb(
  a: [number, number, number],
  b: [number, number, number],
  t: number
): [number, number, number] {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

/**
 * Map intensity 0–1 onto the cool→hot ramp.
 * Alpha is aggressive so hotspots read clearly over the base parcel layer.
 */
export function intensityToColor(
  intensity: number
): [number, number, number, number] {
  const t = Math.max(0, Math.min(1, intensity));
  // Boost mid/high so contested parcels pop
  const boosted = Math.pow(t, 0.75);
  let rgb: [number, number, number];
  if (boosted < 0.45) {
    rgb = lerpRgb(BLUEPRINT, AMBER, boosted / 0.45);
  } else {
    rgb = lerpRgb(AMBER, REDLINE, (boosted - 0.45) / 0.55);
  }
  // Higher floor alpha so even moderate hotspots are obvious
  const alpha = Math.round(110 + boosted * 145);
  return [Math.round(rgb[0]), Math.round(rgb[1]), Math.round(rgb[2]), alpha];
}

export interface HeatmapFeatureProps {
  id: string;
  intensity: number;
  conflict_count: number;
  kind?: string;
  label?: string;
}

/**
 * Build a deck.gl GeoJsonLayer for the conflict heatmap.
 * Pure factory — the React hook wraps this with useMemo.
 */
export function createConflictHeatmapLayer(
  parcels: Parcel[],
  intensityByParcel: Map<string, number>,
  conflictHits: Map<string, number> = new Map(),
  layerId = "conflict-heatmap"
): GeoJsonLayer | null {
  if (parcels.length === 0 || intensityByParcel.size === 0) return null;

  const features: Feature<Polygon, HeatmapFeatureProps>[] = [];
  for (const p of parcels) {
    const intensity = intensityByParcel.get(p.id);
    if (intensity === undefined || intensity < 0.04) continue;
    features.push({
      type: "Feature",
      geometry: p.geometry,
      properties: {
        id: p.id,
        intensity,
        conflict_count: conflictHits.get(p.id) ?? 0,
        kind: "heatmap_hotspot",
        label:
          intensity >= 0.7
            ? "High contestedness hotspot"
            : intensity >= 0.4
              ? "Moderate contestedness"
              : "Low contestedness",
      },
    });
  }

  if (features.length === 0) return null;

  // Stable key for updateTriggers so deck.gl re-paints when intensities change
  const intensityKey = [...intensityByParcel.entries()]
    .map(([id, v]) => `${id}:${v.toFixed(2)}`)
    .join("|");

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return new GeoJsonLayer({
    id: layerId,
    data: {
      type: "FeatureCollection",
      features,
    },
    pickable: true,
    autoHighlight: true,
    highlightColor: [255, 220, 120, 120],
    extruded: true,
    getElevation: (d: { properties?: HeatmapFeatureProps }) =>
      4 + (d.properties?.intensity ?? 0) * 28,
    filled: true,
    stroked: true,
    getFillColor: (d: { properties?: HeatmapFeatureProps }) =>
      intensityToColor(d.properties?.intensity ?? 0),
    getLineColor: (d: { properties?: HeatmapFeatureProps }) => {
      const c = intensityToColor(d.properties?.intensity ?? 0);
      // Strong outline so hot parcels read at small zoom
      return [c[0], c[1], c[2], 255];
    },
    getLineWidth: (d: { properties?: HeatmapFeatureProps }) =>
      (d.properties?.intensity ?? 0) > 0.55 ? 3.5 : 2,
    lineWidthUnits: "pixels",
    lineWidthMinPixels: 1.5,
    updateTriggers: {
      getFillColor: intensityKey,
      getLineColor: intensityKey,
      getLineWidth: intensityKey,
      getElevation: intensityKey,
    },
  } as any);
}

/**
 * React hook — memoizes the heatmap layer against parcel + intensity inputs.
 */
export function useConflictHeatmapLayer(
  parcels: Parcel[] | undefined,
  intensityByParcel: Map<string, number>,
  conflictHits: Map<string, number> = new Map(),
  visible = true
) {
  return useMemo(() => {
    if (!visible || !parcels || parcels.length === 0) return [];
    const layer = createConflictHeatmapLayer(
      parcels,
      intensityByParcel,
      conflictHits
    );
    return layer ? [layer] : [];
  }, [parcels, intensityByParcel, conflictHits, visible]);
}
