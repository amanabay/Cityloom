"use client";

// Difference Map lens — dual dark-basemap swipe (Existing | Plan).
// Plan side: near-flat gray unchanged silhouettes; fully saturated changed
// parcels + survey-green outline + compact before→after labels (capped).
// Legend + hover cards for detail.

import { useCallback, useMemo, useRef, useState } from "react";
import DeckGL from "@deck.gl/react";
import { GeoJsonLayer, TextLayer } from "@deck.gl/layers";
import { Map as MapLibreMap } from "react-map-gl/maplibre";
import type { Parcel } from "@/lib/all_types";
import { estimateConstructionCost } from "@/lib/agent/costEstimator";
import { calculatePolygonArea } from "@/lib/geo/geometryUtils";
import {
  MAP_STYLE,
  BASEMAP_STYLE_URL,
  STATE_COLORS,
  parcelFillSaturated,
  parcelFillDiffChanged,
  parcelFillDiffUnchanged,
  CHANGED_PARCEL_LIFT_M,
  Z,
} from "./constants";
import DiffMapLegend from "./DiffMapLegend";
import DiffHoverCard, { type DiffHoverState } from "./DiffHoverCard";
import {
  sanitizePolygonGeometry,
  safeElevation,
} from "@/lib/geo/sanitizeGeometry";

interface CommittedProposal {
  agent: string;
  parcel_id: string;
  action: string;
  rationale: string;
  proposed_type?: string;
  proposed_height?: number;
  changed: boolean;
  grounding_warning?: boolean;
}

interface BeforeAfterSwipeProps {
  originalParcels: Parcel[];
  committedProposals: CommittedProposal[];
  basemapStyle?: string;
  viewState: Record<string, unknown>;
  onParcelClick?: (parcelId: string, x: number, y: number) => void;
  onViewStateChange?: (vs: Record<string, unknown>) => void;
}

/** Max always-visible on-map labels — rest via hover only. */
const MAX_ALWAYS_LABELS = 14;

const SURVEY: [number, number, number, number] = [
  STATE_COLORS.surveyGreen[0],
  STATE_COLORS.surveyGreen[1],
  STATE_COLORS.surveyGreen[2],
  255,
];
const PAPER_LINE: [number, number, number, number] = [237, 235, 227, 40];
const LABEL_BG: [number, number, number, number] = [22, 50, 79, 210];

const TYPE_SHORT: Record<string, string> = {
  residential: "Res",
  commercial: "Com",
  park: "Park",
  road: "Rd",
  civic: "Civ",
  empty: "Open",
};

function shortType(t: string | undefined): string {
  if (!t) return "?";
  return TYPE_SHORT[t] ?? t.slice(0, 3);
}

function floors(h: number | undefined | null): number {
  if (h == null || h <= 0) return 0;
  return Math.max(1, Math.round(h / 3.5));
}

function compactLabel(
  fromType: string,
  toType: string,
  fromH: number,
  toH: number
): string {
  // ASCII only — deck.gl default font atlas lacks unicode arrows (→ = U+2192).
  const typePart =
    fromType === toType
      ? shortType(toType)
      : `${shortType(fromType)}->${shortType(toType)}`;
  const f0 = floors(fromH);
  const f1 = floors(toH);
  if (f0 === f1) return typePart;
  return `${typePart}, ${f0}F->${f1}F`;
}

function significanceScore(
  original: Parcel,
  committed: CommittedProposal
): number {
  let area = 1;
  try {
    area = Math.max(calculatePolygonArea(original.geometry) * 1_000_000, 1);
  } catch {
    area = 1;
  }
  const cost = estimateConstructionCost(
    original,
    committed.proposed_type ?? original.type,
    committed.proposed_height ?? original.height
  ).totalCost;
  const typeChange =
    committed.proposed_type && committed.proposed_type !== original.type
      ? 1.5
      : 1;
  return area * typeChange + cost * 0.00001;
}

