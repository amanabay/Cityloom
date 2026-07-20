// Builds deck.gl layers from ingested OSM data once an area is ready.
// While status is "ingesting", returns [] so intermediate progress ticks
// do not rebuild layers every batch — then paints once on ready.
//
// All geometries are sanitized before layer construction: invalid OSM rings
// (non-finite coords, open rings, zero-length paths) otherwise crash deck.gl
// with "assertion failed" during SolidPolygonLayer / PathLayer init.

"use client";

import { useMemo } from "react";
import { GeoJsonLayer, PathLayer, ScatterplotLayer } from "@deck.gl/layers";
import type { Point, FeatureCollection } from "geojson";
import { useCityStore } from "@/lib/cityStore";
import { getLayerById } from "@/lib/geo/layerManifest";
import {
  sanitizeLayerFeatures,
  safeElevation,
} from "@/lib/geo/sanitizeGeometry";

function getBuildingHeight(props: Record<string, unknown>): number {
  if (props.height != null) {
    const h = parseFloat(String(props.height));
    if (Number.isFinite(h) && h > 0) return h;
  }
  const levelsRaw = props["building:levels"] ?? props.levels;
  if (levelsRaw != null) {
    const levels = parseInt(String(levelsRaw), 10);
    if (Number.isFinite(levels) && levels > 0) return levels * 3.5;
  }
  return 8;
}

function toRgba(
  color: [number, number, number],
  alpha = 200
): [number, number, number, number] {
  return [color[0], color[1], color[2], Math.max(0, Math.min(255, alpha))];
}

export function useIngestedLayers(
  areaId: string | null,
  opts?: {
    /** Skip building extrusions when session parcels already cover them. */
    skipBuildings?: boolean;
  }
): import("@deck.gl/core").Layer[] {
  const hiddenLayerIds = useCityStore((s) => s.hiddenLayerIds);
  const skipBuildings = opts?.skipBuildings ?? false;

  // Subscribe to the whole active area so status + layerData both invalidate
  // when ingest finishes (Map is replaced each update).
  const area = useCityStore((s) =>
    areaId ? (s.areas.find((a) => a.id === areaId) ?? null) : null
  );

  return useMemo(() => {
    if (!area || area.status !== "ready") return [];
    if (!area.layerData || area.layerData.size === 0) return [];

    const layers: import("@deck.gl/core").Layer[] = [];

    for (const [layerId, data] of area.layerData.entries()) {
      if (hiddenLayerIds.includes(layerId)) continue;
      if (skipBuildings && layerId.startsWith("buildings-")) continue;

      const config = getLayerById(layerId);
      if (!config) continue;

      const raw: FeatureCollection | undefined =
        data.clippedFeatures ?? data.features;
      if (!raw?.features?.length) continue;

      const color = config.color;
      const geomType = config.geometryType;
      const features = sanitizeLayerFeatures(raw, geomType);
      if (!features.features.length) continue;

      if (geomType === "polygon") {
        if (layerId.startsWith("buildings-")) {
          const edge =
            layerId === "buildings-residential"
              ? ([255, 210, 170, 160] as [number, number, number, number])
              : layerId === "buildings-commercial"
                ? ([140, 200, 255, 180] as [number, number, number, number])
                : layerId === "buildings-industrial"
                  ? ([200, 150, 255, 180] as [number, number, number, number])
                  : ([200, 210, 220, 140] as [number, number, number, number]);
          layers.push(
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            new GeoJsonLayer({
              id: `ingested-${layerId}`,
              data: features,
              filled: true,
              stroked: true,
              extruded: true,
              wireframe: false,
              getFillColor: toRgba(color, 205),
              getLineColor: edge,
              getLineWidth: 1.2,
              lineWidthUnits: "pixels",
              getElevation: (f: { properties?: Record<string, unknown> }) =>
                safeElevation(getBuildingHeight(f.properties ?? {}), 8),
              pickable: true,
              autoHighlight: true,
              highlightColor: [255, 255, 255, 70],
            } as any)
          );
        } else {
          const alpha =
            layerId === "parks" ? 175 : layerId === "water" ? 190 : 155;
          layers.push(
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            new GeoJsonLayer({
              id: `ingested-${layerId}`,
              data: features,
              filled: true,
              stroked: true,
              extruded: layerId === "parking",
              wireframe: false,
              getElevation: layerId === "parking" ? 3 : 0,
              getFillColor: toRgba(color, alpha),
              getLineColor: toRgba(color, 255),
              getLineWidth:
                layerId === "parks" || layerId === "water" ? 2 : 1.25,
              lineWidthUnits: "pixels",
              pickable: true,
              autoHighlight: true,
              highlightColor: [255, 255, 255, 70],
            } as any)
          );
        }
      } else if (geomType === "line") {
        const pathData: Array<{
          path: number[][];
          properties: Record<string, unknown> | null;
        }> = [];

        for (const f of features.features) {
          if (!f.geometry) continue;
          if (f.geometry.type === "LineString") {
            pathData.push({
              path: f.geometry.coordinates as number[][],
              properties: f.properties ?? null,
            });
          } else if (f.geometry.type === "MultiLineString") {
            for (const coords of f.geometry.coordinates) {
              pathData.push({
                path: coords as number[][],
                properties: f.properties ?? null,
              });
            }
          }
        }

        if (pathData.length > 0) {
          const lineWidth =
            layerId === "roads-primary"
              ? 4.5
              : layerId === "roads-residential"
                ? 2.2
                : layerId === "rail-lines"
                  ? 3.5
                  : layerId === "bike-lanes"
                    ? 2.5
                    : 1.5;
          layers.push(
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            new PathLayer({
              id: `ingested-${layerId}`,
              data: pathData,
              getPath: (d: { path: number[][] }) => d.path,
              getColor: toRgba(color, 235),
              getWidth: lineWidth,
              widthUnits: "pixels",
              widthMinPixels: 1.5,
              capRounded: true,
              pickable: false,
            } as any)
          );
        }
      } else if (geomType === "point") {
        const pointData = features.features
          .filter((f) => f.geometry?.type === "Point")
          .map((f) => ({
            position: (f.geometry as Point).coordinates as [number, number],
            properties: f.properties,
          }));

        if (pointData.length > 0) {
          const radius =
            layerId === "trees"
              ? 3.5
              : layerId === "traffic-signals"
                ? 5
                : layerId === "transit-stops"
                  ? 6
                  : 4.5;
          layers.push(
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            new ScatterplotLayer({
              id: `ingested-${layerId}`,
              data: pointData,
              getPosition: (d: { position: [number, number] }) => d.position,
              getFillColor: toRgba(color, 235),
              getLineColor: [255, 255, 255, 120],
              getRadius: radius,
              radiusUnits: "pixels",
              radiusMinPixels: 2.5,
              stroked: true,
              lineWidthMinPixels: 1,
              pickable: false,
            } as any)
          );
        }
      }
    }

    return layers;
  }, [area, hiddenLayerIds, skipBuildings]);
}
