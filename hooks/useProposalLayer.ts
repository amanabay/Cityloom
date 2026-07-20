"use client";

// Committed-plan overlay: desaturate-by-default change encoding + height growth.
// Unchanged parcels: near-monochrome. Changed: full land-use color, lift, spring height.
// No text labels on the map (hover/click ParcelInspector for details).

import { useEffect, useMemo, useRef, useState } from "react";
import { GeoJsonLayer } from "@deck.gl/layers";
import type { CityState } from "@/lib/all_types";
import {
  CHANGED_PARCEL_LIFT_M,
  COMMIT_HEIGHT_ANIM_MS,
  EASE_OUT_BACK,
  STATE_COLORS,
  parcelFillMuted,
  parcelFillSaturated,
} from "@/components/map/constants";
import {
  sanitizePolygonGeometry,
  safeElevation,
} from "@/lib/geo/sanitizeGeometry";

const SURVEY_GREEN = STATE_COLORS.surveyGreen;

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function useProposalLayer(
  state: CityState | null,
  proposals: Array<{
    agent: string;
    parcel_id: string;
    action: string;
    rationale: string;
    proposed_type?: string;
    proposed_height?: number;
    changed: boolean;
  }>
) {
  // 0→1 height-growth progress for changed parcels at commit
  const [animT, setAnimT] = useState(1);
  const animKey = useMemo(
    () =>
      proposals
        .filter((p) => p.changed)
        .map((p) => `${p.parcel_id}:${p.proposed_height ?? 0}`)
        .join("|"),
    [proposals]
  );
  const prevKey = useRef("");

  useEffect(() => {
    if (!animKey || animKey === prevKey.current) return;
    prevKey.current = animKey;
    if (prefersReducedMotion()) {
      setAnimT(1);
      return;
    }
    setAnimT(0);
    const start = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const raw = Math.min(1, (now - start) / COMMIT_HEIGHT_ANIM_MS);
      setAnimT(EASE_OUT_BACK(raw));
      if (raw < 1) raf = requestAnimationFrame(tick);
      else setAnimT(1);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [animKey]);

  // Feature prep only — Layer instances built fresh below every render.
  const proposalParcels = useMemo(() => {
    if (!state || proposals.length === 0) return [];

    const originalById = new Map(
      (state.original_parcels?.length
        ? state.original_parcels
        : state.parcels
      ).map((p) => [p.id, p])
    );

    return proposals
      .map((p) => {
        const parcel = state.parcels.find((pp) => pp.id === p.parcel_id);
        const original = originalById.get(p.parcel_id);
        if (!parcel && !original) return null;
        const geomSource = parcel ?? original!;
        const baseline = original ?? parcel!;
        const geometry = sanitizePolygonGeometry(geomSource.geometry);
        if (!geometry) return null;
        return { ...p, parcel: geomSource, original: baseline, geometry };
      })
      .filter((p): p is NonNullable<typeof p> => p !== null);
  }, [state, proposals]);

  if (proposalParcels.length === 0) return [];

  const layers: GeoJsonLayer[] = [];
  const changedFeatures = proposalParcels.filter((p) => p.changed);
  const unchangedFeatures = proposalParcels.filter((p) => !p.changed);

  const toGeoJson = (
    pp: (typeof proposalParcels)[0],
    heightOverride?: number
  ) => ({
    type: "Feature" as const,
    geometry: pp.geometry,
    properties: {
      id: pp.parcel_id,
      agent: pp.agent,
      type: pp.proposed_type ?? pp.original.type,
      height: safeElevation(
        heightOverride ?? (pp.proposed_height ?? pp.original.height),
        2
      ),
      original_height: pp.original.height,
      action: pp.action,
      original_type: pp.original.type,
      changed: pp.changed,
      kind: "parcel",
    },
  });

  if (changedFeatures.length > 0) {
    layers.push(
      new GeoJsonLayer({
        id: "proposal-overlay-changed",
        data: changedFeatures.map((pp) => {
          const fromH = Math.max(2, safeElevation(pp.original.height, 2));
          const toH = Math.max(
            2,
            safeElevation(pp.proposed_height ?? pp.original.height, 2)
          );
          const t = Math.min(1.15, Math.max(0, animT));
          const h = fromH + (toH - fromH) * t;
          return toGeoJson(pp, h + CHANGED_PARCEL_LIFT_M);
        }),
        pickable: true,
        autoHighlight: true,
        extruded: true,
        wireframe: false,
        getElevation: (d: { properties: { height: number } }) =>
          safeElevation(d.properties.height, 2),
        getFillColor: (d: { properties: { type: string } }) =>
          parcelFillSaturated(d.properties.type, 250),
        getLineColor: [
          SURVEY_GREEN[0],
          SURVEY_GREEN[1],
          SURVEY_GREEN[2],
          255,
        ] as [number, number, number, number],
        getLineWidth: 4.5,
        lineWidthUnits: "pixels",
        updateTriggers: {
          getFillColor: [proposals],
          getElevation: [proposals, animT],
          data: [animT, proposals],
        },
      })
    );
  }

  if (unchangedFeatures.length > 0) {
    layers.push(
      new GeoJsonLayer({
        id: "proposal-overlay-unchanged",
        data: unchangedFeatures.map((pp) => toGeoJson(pp)),
        pickable: true,
        autoHighlight: true,
        extruded: true,
        wireframe: false,
        getElevation: (d: { properties: { height: number } }) =>
          Math.max(2, safeElevation(d.properties.height, 2)),
        getFillColor: (d: { properties: { type: string } }) =>
          parcelFillMuted(d.properties.type, 130),
        getLineColor: [
          STATE_COLORS.muted[0],
          STATE_COLORS.muted[1],
          STATE_COLORS.muted[2],
          100,
        ] as [number, number, number, number],
        getLineWidth: 1,
        lineWidthUnits: "pixels",
        updateTriggers: {
          getFillColor: [proposals],
          getElevation: [proposals],
        },
      })
    );
  }

  return layers;
}
