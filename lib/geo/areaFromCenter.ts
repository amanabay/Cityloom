// Shared helpers: center lat/lng → selection polygon + viewport zoom.

import type { Polygon } from "geojson";

/**
 * Default study-area edge length (metres) for quick-picks and coordinate entry.
 * ~2–3 dense urban blocks — enough parcels for negotiation without Overpass timeouts.
 * (Was 700m; dense cities like Berlin/NYC ballooned parcel counts.)
 */
export const DEFAULT_AREA_SIZE_M = 400;

/** Slightly larger option when the user explicitly widens the selection. */
export const LARGE_AREA_SIZE_M = 600;

/**
 * Axis-aligned rectangle centered on lat/lng.
 * Size is approximate metres on both axes (lng corrected by latitude).
 */
export function rectanglePolygonFromCenter(
  lat: number,
  lng: number,
  sizeMeters: number = DEFAULT_AREA_SIZE_M
): Polygon {
  const half = sizeMeters / 2;
  const latDeg = half / 111_320;
  const cosLat = Math.cos((lat * Math.PI) / 180);
  const lngDeg = half / (111_320 * Math.max(0.2, Math.abs(cosLat)));

  return {
    type: "Polygon",
    coordinates: [
      [
        [lng - lngDeg, lat - latDeg],
        [lng + lngDeg, lat - latDeg],
        [lng + lngDeg, lat + latDeg],
        [lng - lngDeg, lat + latDeg],
        [lng - lngDeg, lat - latDeg],
      ],
    ],
  };
}

/** Zoom level that roughly frames a square of the given size. */
export function zoomForAreaSize(sizeMeters: number): number {
  if (sizeMeters <= 350) return 17;
  if (sizeMeters <= 450) return 16.5;
  if (sizeMeters <= 600) return 16;
  if (sizeMeters <= 900) return 15.5;
  return 14.5;
}

export interface ParsedCoordinates {
  lat: number;
  lng: number;
}

/**
 * Parse free-text coordinates.
 * Accepts: "35.658, 139.701" | "35.658 139.701" | "lat 35.658 lon 139.701"
 * Order is lat, lng (geographic convention).
 */
export function parseCoordinates(input: string): ParsedCoordinates | null {
  const s = input.trim();
  if (!s) return null;

  // Explicit labels
  const labeled = s.match(
    /lat(?:itude)?\s*[:=]?\s*(-?\d+(?:\.\d+)?)\s*[,;\s]+lon(?:g(?:itude)?)?\s*[:=]?\s*(-?\d+(?:\.\d+)?)/i
  );
  if (labeled) {
    const lat = Number(labeled[1]);
    const lng = Number(labeled[2]);
    if (isValidLatLng(lat, lng)) return { lat, lng };
  }

  // Bare pair: lat, lng or lat lng
  const bare = s.match(
    /^(-?\d{1,3}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/
  );
  if (bare) {
    const a = Number(bare[1]);
    const b = Number(bare[2]);
    // Prefer lat,lng if both valid that way
    if (isValidLatLng(a, b)) return { lat: a, lng: b };
    // Some users paste lng,lat (e.g. GeoJSON order) when |lng|>90
    if (Math.abs(a) > 90 && Math.abs(b) <= 90 && isValidLatLng(b, a)) {
      return { lat: b, lng: a };
    }
  }

  return null;
}

function isValidLatLng(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}
