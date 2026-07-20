/**
 * Cityloom survey boundary toolbar.
 *
 * Polygon / rectangle / circle modes with stake chrome, live area readout,
 * and keyboard shortcuts (Enter close, Escape cancel, Ctrl/Cmd+Z undo).
 */

"use client";

import { useState, useCallback, useEffect, useMemo } from "react";
import type { Polygon } from "geojson";
import { calculatePolygonArea } from "@/lib/geo/geometryUtils";

export type DrawingMode = "polygon" | "rectangle" | "circle";

export interface ShapeInfo {
  polygon: Polygon;
  shapeType: DrawingMode;
  shapeParams?: {
    rectangleCorners?: [
      [number, number],
      [number, number],
      [number, number],
      [number, number],
    ];
    circleCenter?: [number, number];
    circleRadius?: number;
  };
}

interface DrawingToolProps {
  onComplete: (shape: ShapeInfo) => void;
  onCancel?: () => void;
  drawingPoints: [number, number][];
  isDrawing: boolean;
  onStartDraw: (mode: DrawingMode) => void;
  onUndoPoint: () => void;
  onCancelDraw: () => void;
  drawingMode: DrawingMode;
  /** Optional: close polygon from parent (Enter / first-point click). */
  onRequestClose?: () => void;
}

/**
 * Build a rectangle from origin → edge point → width point.
 * The third point's component perpendicular to the first edge defines width.
 */
export function createRectanglePolygon(
  origin: [number, number],
  edgePoint: [number, number],
  widthPoint: [number, number]
): Polygon {
  const [ox, oy] = origin;
  const [ex, ey] = edgePoint;
  const [wx, wy] = widthPoint;

  const edgeX = ex - ox;
  const edgeY = ey - oy;
  const lenSq = edgeX * edgeX + edgeY * edgeY;

  if (lenSq === 0) {
    const p: [number, number] = [ox, oy];
    return { type: "Polygon", coordinates: [[p, p, p, p, p]] };
  }

  // Project width point onto edge; residual is the perpendicular offset
  const t = ((wx - ox) * edgeX + (wy - oy) * edgeY) / lenSq;
  const perpX = wx - ox - t * edgeX;
  const perpY = wy - oy - t * edgeY;

  const c1: [number, number] = [ox, oy];
  const c2: [number, number] = [ex, ey];
  const c3: [number, number] = [ex + perpX, ey + perpY];
  const c4: [number, number] = [ox + perpX, oy + perpY];

  return { type: "Polygon", coordinates: [[c1, c2, c3, c4, c1]] };
}

function createCirclePolygon(
  center: [number, number],
  edgePoint: [number, number],
  segments: number = 64
): Polygon {
  const [cLng, cLat] = center;
  const dLng = edgePoint[0] - cLng;
  const dLat = edgePoint[1] - cLat;
  const radius = Math.hypot(dLng, dLat);
  const cosLat = Math.cos((cLat * Math.PI) / 180) || 1e-6;

  const ring: [number, number][] = [];
  for (let i = 0; i < segments; i++) {
    const theta = (i / segments) * Math.PI * 2;
    ring.push([
      cLng + (radius * Math.cos(theta)) / cosLat,
      cLat + radius * Math.sin(theta),
    ]);
  }
  ring.push(ring[0]);
  return { type: "Polygon", coordinates: [ring] };
}

const MODE_META: Record<
  DrawingMode,
  { label: string; instruction: string }
> = {
  polygon: {
    label: "Polygon",
    instruction:
      "Place survey stakes. Drag to move · hover edge to insert · right-click deletes · Enter closes",
  },
  rectangle: {
    label: "Rectangle",
    instruction: "Stake origin, edge, then width",
  },
  circle: {
    label: "Circle",
    instruction: "Stake center, then radius edge",
  },
};

function formatAreaHa(km2: number): string {
  const m2 = km2 * 1e6;
  if (m2 < 1000) return `${m2.toFixed(0)} m²`;
  return `${(m2 / 1e4).toFixed(2)} ha`;
}

