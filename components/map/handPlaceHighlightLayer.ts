// Highlight all parcels while rezone/hand-place mode is active so the
// user knows every building is clickable (including plan overrides).

import { GeoJsonLayer } from "@deck.gl/layers";
import type { Parcel } from "@/lib/all_types";

/**
 * Pulsing outline over every parcel during hand-place / rezone mode.
 */
export function buildHandPlaceHighlightLayer(
  parcels: Parcel[] | undefined,
  active: boolean,
  pulseT: number
): GeoJsonLayer | null {
  if (!active || !parcels || parcels.length === 0) return null;

  const features = parcels
    .filter((p) => p.geometry != null)
    .map((p) => ({
      type: "Feature" as const,
      geometry: p.geometry,
      properties: {
        id: p.id,
        locked: p.locked,
        type: p.type,
      },
    }));

  if (features.length === 0) return null;

  // Pulse alpha 0.35–0.9
  const a = Math.round(90 + 140 * (0.5 + 0.5 * Math.sin(pulseT * Math.PI * 2)));

  return new GeoJsonLayer({
    id: "hand-place-highlight",
    data: { type: "FeatureCollection", features },
    pickable: true,
    filled: true,
    stroked: true,
    extruded: false,
    getFillColor: (d: { properties: { locked: boolean } }) =>
      d.properties.locked
        ? ([214, 162, 76, Math.round(a * 0.35)] as [
            number,
            number,
            number,
            number,
          ])
        : ([76, 122, 94, Math.round(a * 0.45)] as [
            number,
            number,
            number,
            number,
          ]),
    getLineColor: (d: { properties: { locked: boolean } }) =>
      d.properties.locked
        ? ([214, 162, 76, a] as [number, number, number, number])
        : ([76, 122, 94, a] as [number, number, number, number]),
    getLineWidth: 2.5,
    lineWidthUnits: "pixels",
    lineWidthMinPixels: 2,
    updateTriggers: {
      getFillColor: [pulseT, active],
      getLineColor: [pulseT, active],
    },
  });
}
