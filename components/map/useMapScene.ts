"use client";

import { useMemo } from "react";
import { GeoJsonLayer } from "@deck.gl/layers";
import type { CityState } from "@/lib/all_types";
import { PARCEL_COLORS } from "./constants";
import {
  sanitizePolygonGeometry,
  safeElevation,
} from "@/lib/geo/sanitizeGeometry";

export function useMapScene(state: CityState | null) {
  // Fingerprint type/height/owner so deck.gl re-paints after commit or hand-place
  // even when parcel count and round stay the same.
  const parcelSig = useMemo(() => {
    if (!state?.parcels?.length) return "";
    return state.parcels
      .map(
        (p) =>
          `${p.id}:${p.type}:${p.height ?? 0}:${p.owner ?? ""}:${p.locked ? 1 : 0}`
      )
      .join("|");
  }, [state?.parcels]);

  // Memoize *feature data* only. Construct a fresh Layer every render —
  // deck.gl matches by id and transfers GPU state. Caching Layer instances
  // breaks when a layer is conditionally dropped (lens switch finalizes it)
  // then re-added: `assert(!this.internalState)` → "deck.gl: assertion failed".
  const features = useMemo(() => {
    if (!state) return null;
    // After commit, prefer live parcels; if sanitize drops all (or state is
    // thin after a hosted remount), fall back to original OSM footprints.
    const sources =
      state.parcels?.length > 0
        ? state.parcels
        : state.original_parcels?.length > 0
          ? state.original_parcels
          : [];
    if (sources.length === 0) return null;

    const out = [];
    for (const p of sources) {
      const geometry = sanitizePolygonGeometry(p.geometry);
      if (!geometry) continue;
      out.push({
        type: "Feature" as const,
        geometry,
        properties: {
          id: p.id,
          type: p.type,
          height: safeElevation(p.height, 2),
          owner: p.owner,
          locked: p.locked,
          kind: "parcel",
        },
      });
    }
    // Second pass: if live parcels all failed sanitize, try originals
    if (
      out.length === 0 &&
      state.parcels?.length > 0 &&
      state.original_parcels?.length > 0
    ) {
      for (const p of state.original_parcels) {
        const geometry = sanitizePolygonGeometry(p.geometry);
        if (!geometry) continue;
        out.push({
          type: "Feature" as const,
          geometry,
          properties: {
            id: p.id,
            type: p.type,
            height: safeElevation(p.height, 2),
            owner: p.owner,
            locked: p.locked,
            kind: "parcel",
          },
        });
      }
    }
    return out.length > 0 ? out : null;
  }, [state?.parcels, state?.original_parcels, parcelSig]);

  if (!features) {
    return { layers: [] as GeoJsonLayer[] };
  }

  const parcelLayer = new GeoJsonLayer({
    id: "parcels",
    data: { type: "FeatureCollection", features },
    pickable: true,
    autoHighlight: true,
    extruded: true,
    wireframe: false,
    getElevation: (d: { properties: { height: number } }) =>
      safeElevation(d.properties.height, 2),
    getFillColor: (d: { properties: { type: string } }) =>
      PARCEL_COLORS[d.properties.type] ?? [66, 66, 66, 150],
    getLineColor: [255, 255, 255, 30],
    getLineWidth: 0.5,
    updateTriggers: {
      getFillColor: [parcelSig],
      getElevation: [parcelSig],
    },
  });

  return { layers: [parcelLayer] };
}