export default function DrawingTool({
  onComplete,
  drawingPoints,
  isDrawing,
  onStartDraw,
  onUndoPoint,
  onCancelDraw,
  drawingMode,
  onRequestClose,
}: DrawingToolProps) {
  const [menuOpen, setMenuOpen] = useState(false);

  const finish = useCallback(() => {
    if (drawingMode === "polygon" && drawingPoints.length < 3) return;

    let info: ShapeInfo | null = null;

    if (drawingMode === "polygon") {
      info = {
        polygon: {
          type: "Polygon",
          coordinates: [[...drawingPoints, drawingPoints[0]]],
        },
        shapeType: "polygon",
      };
    } else if (drawingMode === "rectangle" && drawingPoints.length === 3) {
      const polygon = createRectanglePolygon(
        drawingPoints[0],
        drawingPoints[1],
        drawingPoints[2]
      );
      const ring = polygon.coordinates[0] as [number, number][];
      info = {
        polygon,
        shapeType: "rectangle",
        shapeParams: {
          rectangleCorners: [ring[0], ring[1], ring[2], ring[3]],
        },
      };
    } else if (drawingMode === "circle" && drawingPoints.length === 2) {
      const [center, edge] = drawingPoints;
      const radius = Math.hypot(edge[0] - center[0], edge[1] - center[1]);
      info = {
        polygon: createCirclePolygon(center, edge),
        shapeType: "circle",
        shapeParams: { circleCenter: center, circleRadius: radius },
      };
    }

    if (info) onComplete(info);
  }, [drawingMode, drawingPoints, onComplete]);

  useEffect(() => {
    if (!isDrawing) return;

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Enter") {
        e.preventDefault();
        if (drawingMode === "polygon" && drawingPoints.length >= 3) {
          onRequestClose?.() ?? finish();
        } else {
          finish();
        }
      } else if (e.key === "Escape") {
        onCancelDraw();
      } else if ((e.key === "z" || e.key === "Z") && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        onUndoPoint();
      }
    };

    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    isDrawing,
    drawingMode,
    drawingPoints.length,
    finish,
    onCancelDraw,
    onUndoPoint,
    onRequestClose,
  ]);

  const areaLabel = useMemo(() => {
    if (drawingMode !== "polygon" || drawingPoints.length < 3) return null;
    try {
      return formatAreaHa(
        calculatePolygonArea({
          type: "Polygon",
          coordinates: [[...drawingPoints, drawingPoints[0]]],
        })
      );
    } catch {
      return null;
    }
  }, [drawingMode, drawingPoints]);

  const canClose =
    (drawingMode === "polygon" && drawingPoints.length >= 3) ||
    (drawingMode === "rectangle" && drawingPoints.length >= 3) ||
    (drawingMode === "circle" && drawingPoints.length >= 2);

  if (!isDrawing) {
    return (
      <div className="flex flex-col gap-2.5">
        <button
          type="button"
          onClick={() => setMenuOpen((o) => !o)}
          className={`px-4 py-2.5 text-xs font-medium rounded-md border transition-colors ${
            menuOpen
              ? "bg-surface-3 text-foreground border-muted"
              : "bg-surface-2 text-foreground border-border hover:bg-surface-3"
          }`}
        >
          <span className="flex items-center gap-2 font-display uppercase tracking-wider">
            Survey boundary
            <span className="text-[10px] opacity-60">{menuOpen ? "▲" : "▼"}</span>
          </span>
        </button>

        {menuOpen && (
          <div className="flex gap-1.5">
            {(Object.keys(MODE_META) as DrawingMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => {
                  onStartDraw(mode);
                  setMenuOpen(false);
                }}
                className="flex-1 px-3 py-2 text-xs font-medium bg-surface-2 hover:bg-surface-3 text-foreground rounded-md border border-border transition-colors"
              >
                {MODE_META[mode].label}
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="bg-surface-1/95 border border-border rounded-lg p-3 min-w-[260px] shadow-lg">
      <div className="flex items-center gap-2 mb-2">
        <span className="font-display text-sm font-semibold text-foreground tracking-wider uppercase">
          {MODE_META[drawingMode].label}
        </span>
        <span
          className="text-[10px] px-1.5 py-0.5 rounded border animate-pulse"
          style={{
            background: "rgba(214, 162, 76, 0.12)",
            color: "var(--accent)",
            borderColor: "rgba(214, 162, 76, 0.5)",
          }}
        >
          Surveying
        </span>
      </div>

      <p className="text-[11px] text-muted mb-2 leading-snug">
        {MODE_META[drawingMode].instruction}
      </p>

      <div className="font-mono text-[10px] px-2 py-1.5 bg-surface-2 text-foreground rounded mb-3 border border-border">
        stakes {drawingPoints.length}
        {areaLabel ? ` · ${areaLabel}` : ""}
        {drawingMode === "polygon" && drawingPoints.length >= 3
          ? " · close boundary ready"
          : ""}
      </div>

      <div className="flex flex-col gap-2">
        <button
          type="button"
          onClick={onUndoPoint}
          disabled={drawingPoints.length === 0}
          className="w-full px-3 py-2.5 text-xs font-display uppercase tracking-wider font-medium bg-surface-2 hover:bg-surface-3 text-foreground disabled:opacity-40 rounded-md border border-border transition-colors"
        >
          Undo last stake
        </button>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={finish}
            disabled={!canClose}
            className="flex-1 px-3 py-2.5 text-xs font-display uppercase tracking-wider font-medium rounded-md border transition-colors disabled:opacity-40"
            style={{
              background: "rgba(76, 122, 94, 0.22)",
              color: "var(--survey-green)",
              borderColor: "rgba(76, 122, 94, 0.7)",
            }}
          >
            Close boundary
          </button>
          <button
            type="button"
            onClick={onCancelDraw}
            className="px-3 py-2.5 text-xs font-display uppercase tracking-wider font-medium rounded-md border transition-colors"
            style={{
              background: "rgba(193, 67, 43, 0.18)",
              color: "var(--redline)",
              borderColor: "rgba(193, 67, 43, 0.55)",
            }}
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
