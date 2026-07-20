// Ingestion orchestrator
// Takes a drawn polygon, fetches OSM data for all enabled layers via osmFetcher,
// and stores the results in the cityStore.

import type { Polygon } from "geojson";
import { layerManifest } from "./geo/layerManifest";
import { fetchMultipleLayers, getBboxFromPolygon } from "./geo/osmFetcher";
import { useCityStore, type SelectedArea } from "./cityStore";
import type { LayerData } from "./geo/types";
import {
  clipFeaturesToPolygon,
  calculateLayerStats,
  calculatePolygonArea,
} from "./geo/geometryUtils";

/**
 * Start ingesting OSM data for a drawn polygon.
 * Fetches **all enabled layers** from the layer manifest (~15) so metrics,
 * context layers, and parcel typing stay fully informed.
 * Returns the area ID so callers can track progress.
 */
export async function ingestPolygon(
  polygon: Polygon
): Promise<string | null> {
  const store = useCityStore.getState();

  // 1. Compute bounding box from polygon (tight buffer — larger pads = more Overpass work)
  const bbox = getBboxFromPolygon(polygon, 0.0008);

  // 2. Add the area to the store (status: "ingesting")
  const areaId = store.addArea(polygon, bbox);
  if (!areaId) return null;

  // 3. Full enabled layer set (buildings, roads, parks, transit, amenities, …)
  const enabledLayers = layerManifest.layers.filter((l) => l.enabled);

  // 4. Fetch OSM data with progress callback (throttled — every tick used to
  // re-render MapRenderer and rebuild deck layers; keep UI responsive without
  // flooding React).
  let lastProgressAt = 0;
  let lastLoaded = -1;
  const onProgress = (_layerId: string, loaded: number, total: number) => {
    const now = Date.now();
    const isDone = loaded >= total;
    if (
      !isDone &&
      loaded === lastLoaded &&
      now - lastProgressAt < 200
    ) {
      return;
    }
    if (!isDone && now - lastProgressAt < 120 && loaded - lastLoaded < 2) {
      return;
    }
    lastProgressAt = now;
    lastLoaded = loaded;
    useCityStore.getState().setAreaProgress(areaId, loaded, total);
  };

  try {
    const results: Map<string, import("geojson").FeatureCollection> =
      await fetchMultipleLayers(enabledLayers, bbox, onProgress);

    // 5. Compute area km² for density calculations
    const areaKm2 = calculatePolygonArea(polygon);

    // 6. For each layer: clip to polygon, compute stats, store
    for (const layer of enabledLayers) {
      const rawFeatures = results.get(layer.id);
      if (!rawFeatures || rawFeatures.features.length === 0) {
        store.updateAreaLayerData(areaId, layer.id, {
          layerId: layer.id,
          features: { type: "FeatureCollection", features: [] },
        });
        continue;
      }

      // Clip features to the polygon boundary
      const clipped = clipFeaturesToPolygon(rawFeatures, polygon, layer.geometryType);

      // Compute stats
      const stats = calculateLayerStats(clipped, layer, areaKm2);

      const layerData: LayerData = {
        layerId: layer.id,
        features: rawFeatures,
        clippedFeatures: clipped,
        stats,
      };

      store.updateAreaLayerData(areaId, layer.id, layerData);
    }

    // 7. Mark area as ready
    useCityStore.getState().setAreaStatus(areaId, "ready");

    return areaId;
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Ingestion failed";
    useCityStore.getState().setAreaStatus(areaId, "error", msg);
    return null;
  }
}

/**
 * Get a summary of what was ingested for a given area.
 */
export function getIngestionSummary(area: SelectedArea): {
  layerCount: number;
  featureCount: number;
  layers: Array<{ id: string; name: string; count: number }>;
} {
  let featureCount = 0;
  const layers: Array<{ id: string; name: string; count: number }> = [];

  for (const [layerId, data] of area.layerData) {
    const count = data.clippedFeatures?.features.length ?? data.features.features.length;
    featureCount += count;
    const manifest = layerManifest.layers.find((l) => l.id === layerId);
    layers.push({
      id: layerId,
      name: manifest?.name ?? layerId,
      count,
    });
  }

  return {
    layerCount: area.layerData.size,
    featureCount,
    layers,
  };
}