export default function BeforeAfterSwipe({
  originalParcels,
  committedProposals,
  basemapStyle = BASEMAP_STYLE_URL,
  viewState,
  onParcelClick,
  onViewStateChange,
}: BeforeAfterSwipeProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [split, setSplit] = useState(48);
  const dragging = useRef(false);
  const [hover, setHover] = useState<DiffHoverState | null>(null);

  const committedMap = useMemo(() => {
    const map = new Map<string, CommittedProposal>();
    for (const p of committedProposals) map.set(p.parcel_id, p);
    return map;
  }, [committedProposals]);

  const originalById = useMemo(() => {
    const m = new Map<string, Parcel>();
    for (const p of originalParcels) m.set(p.id, p);
    return m;
  }, [originalParcels]);

  const changedCount = useMemo(
    () => committedProposals.filter((p) => p.changed).length,
    [committedProposals]
  );

  /** Top-N changed parcels for always-visible labels */
  const labelParcelIds = useMemo(() => {
    const scored = committedProposals
      .filter((c) => c.changed)
      .map((c) => {
        const o = originalById.get(c.parcel_id);
        if (!o) return null;
        return { id: c.parcel_id, score: significanceScore(o, c) };
      })
      .filter((x): x is { id: string; score: number } => x != null)
      .sort((a, b) => b.score - a.score);
    return new Set(scored.slice(0, MAX_ALWAYS_LABELS).map((s) => s.id));
  }, [committedProposals, originalById]);

  const beforeLayer = useMemo(() => {
    if (originalParcels.length === 0) return null;
    const features = originalParcels
      .map((p) => {
        const geometry = sanitizePolygonGeometry(p.geometry);
        if (!geometry) return null;
        return {
          type: "Feature" as const,
          geometry,
          properties: {
            id: p.id,
            type: p.type,
            height: safeElevation(p.height, 2),
            kind: "diff_parcel",
            changed: false,
            side: "before",
          },
        };
      })
      .filter((f): f is NonNullable<typeof f> => f != null);
    if (features.length === 0) return null;
    return new GeoJsonLayer({
      id: "diff-before-parcels",
      data: features,
      extruded: true,
      filled: true,
      stroked: true,
      pickable: true,
      autoHighlight: true,
      wireframe: false,
      getElevation: (d: { properties: { height: number } }) =>
        Math.max(2, d.properties.height ?? 2),
      getFillColor: (d: { properties: { type: string } }) =>
        parcelFillSaturated(d.properties.type, 195),
      getLineColor: PAPER_LINE,
      getLineWidth: 0.75,
      lineWidthUnits: "pixels",
      updateTriggers: {
        getFillColor: originalParcels,
        getElevation: originalParcels,
      },
    });
  }, [originalParcels]);

  const afterLayers = useMemo(() => {
    if (originalParcels.length === 0) return [];

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const layers: any[] = [];

    const featureOf = (
      p: Parcel,
      props: Record<string, unknown>
    ) => {
      const geometry = sanitizePolygonGeometry(p.geometry);
      if (!geometry) return null;
      return {
        type: "Feature" as const,
        geometry,
        properties: props,
      };
    };

    // Unchanged: keep full footprint silhouettes (type-tinted mute) so the
    // plan side still shows the whole neighborhood — not only deltas.
    const unchanged = originalParcels.filter((p) => {
      const c = committedMap.get(p.id);
      return !c?.changed;
    });
    if (unchanged.length > 0) {
      const data = unchanged
        .map((p) =>
          featureOf(p, {
            id: p.id,
            type: p.type,
            height: Math.max(2, safeElevation(p.height, 4) * 0.85),
            kind: "diff_parcel",
            changed: false,
            side: "after",
          })
        )
        .filter((f): f is NonNullable<typeof f> => f != null);
      if (data.length > 0) {
        layers.push(
          new GeoJsonLayer({
            id: "diff-after-unchanged",
            data,
            extruded: true,
            filled: true,
            stroked: true,
            pickable: true,
            autoHighlight: true,
            wireframe: false,
            getElevation: (d: { properties: { height: number } }) =>
              d.properties.height,
            getFillColor: (d: { properties: { type: string } }) =>
              parcelFillDiffUnchanged(d.properties.type, 155),
            getLineColor: [140, 155, 175, 120] as [
              number,
              number,
              number,
              number,
            ],
            getLineWidth: 1,
            lineWidthUnits: "pixels",
            updateTriggers: {
              getFillColor: [originalParcels, committedProposals],
              getElevation: [originalParcels, committedProposals],
            },
          })
        );
      }
    }

    // Changed: full sat land-use + green outline + lift
    const changed = originalParcels.filter((p) => committedMap.get(p.id)?.changed);
    if (changed.length > 0) {
      const data = changed
        .map((p) => {
          const committed = committedMap.get(p.id)!;
          const proposedType = committed.proposed_type ?? p.type;
          const proposedHeight = safeElevation(
            committed.proposed_height ?? p.height,
            4
          );
          return featureOf(p, {
            id: p.id,
            type: proposedType,
            height: proposedHeight + CHANGED_PARCEL_LIFT_M,
            kind: "diff_parcel",
            changed: true,
            side: "after",
            agent: committed.agent,
            from_type: p.type,
            to_type: proposedType,
            from_h: p.height,
            to_h: proposedHeight,
          });
        })
        .filter((f): f is NonNullable<typeof f> => f != null);
      if (data.length === 0) {
        /* skip */
      } else {
      layers.push(
        new GeoJsonLayer({
          id: "diff-after-changed",
          data,
          extruded: true,
          filled: true,
          stroked: true,
          pickable: true,
          autoHighlight: true,
          wireframe: false,
          getElevation: (d: { properties: { height: number } }) =>
            Math.max(4, d.properties.height ?? 4),
          getFillColor: (d: { properties: { type: string } }) =>
            parcelFillDiffChanged(d.properties.type, 250),
          getLineColor: SURVEY,
          getLineWidth: 4,
          lineWidthUnits: "pixels",
          updateTriggers: {
            getFillColor: [originalParcels, committedProposals],
            getElevation: [originalParcels, committedProposals],
            getLineColor: [originalParcels, committedProposals],
          },
        })
      );
      }

      // Compact always-visible labels (top-N by significance)
      const labelData = changed
        .filter((p) => labelParcelIds.has(p.id) && p.centroid)
        .map((p) => {
          const c = committedMap.get(p.id)!;
          const toType = c.proposed_type ?? p.type;
          const toH = c.proposed_height ?? p.height;
          return {
            position: [
              p.centroid[0],
              p.centroid[1],
              (toH ?? 10) + CHANGED_PARCEL_LIFT_M + 3,
            ] as [number, number, number],
            text: compactLabel(p.type, toType, p.height, toH),
          };
        });

      if (labelData.length > 0) {
        layers.push(
          new TextLayer({
            id: "diff-after-labels",
            data: labelData,
            getPosition: (d: { position: [number, number, number] }) =>
              d.position,
            getText: (d: { text: string }) => d.text,
            getSize: 11,
            getColor: [
              STATE_COLORS.paper[0],
              STATE_COLORS.paper[1],
              STATE_COLORS.paper[2],
              245,
            ] as [number, number, number, number],
            billboard: true,
            sizeUnits: "pixels",
            sizeMinPixels: 9,
            sizeMaxPixels: 14,
            background: true,
            getBackgroundColor: LABEL_BG,
            backgroundPadding: [4, 2, 4, 2],
            getTextAnchor: "middle",
            getAlignmentBaseline: "center",
            pickable: false,
          })
        );
      }
    }

    return layers;
  }, [
    originalParcels,
    committedProposals,
    committedMap,
    labelParcelIds,
  ]);

  const pickParcel = useCallback(
    (info: {
      x: number;
      y: number;
      object?: { properties?: Record<string, unknown> } | null;
    }) => {
      const props = info.object?.properties as
        | { id?: string; changed?: boolean; kind?: string }
        | undefined;
      const id = props?.id;
      if (!id) {
        setHover(null);
        return;
      }
      setHover({
        x: info.x,
        y: info.y,
        parcelId: id,
        changed: !!props?.changed || !!committedMap.get(id)?.changed,
      });
    },
    [committedMap]
  );

  const handleHover = useCallback(
    (info: {
      x: number;
      y: number;
      object?: { properties?: Record<string, unknown> } | null;
      picked?: boolean;
    }) => {
      if (!info.picked || !info.object) {
        setHover(null);
        return;
      }
      pickParcel(info);
    },
    [pickParcel]
  );

  const handleClick = useCallback(
    (info: {
      x: number;
      y: number;
      object?: { properties?: { id?: string } } | null;
    }) => {
      const id = info.object?.properties?.id;
      if (id && onParcelClick) onParcelClick(id, info.x, info.y);
    },
    [onParcelClick]
  );

  const handlePointerDown = useCallback((e: React.PointerEvent) => {
    dragging.current = true;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  }, []);

  const handlePointerMove = useCallback((e: React.PointerEvent) => {
    if (!dragging.current || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const x = e.clientX - rect.left;
    setSplit(Math.max(8, Math.min(92, (x / rect.width) * 100)));
  }, []);

  const handlePointerUp = useCallback((e: React.PointerEvent) => {
    dragging.current = false;
    try {
      (e.target as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  }, []);

  if (originalParcels.length === 0) {
    return (
      <div
        className="absolute inset-0 flex items-center justify-center bg-background/80 text-sm text-muted border border-border"
        style={{ zIndex: Z.LAYERS_ABOVE }}
      >
        Difference map needs parcel geometry from this session. Return to{" "}
        <strong className="text-foreground mx-1">Plan</strong> or re-run a commission.
      </div>
    );
  }

  const sharedView = { ...viewState };
  const onVs = onViewStateChange
    ? ({ viewState: vs }: { viewState: Record<string, unknown> }) =>
        onViewStateChange(vs)
    : undefined;

  const hoverOriginal = hover
    ? originalById.get(hover.parcelId)
    : undefined;
  const hoverCommitted = hover
    ? committedMap.get(hover.parcelId)
    : undefined;

  return (
    <div
      ref={containerRef}
      className="absolute inset-0 overflow-hidden"
      style={{ pointerEvents: "auto", zIndex: Z.LAYERS_ABOVE }}
    >
      {/* Left: Existing */}
      <div
        className="absolute inset-0"
        style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }}
      >
        <DeckGL
          viewState={sharedView}
          onViewStateChange={onVs}
          controller={true}
          layers={beforeLayer ? [beforeLayer] : []}
          style={MAP_STYLE}
          onClick={handleClick}
          onHover={handleHover}
        >
          <MapLibreMap
            mapStyle={basemapStyle}
            maxPitch={89}
            attributionControl={false}
          />
        </DeckGL>
        {/* Chip sits above legend on left; only on Existing side */}
        <div className="absolute top-3 left-3 pointer-events-none z-10">
          <span className="glass-panel rounded-full px-3 py-1 text-[10px] font-display uppercase tracking-wider text-muted border border-border">
            Existing
          </span>
        </div>
      </div>

      {/* Right: Plan (difference encoding) */}
      <div
        className="absolute inset-0"
        style={{ clipPath: `inset(0 0 0 ${split}%)` }}
      >
        <DeckGL
          viewState={sharedView}
          onViewStateChange={onVs}
          controller={true}
          layers={afterLayers}
          style={MAP_STYLE}
          onClick={handleClick}
          onHover={handleHover}
        >
          <MapLibreMap
            mapStyle={basemapStyle}
            maxPitch={89}
            attributionControl={false}
          />
        </DeckGL>
        <div className="absolute top-3 right-3 pointer-events-none">
          <span
            className="glass-panel rounded-full px-3 py-1 text-[10px] font-display uppercase tracking-wider border border-border"
            style={{ color: "var(--survey-green)" }}
          >
            Plan · {changedCount} changed
            {changedCount > MAX_ALWAYS_LABELS
              ? ` · labels top ${MAX_ALWAYS_LABELS}`
              : ""}
          </span>
        </div>
      </div>

      {/* Drag handle */}
      <div
        className="absolute top-0 bottom-0 w-1 cursor-ew-resize"
        style={{
          left: `${split}%`,
          transform: "translateX(-50%)",
          background: "var(--survey-green)",
          boxShadow: "0 0 12px rgba(76,122,94,0.55)",
          zIndex: Z.OVERLAY_LEGEND,
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        <div
          className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-7 h-7 rounded-full border-2 flex items-center justify-center text-[10px] font-mono"
          style={{
            borderColor: "var(--survey-green)",
            background: "var(--surface-1)",
            color: "var(--survey-green)",
          }}
        >
          ⟷
        </div>
      </div>

      {/* ESC hint */}
      <div
        className="absolute bottom-4 left-1/2 -translate-x-1/2 pointer-events-none"
        style={{ zIndex: Z.OVERLAY_TOAST }}
      >
        <span className="glass-panel rounded-full px-3 py-1.5 text-[10px] font-mono text-muted border border-border shadow-lg">
          Press{" "}
          <kbd className="px-1.5 py-0.5 rounded bg-surface-3 text-foreground font-display text-[9px] uppercase tracking-wider">
            Esc
          </kbd>{" "}
          to return to Plan
        </span>
      </div>

      {/* Legend — left column under Existing chip; avoids bottom CTA bar */}
      <div
        className="absolute top-14 left-3 pointer-events-auto"
        style={{ zIndex: Z.OVERLAY_LEGEND }}
      >
        <DiffMapLegend
          changed={changedCount}
          total={committedProposals.length || originalParcels.length}
        />
      </div>

      {hover && (
        <DiffHoverCard
          hover={hover}
          original={hoverOriginal}
          committed={hoverCommitted}
          containerWidth={containerRef.current?.clientWidth ?? 800}
        />
      )}
    </div>
  );
}
