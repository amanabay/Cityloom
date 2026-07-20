"use client";

// Baseline vs Negotiated swipe — same clip-path dual DeckGL divider as
// BeforeAfterSwipe, but compares single-agent baseline parcels (left) to
// multi-agent committed parcels (right). Outlines highlight DISAGREEMENT
// between the two plans (not original→committed change).

import { useCallback, useMemo, useRef, useState } from "react";
import DeckGL from "@deck.gl/react";
import { GeoJsonLayer } from "@deck.gl/layers";
import type { Parcel } from "@/lib/all_types";
import {
  MAP_STYLE,
  BASEMAP_STYLE_URL,
  BASEMAP_LIGHT_URL,
  STATE_COLORS,
  parcelFillMuted,
  parcelFillSaturated,
  CHANGED_PARCEL_LIFT_M,
} from "./constants";
import { Map as MapLibreMap } from "react-map-gl/maplibre";

export interface PlanParcelOutcome {
  parcel_id: string;
  proposed_type?: string;
  proposed_height?: number;
  action?: string;
  rationale?: string;
}

interface BaselineVsNegotiatedSwipeProps {
  /** Geometry + original types (from original_parcels or working parcels). */
  parcels: Parcel[];
  /** Solo-agent baseline outcomes (from baseline_score.proposals). */
  baselineOutcomes: PlanParcelOutcome[];
  /** Multi-agent committed outcomes. */
  negotiatedOutcomes: PlanParcelOutcome[];
  viewState: Record<string, unknown>;
}

// Disagreement uses redline (conflict/counter family), not amber (citations).
const DISAGREE_LINE: [number, number, number, number] = [
  STATE_COLORS.redline[0],
  STATE_COLORS.redline[1],
  STATE_COLORS.redline[2],
  255,
];
const PAPER_LINE: [number, number, number, number] = [237, 235, 227, 50];

function outcomesDisagree(
  a: PlanParcelOutcome | undefined,
  b: PlanParcelOutcome | undefined,
  fallbackType: string,
  fallbackHeight: number
): boolean {
  const aType = a?.proposed_type ?? fallbackType;
  const bType = b?.proposed_type ?? fallbackType;
  const aH = a?.proposed_height ?? fallbackHeight;
  const bH = b?.proposed_height ?? fallbackHeight;
  if (aType !== bType) return true;
  return Math.abs(aH - bH) > 0.5;
}

/**
 * Draggable vertical swipe: left = baseline solo plan, right = negotiated.
 * Green-outline style from Diff lens is replaced with amber disagreement.
 */
