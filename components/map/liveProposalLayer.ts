import { GeoJsonLayer } from "@deck.gl/layers";
import { AGENT_COLORS, PARCEL_COLORS } from "./constants";
import type { ProposalWithParcel } from "@/components/map/useNegotiationSession";
import {
  sanitizePolygonGeometry,
  safeElevation,
} from "@/lib/geo/sanitizeGeometry";

/**
 * Live proposal overlay during negotiation — land-use fill + agent outline.
 * Always returns fresh Layer instances (never cache across conditional mount).
 */
export function buildLiveProposalLayer(proposals: ProposalWithParcel[]) {
  const seen = new Set<string>();
  const unique = proposals.filter((p) => {
    const key = `${p.agent}-${p.parcel.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  if (unique.length === 0) return [];

  const features = unique
    .map((p) => {
      const geometry = sanitizePolygonGeometry(p.parcel.geometry);
      if (!geometry) return null;
      const landUse = p.proposed_type ?? p.parcel.type;
      const height =
        p.proposed_height != null
          ? p.proposed_height
          : Math.max(4, (p.parcel.height ?? 4) + 4);
      return {
        type: "Feature" as const,
        geometry,
        properties: {
          id: p.parcel.id,
          agent: p.agent,
          parcel_id: p.parcel.id,
          type: landUse,
          height: Math.max(3, safeElevation(height, 4)),
          proposed_type: p.proposed_type,
          kind: "parcel",
          rationale: p.rationale,
        },
      };
    })
    .filter((f): f is NonNullable<typeof f> => f != null);

  if (features.length === 0) return [];

  const agentColor = (agent: string): [number, number, number, number] =>
    AGENT_COLORS[agent.toLowerCase()] ?? [160, 160, 160, 220];

  return [
    new GeoJsonLayer({
      id: "live-proposals",
      data: { type: "FeatureCollection", features },
      extruded: true,
      getElevation: (d: { properties: { height: number } }) =>
        safeElevation(d.properties.height, 6),
      getFillColor: (d: { properties: { type: string } }) => {
        const land =
          PARCEL_COLORS[d.properties.type] ?? ([66, 66, 66, 180] as const);
        return [land[0], land[1], land[2], 170];
      },
      getLineColor: (d: { properties: { agent: string } }) => {
        const c = agentColor(d.properties.agent);
        return [c[0], c[1], c[2], 240];
      },
      getLineWidth: 2.5,
      lineWidthUnits: "pixels",
      pickable: true,
      autoHighlight: true,
      highlightColor: [255, 255, 255, 80],
      updateTriggers: {
        getFillColor: [features.length],
        getElevation: [features.length],
      },
    }),
  ];
}
