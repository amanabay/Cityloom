/**
 * Sanitize GeoJSON for deck.gl.
 *
 * Invalid / non-finite coordinates crash web-mercator projection during
 * SolidPolygonLayer / PathLayer / ScatterplotLayer init ("assertion failed").
 */

import type {
  Feature,
  FeatureCollection,
  Geometry,
  LineString,
  MultiLineString,
  MultiPolygon,
  Point,
  Polygon,
  Position,
} from "geojson";

function isFinitePos(p: unknown): p is Position {
  return (
    Array.isArray(p) &&
    p.length >= 2 &&
    Number.isFinite(Number(p[0])) &&
    Number.isFinite(Number(p[1])) &&
    (p[2] === undefined || Number.isFinite(Number(p[2])))
  );
}

function cleanPos(p: Position): Position {
  const out: Position = [Number(p[0]), Number(p[1])];
  if (p[2] != null && Number.isFinite(Number(p[2]))) {
    out.push(Number(p[2]));
  }
  return out;
}

function sanitizeRing(ring: unknown): Position[] | null {
  if (!Array.isArray(ring) || ring.length < 3) return null;
  const out: Position[] = [];
  for (const pt of ring) {
    if (!isFinitePos(pt)) continue;
    out.push(cleanPos(pt));
  }
  if (out.length < 3) return null;
  const first = out[0];
  const last = out[out.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    out.push(cleanPos(first));
  }
  // Closed ring needs ≥4 positions (3 unique + close)
  if (out.length < 4) return null;
  return out;
}

function sanitizeLineCoords(coords: unknown): Position[] | null {
  if (!Array.isArray(coords) || coords.length < 2) return null;
  const out: Position[] = [];
  for (const pt of coords) {
    if (!isFinitePos(pt)) continue;
    // Drop consecutive duplicates (zero-length segments assert in PathLayer)
    const c = cleanPos(pt);
    const prev = out[out.length - 1];
    if (prev && prev[0] === c[0] && prev[1] === c[1]) continue;
    out.push(c);
  }
  return out.length >= 2 ? out : null;
}

/** Normalize Polygon / MultiPolygon to a valid Polygon (largest outer ring). */
export function sanitizePolygonGeometry(geometry: unknown): Polygon | null {
  if (!geometry || typeof geometry !== "object") return null;
  const g = geometry as { type?: string; coordinates?: unknown };

  if (g.type === "Polygon" && Array.isArray(g.coordinates)) {
    const rings: Position[][] = [];
    for (const ring of g.coordinates) {
      const s = sanitizeRing(ring);
      if (s) rings.push(s);
    }
    if (rings.length === 0) return null;
    return { type: "Polygon", coordinates: rings };
  }

  if (g.type === "MultiPolygon" && Array.isArray(g.coordinates)) {
    let best: Position[][] | null = null;
    let bestLen = 0;
    for (const poly of g.coordinates as unknown[]) {
      if (!Array.isArray(poly)) continue;
      const rings: Position[][] = [];
      for (const ring of poly) {
        const s = sanitizeRing(ring);
        if (s) rings.push(s);
      }
      if (rings.length > 0 && rings[0].length > bestLen) {
        best = rings;
        bestLen = rings[0].length;
      }
    }
    if (!best) return null;
    return { type: "Polygon", coordinates: best };
  }

  return null;
}

export function sanitizeLineGeometry(
  geometry: unknown
): LineString | MultiLineString | null {
  if (!geometry || typeof geometry !== "object") return null;
  const g = geometry as { type?: string; coordinates?: unknown };

  if (g.type === "LineString") {
    const coords = sanitizeLineCoords(g.coordinates);
    return coords ? { type: "LineString", coordinates: coords } : null;
  }

  if (g.type === "MultiLineString" && Array.isArray(g.coordinates)) {
    const lines: Position[][] = [];
    for (const line of g.coordinates) {
      const s = sanitizeLineCoords(line);
      if (s) lines.push(s);
    }
    if (lines.length === 0) return null;
    if (lines.length === 1) {
      return { type: "LineString", coordinates: lines[0] };
    }
    return { type: "MultiLineString", coordinates: lines };
  }

  return null;
}

export function sanitizePointGeometry(geometry: unknown): Point | null {
  if (!geometry || typeof geometry !== "object") return null;
  const g = geometry as { type?: string; coordinates?: unknown };
  if (g.type !== "Point" || !isFinitePos(g.coordinates)) return null;
  return { type: "Point", coordinates: cleanPos(g.coordinates) };
}

export function isValidPolygonGeometry(geometry: unknown): boolean {
  return sanitizePolygonGeometry(geometry) != null;
}

export function sanitizeFeatureCollection(
  features: Array<{
    type?: string;
    geometry?: unknown;
    properties?: Record<string, unknown>;
  }>
): FeatureCollection<Polygon> {
  const out: Feature<Polygon>[] = [];
  for (const f of features) {
    const geom = sanitizePolygonGeometry(f.geometry);
    if (!geom) continue;
    out.push({
      type: "Feature",
      geometry: geom,
      properties: f.properties ?? {},
    });
  }
  return { type: "FeatureCollection", features: out };
}

/**
 * Sanitize a FeatureCollection for deck.gl by geometry kind.
 * Drops features that cannot be projected safely.
 */
export function sanitizeLayerFeatures(
  fc: FeatureCollection | undefined | null,
  kind: "polygon" | "line" | "point"
): FeatureCollection {
  if (!fc?.features?.length) {
    return { type: "FeatureCollection", features: [] };
  }

  const features: Feature[] = [];
  for (const f of fc.features) {
    if (!f?.geometry) continue;
    let geom: Geometry | null = null;
    if (kind === "polygon") {
      geom = sanitizePolygonGeometry(f.geometry);
    } else if (kind === "line") {
      geom = sanitizeLineGeometry(f.geometry);
    } else {
      geom = sanitizePointGeometry(f.geometry);
    }
    if (!geom) continue;
    features.push({
      type: "Feature",
      id: f.id,
      properties: f.properties ?? {},
      geometry: geom,
    });
  }
  return { type: "FeatureCollection", features };
}

/** Finite elevation for extruded layers (NaN/Infinity crash projectors). */
export function safeElevation(value: unknown, fallback = 2): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, n);
}
