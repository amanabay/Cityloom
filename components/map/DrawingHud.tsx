"use client";

// Live coordinate + measurement HUD while drawing (IBM Plex Mono).
// Shows area and point count live during polygon/rectangle/circle draw.

import { useMemo } from "react";
import type { DrawingMode } from "./DrawingTool";
import { calculatePolygonArea } from "@/lib/geo/geometryUtils";
import { Z } from "./constants";

interface DrawingHudProps {
  points: [number, number][];
  mode: DrawingMode;
  cursor: [number, number] | null;
  screenPos?: { x: number; y: number } | null;
}

function formatCoord(n: number): string {
  return n.toFixed(5);
}

function formatAreaM2(m2: number): string {
  if (m2 < 1_000) return `${m2.toFixed(0)} m²`;
  if (m2 < 10_000) return `${(m2 / 10_000).toFixed(2)} ha`;
  return `${(m2 / 1_000_000).toFixed(3)} km²`;
}

export default function DrawingHud({
  points,
  mode,
  cursor,
  screenPos,
}: DrawingHudProps) {
  const areaLabel = useMemo(() => {
    if (mode !== "polygon" || points.length < 3) return null;
    try {
      const ring = [...points, points[0]];
      const km2 = calculatePolygonArea({
        type: "Polygon",
        coordinates: [ring],
      });
      return formatAreaM2(km2 * 1_000_000);
    } catch {
      return null;
    }
  }, [points, mode]);

  const tip = cursor ?? (points.length > 0 ? points[points.length - 1] : null);
  if (!tip && points.length === 0) return null;

  const style: React.CSSProperties = screenPos
    ? {
        left: Math.min(
          screenPos.x + 14,
          typeof window !== "undefined" ? window.innerWidth - 200 : 400
        ),
        top: Math.max(8, screenPos.y - 8),
        zIndex: Z.OVERLAY_TOAST,
      }
    : {
        left: 16,
        bottom: 80,
        zIndex: Z.OVERLAY_TOAST,
      };

  return (
    <div
      className="absolute pointer-events-none rounded border border-border bg-surface-1/95 px-2.5 py-1.5 shadow-lg backdrop-blur-sm"
      style={style}
    >
      <div className="font-display text-[8px] uppercase tracking-widest text-muted mb-0.5">
        Survey readout
      </div>
      {tip && (
        <div className="font-mono text-[10px] text-foreground leading-relaxed">
          {formatCoord(tip[0])}°, {formatCoord(tip[1])}°
        </div>
      )}
      <div className="font-mono text-[9px] text-muted mt-0.5">
        pts {points.length}
        {areaLabel ? ` · area ${areaLabel}` : ""}
        {mode === "polygon" && points.length >= 3
          ? " · Enter or click first stake to close"
          : ""}
      </div>
    </div>
  );
}
