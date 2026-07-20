import { GeoJsonLayer } from "@deck.gl/layers";
import type { SelectedArea } from "@/lib/cityStore";
import { sanitizePolygonGeometry } from "@/lib/geo/sanitizeGeometry";

/**
 * Area overlay: semi-transparent fill for ingested/ready areas.
 * Always returns a *new* Layer instance — do not cache across renders that
 * may remove this layer from the DeckGL list (lens switches finalize it).
 */
export function createAreaOverlayLayer(
  areas: SelectedArea[] | undefined,
  activeId: string | null
) {
  if (!areas || areas.length === 0) return null;

  const features = areas
    .filter((a) => a.polygon != null)
    .map((a) => {
      const geometry = sanitizePolygonGeometry(a.polygon);
      if (!geometry) return null;
      return {
        type: "Feature" as const,
        properties: {
          id: a.id,
          isActive: a.id === activeId,
          status: a.status,
        },
        geometry,
      };
    })
    .filter((f): f is NonNullable<typeof f> => f != null);

  if (features.length === 0) return null;

  return new GeoJsonLayer({
    id: "area-overlay",
    data: { type: "FeatureCollection", features },
    filled: true,
    stroked: true,
    getFillColor: (f: {
      properties: { isActive: boolean; status: string };
    }) => {
      if (f.properties.status === "ingesting") return [214, 162, 76, 60];
      if (f.properties.isActive) return [76, 122, 94, 60];
      return [168, 154, 135, 30];
    },
    getLineColor: (f: {
      properties: { isActive: boolean; status: string };
    }) => {
      if (f.properties.status === "ingesting") return [214, 162, 76, 220];
      if (f.properties.isActive) return [76, 122, 94, 220];
      return [168, 154, 135, 140];
    },
    getLineWidth: (f: { properties: { isActive: boolean } }) =>
      f.properties.isActive ? 3 : 1.5,
    lineWidthUnits: "pixels" as const,
    pickable: true,
  });
}
