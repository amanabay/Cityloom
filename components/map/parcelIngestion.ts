import type { SelectedArea } from "@/lib/cityStore";
import type { Parcel, ParcelType } from "@/lib/all_types";
import type { MultiPolygon, Polygon } from "geojson";
import {
  classifyBuildingsFromLayers,
  type ClassificationStats,
} from "@/lib/geo/buildingClassification";

/**
 * Shared parcel ingestion helper.
 *
 * Used by BOTH handleSubmitPrompt (produces the parcels array sent to the
 * server) AND sseParcelsById (builds the Map the SSE event handler joins
 * against for live overlays). Keeping a single implementation guarantees
 * parcel IDs are identical in both contexts.
 *
 * Classification: direct building=* / layer match when possible; otherwise
 * POI-in-footprint join and landuse fallback (see buildingClassification.ts).
 */

export const BUILDING_LAYERS = [
  "buildings-residential",
  "buildings-commercial",
  "buildings-industrial",
  "buildings-other",
] as const;

export type BuildingLayer = (typeof BUILDING_LAYERS)[number];

export interface IngestBuildingsResult {
  parcels: Parcel[];
  classificationStats: ClassificationStats;
}

/**
 * Build Parcel[] from ingested building layers with enrichment.
 */
export function ingestBuildingsFromArea(area: SelectedArea): Parcel[] {
  return ingestBuildingsFromAreaDetailed(area).parcels;
}

export function ingestBuildingsFromAreaDetailed(
  area: SelectedArea
): IngestBuildingsResult {
  const raw: Array<{
    geometry: Polygon | MultiPolygon;
    tags: Record<string, string>;
    layerHint: string;
    osmKey: string | null;
    centroid: [number, number];
  }> = [];
  const seenOsmIds = new Set<string>();

  for (const layerId of BUILDING_LAYERS) {
    const clippedFeatures =
      area.layerData.get(layerId)?.clippedFeatures?.features;
    if (!clippedFeatures || clippedFeatures.length === 0) continue;
    for (const feat of clippedFeatures) {
      if (
        feat.geometry.type !== "Polygon" &&
        feat.geometry.type !== "MultiPolygon"
      )
        continue;
      const osmKey =
        feat.id != null
          ? String(feat.id)
          : feat.properties &&
              typeof (feat.properties as { id?: unknown }).id !== "undefined"
            ? String((feat.properties as { id: unknown }).id)
            : null;
      if (osmKey && seenOsmIds.has(osmKey)) continue;
      if (osmKey) seenOsmIds.add(osmKey);

      const coords =
        feat.geometry.type === "Polygon"
          ? feat.geometry.coordinates[0]
          : feat.geometry.coordinates[0][0];
      let sumLng = 0,
        sumLat = 0;
      for (const c of coords) {
        sumLng += c[0];
        sumLat += c[1];
      }
      const centroid: [number, number] = [
        sumLng / coords.length,
        sumLat / coords.length,
      ];
      const tags = (feat.properties as Record<string, string>) ?? {};
      raw.push({
        geometry: feat.geometry as Polygon | MultiPolygon,
        tags,
        layerHint: layerId,
        osmKey,
        centroid,
      });
    }
  }

  const { results, stats } = classifyBuildingsFromLayers(
    raw.map((r) => ({
      geometry: r.geometry,
      tags: r.tags,
      layerHint: r.layerHint,
    })),
    area.layerData
  );

  const parcels: Parcel[] = raw.map((r, i) => {
    const c = results[i];
    const type: ParcelType = c?.type ?? "civic";
    const height =
      Number(r.tags.height) ||
      (Number(r.tags["building:levels"]) || 0) * 3.5 ||
      10;
    return {
      id: `${r.layerHint}-${r.osmKey ?? i}`,
      geometry: r.geometry as Polygon,
      centroid: r.centroid,
      type,
      owner: null,
      height,
      locked: false,
      osm_tags: {
        ...r.tags,
        cityloom_class_source: c?.source ?? "other_default",
        cityloom_class_evidence: c?.evidence ?? "",
      },
      classification_source: c?.source ?? "other_default",
      classification_inferred: c?.inferred ?? true,
    };
  });

  return { parcels, classificationStats: stats };
}
