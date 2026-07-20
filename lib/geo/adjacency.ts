// Parcel adjacency graph — turf.js touches/intersects, built once at ingestion.
// Uses turf.js with a uniform spatial grid so candidate pairs are O(n · k)
// instead of O(n²) full scans. Computed once at ingestion time.

import {
  booleanIntersects as turfBooleanIntersects,
  buffer as turfBuffer,
  bbox as turfBbox,
} from "@turf/turf";
import type { Feature, Polygon as GeoPolygon } from "geojson";
import type { GeoJSON } from "geojson";

const ADJACENCY_BUFFER_METERS = 1; // 1m buffer for "touching" detection

/** Degrees per ~cell; ~0.001° ≈ 100m at mid-latitudes — good for city blocks. */
const DEFAULT_CELL_DEG = 0.0015;

function cellKey(ix: number, iy: number): string {
  return `${ix},${iy}`;
}

/**
 * Uniform grid index over polygon bboxes. Each parcel is registered in every
 * cell its bbox touches; adjacency candidates are only pairs that share a cell.
 */
function buildGridIndex(
  bboxes: Array<[number, number, number, number]>,
  cellDeg: number
): Map<string, number[]> {
  const grid = new Map<string, number[]>();
  for (let i = 0; i < bboxes.length; i++) {
    const [minX, minY, maxX, maxY] = bboxes[i];
    const x0 = Math.floor(minX / cellDeg);
    const x1 = Math.floor(maxX / cellDeg);
    const y0 = Math.floor(minY / cellDeg);
    const y1 = Math.floor(maxY / cellDeg);
    for (let ix = x0; ix <= x1; ix++) {
      for (let iy = y0; iy <= y1; iy++) {
        const k = cellKey(ix, iy);
        const bucket = grid.get(k);
        if (bucket) bucket.push(i);
        else grid.set(k, [i]);
      }
    }
  }
  return grid;
}

function bboxesOverlap(
  a: [number, number, number, number],
  b: [number, number, number, number]
): boolean {
  return !(a[2] < b[0] || b[2] < a[0] || a[3] < b[1] || b[3] < a[1]);
}

/**
 * Build an adjacency graph for a list of parcel geometries.
 * Two parcels are adjacent if their polygons touch or intersect within
 * a small buffer distance.
 *
 * @returns Record<parcelId, neighboringParcelId[]>
 */
export function buildAdjacencyGraph(
  parcels: { id: string; geometry: GeoJSON.Polygon }[],
  options?: { cellDegrees?: number }
): Record<string, string[]> {
  const graph: Record<string, string[]> = {};
  const n = parcels.length;
  const ids = parcels.map((p) => p.id);

  for (let i = 0; i < n; i++) {
    graph[ids[i]] = [];
  }

  if (n === 0) return graph;

  // Small areas: plain O(n²) is fine and simpler
  const cellDeg = options?.cellDegrees ?? DEFAULT_CELL_DEG;
  const useGrid = n > 40;

  // Pre-buffer geometries for efficient intersection checks
  const buffered: Array<Feature<GeoPolygon> | null> = parcels.map((p) => {
    try {
      return turfBuffer(p.geometry, ADJACENCY_BUFFER_METERS, {
        units: "meters",
      }) as Feature<GeoPolygon>;
    } catch {
      return null;
    }
  });

  const bboxes: Array<[number, number, number, number]> = buffered.map((f, i) => {
    try {
      if (f) return turfBbox(f) as [number, number, number, number];
      return turfBbox(parcels[i].geometry) as [number, number, number, number];
    } catch {
      return [0, 0, 0, 0];
    }
  });

  const tryPair = (i: number, j: number) => {
    if (!bboxesOverlap(bboxes[i], bboxes[j])) return;
    const bi = buffered[i];
    const bj = buffered[j];
    if (!bi || !bj) return;
    if (turfBooleanIntersects(bi, bj)) {
      graph[ids[i]].push(ids[j]);
      graph[ids[j]].push(ids[i]);
    }
  };

  if (!useGrid) {
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) tryPair(i, j);
    }
    return graph;
  }

  // Grid: only test unique pairs that co-occupy at least one cell
  const grid = buildGridIndex(bboxes, cellDeg);
  const seen = new Set<string>();

  for (const indices of grid.values()) {
    for (let a = 0; a < indices.length; a++) {
      for (let b = a + 1; b < indices.length; b++) {
        const i = indices[a];
        const j = indices[b];
        const lo = Math.min(i, j);
        const hi = Math.max(i, j);
        const key = `${lo}:${hi}`;
        if (seen.has(key)) continue;
        seen.add(key);
        tryPair(lo, hi);
      }
    }
  }

  return graph;
}

/**
 * Get all parcels adjacent to a given parcel from the precomputed graph.
 */
export function getAdjacentParcels(
  parcelId: string,
  graph: Record<string, string[]>
): string[] {
  return graph[parcelId] ?? [];
}

/**
 * Check if two parcels are adjacent in the precomputed graph.
 */
export function areAdjacent(
  idA: string,
  idB: string,
  graph: Record<string, string[]>
): boolean {
  return (graph[idA] ?? []).includes(idB);
}
