/**
 * Cityloom geo layer schema.
 *
 * Shared by layerManifest (static catalog), osmFetcher (runtime fetch),
 * and map UI (inspector / legend).
 */

import type { FeatureCollection } from "geojson";

/** Thematic group — aligns loosely with agent domains on the map. */
export type LayerGroup =
  | "infrastructure"
  | "access"
  | "usage"
  | "traffic"
  | "environment"
  | "amenities";

export type GeometryType = "polygon" | "line" | "point";

/** One Overpass-backed layer definition from the catalog. */
export interface LayerConfig {
  id: string;
  name: string;
  group: LayerGroup;
  geometryType: GeometryType;
  /**
   * Overpass QL fragment(s). Multiple selectors may be joined with `|`
   * (pipe outside of quotes); osmFetcher expands them into a union.
   */
  osmQuery: string;
  /** RGB 0–255 for deck.gl / legend swatches. */
  color: [number, number, number];
  description?: string;
  /** When false, skipped by default ingestion (keeps Overpass load low). */
  enabled: boolean;
}

export interface LayerManifest {
  groups: Array<{
    id: LayerGroup;
    name: string;
    color: [number, number, number];
    description?: string;
  }>;
  layers: LayerConfig[];
}

/** Runtime payload for one layer after fetch (+ optional clip). */
export interface LayerData {
  layerId: string;
  features: FeatureCollection;
  clippedFeatures?: FeatureCollection;
  stats?: LayerStats;
}

export interface LayerStats {
  layerId: string;
  featureCount: number;
  coveredArea: number;
  totalLength?: number;
  density?: number;
}