export default function BaselineVsNegotiatedSwipe({
  parcels,
  baselineOutcomes,
  negotiatedOutcomes,
  viewState,
}: BaselineVsNegotiatedSwipeProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [split, setSplit] = useState(50);
  const dragging = useRef(false);

  const baseMap = useMemo(() => {
    const m = new Map<string, PlanParcelOutcome>();
    for (const p of baselineOutcomes) m.set(p.parcel_id, p);
    return m;
  }, [baselineOutcomes]);

  const negMap = useMemo(() => {
    const m = new Map<string, PlanParcelOutcome>();
    for (const p of negotiatedOutcomes) m.set(p.parcel_id, p);
    return m;
  }, [negotiatedOutcomes]);

  const disagreeCount = useMemo(() => {
    let n = 0;
    for (const p of parcels) {
      if (
        outcomesDisagree(
          baseMap.get(p.id),
          negMap.get(p.id),
          p.type,
          p.height
        )
      ) {
        n++;
      }
    }
    return n;
  }, [parcels, baseMap, negMap]);

  const leftLayer = useMemo(() => {
    if (parcels.length === 0) return null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return new GeoJsonLayer({
      id: "baseline-plan-parcels",
      data: parcels.map((p) => {
        const o = baseMap.get(p.id);
        return {
          type: "Feature",
          geometry: p.geometry,
          properties: {
            id: p.id,
            type: o?.proposed_type ?? p.type,
            height: o?.proposed_height ?? p.height,
            disagree: outcomesDisagree(o, negMap.get(p.id), p.type, p.height),
          },
        };
      }),
      extruded: true,
      filled: true,
      stroked: true,
      wireframe: false,
      getElevation: (d: {
        properties: { height: number; disagree: boolean };
      }) =>
        Math.max(2, d.properties.height ?? 2) +
        (d.properties.disagree ? CHANGED_PARCEL_LIFT_M * 0.5 : 0),
      getFillColor: (d: { properties: { type: string; disagree: boolean } }) =>
        d.properties.disagree
          ? parcelFillSaturated(d.properties.type, 220)
          : parcelFillMuted(d.properties.type, 125),
      getLineColor: (d: { properties: { disagree: boolean } }) =>
        d.properties.disagree ? DISAGREE_LINE : PAPER_LINE,
      getLineWidth: (d: { properties: { disagree: boolean } }) =>
        d.properties.disagree ? 3 : 0.5,
      lineWidthUnits: "pixels",
      updateTriggers: {
        getFillColor: [parcels, baselineOutcomes, negotiatedOutcomes],
        getElevation: [parcels, baselineOutcomes],
        getLineColor: [parcels, baselineOutcomes, negotiatedOutcomes],
        getLineWidth: [parcels, baselineOutcomes, negotiatedOutcomes],
      },
    } as any);
  }, [parcels, baseMap, negMap, baselineOutcomes, negotiatedOutcomes]);

  const rightLayer = useMemo(() => {
    if (parcels.length === 0) return null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return new GeoJsonLayer({
      id: "negotiated-plan-parcels",
      data: parcels.map((p) => {
        const o = negMap.get(p.id);
        return {
          type: "Feature",
          geometry: p.geometry,
          properties: {
            id: p.id,
            type: o?.proposed_type ?? p.type,
            height: o?.proposed_height ?? p.height,
            disagree: outcomesDisagree(
              baseMap.get(p.id),
              o,
              p.type,
              p.height
            ),
          },
        };
      }),
      extruded: true,
      filled: true,
      stroked: true,
      wireframe: false,
      getElevation: (d: {
        properties: { height: number; disagree: boolean };
      }) =>
        Math.max(2, d.properties.height ?? 2) +
        (d.properties.disagree ? CHANGED_PARCEL_LIFT_M : 0),
      getFillColor: (d: { properties: { type: string; disagree: boolean } }) =>
        d.properties.disagree
          ? parcelFillSaturated(d.properties.type, 230)
          : parcelFillMuted(d.properties.type, 130),
      getLineColor: (d: { properties: { disagree: boolean } }) =>
        d.properties.disagree ? DISAGREE_LINE : PAPER_LINE,
      getLineWidth: (d: { properties: { disagree: boolean } }) =>
        d.properties.disagree ? 3 : 0.5,
      lineWidthUnits: "pixels",
      updateTriggers: {
        getFillColor: [parcels, baselineOutcomes, negotiatedOutcomes],
        getElevation: [parcels, negotiatedOutcomes],
        getLineColor: [parcels, baselineOutcomes, negotiatedOutcomes],
        getLineWidth: [parcels, baselineOutcomes, negotiatedOutcomes],
      },
    } as any);
  }, [parcels, baseMap, negMap, baselineOutcomes, negotiatedOutcomes]);

  const handlePointerDown = useCallback((e: React.PointerEvent) => {
    dragging.current = true;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  }, []);

  const handlePointerMove = useCallback((e: React.PointerEvent) => {
    if (!dragging.current || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const x = e.clientX - rect.left;
    setSplit(Math.max(0, Math.min(100, (x / rect.width) * 100)));
  }, []);

  const handlePointerUp = useCallback((e: React.PointerEvent) => {
    dragging.current = false;
    (e.target as HTMLElement).releasePointerCapture(e.pointerId);
  }, []);

  if (parcels.length === 0 || baselineOutcomes.length === 0) return null;

  return (
    <div
      ref={containerRef}
      className="absolute inset-0 z-10 overflow-hidden"
      style={{ pointerEvents: "auto" }}
    >
      <div
        className="absolute inset-0"
        style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }}
      >
        <DeckGL
          viewState={viewState}
          controller={false}
          layers={leftLayer ? [leftLayer] : []}
          style={MAP_STYLE}
        >
          <MapLibreMap
            mapStyle={BASEMAP_LIGHT_URL}
            maxPitch={89}
            minPitch={0}
            style={MAP_STYLE}
          />
        </DeckGL>
      </div>

      <div
        className="absolute inset-0"
        style={{ clipPath: `inset(0 0 0 ${split}%)` }}
      >
        <DeckGL
          viewState={viewState}
          controller={false}
          layers={rightLayer ? [rightLayer] : []}
          style={MAP_STYLE}
        >
          <MapLibreMap
            mapStyle={BASEMAP_STYLE_URL}
            maxPitch={89}
            minPitch={0}
            style={MAP_STYLE}
          />
        </DeckGL>
      </div>

      <div
        className="absolute top-0 bottom-0 cursor-col-resize z-20 flex items-center"
        style={{ left: `${split}%`, transform: "translateX(-50%)" }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
      >
        <div
          className="w-0.5 h-full shadow-lg"
          style={{ background: "var(--accent)" }}
        />
        <div
          className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-10 h-10 flex items-center justify-center shadow-xl border-2 rounded-sm hover:scale-110 transition-transform"
          style={{
            background: "var(--surface-1)",
            borderColor: "var(--accent)",
          }}
        >
          <span
            className="text-[9px] font-display font-bold"
            style={{ color: "var(--accent)" }}
          >
            ◀▶
          </span>
        </div>
        <div
          className="absolute top-2 left-1/2 -translate-x-1/2 -translate-y-full px-2 py-0.5 text-[8px] font-display uppercase tracking-widest whitespace-nowrap border"
          style={{
            background: "var(--surface-1)",
            color: "var(--muted)",
            borderColor: "var(--border)",
          }}
        >
          Solo baseline
        </div>
        <div
          className="absolute bottom-2 left-1/2 -translate-x-1/2 translate-y-full px-2 py-0.5 text-[8px] font-display uppercase tracking-widest whitespace-nowrap border"
          style={{
            background: "var(--surface-1)",
            color: "var(--accent)",
            borderColor: "var(--accent)",
          }}
        >
          Negotiated plan
        </div>
      </div>

      {/* ESC hint — centered so Compare lens is easy to leave */}
      <div className="absolute bottom-4 left-1/2 -translate-x-1/2 pointer-events-none z-30">
        <span className="glass-panel rounded-full px-3 py-1.5 text-[10px] font-mono text-muted border border-border shadow-lg">
          Press{" "}
          <kbd className="px-1.5 py-0.5 rounded bg-surface-3 text-foreground font-display text-[9px] uppercase tracking-wider">
            Esc
          </kbd>{" "}
          to return to Plan
        </span>
      </div>

      <div className="absolute bottom-14 left-4 pointer-events-none rounded-md border border-border bg-surface-1/90 px-3 py-2 shadow-lg backdrop-blur-sm">
        <div className="font-display text-[9px] font-semibold tracking-wider uppercase text-foreground mb-1">
          Solo vs Society
        </div>
        <div className="flex items-center gap-2 text-[9px] text-muted mb-0.5">
          <span
            className="inline-block w-3 h-3 rounded-sm border-2"
            style={{
              borderColor: "var(--accent)",
              background: "rgba(214,162,76,0.3)",
            }}
          />
          Redline outline + saturated = agents disagree ({disagreeCount})
        </div>
        <div className="text-[9px] text-muted">
          Desaturated = baseline &amp; multi-agent agree
        </div>
      </div>
    </div>
  );
}
