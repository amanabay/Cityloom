/**
 * High-detail 2D plan map from parcel polygons for PDF export.
 * Prefer this when WebGL capture is low-res or empty — full footprints,
 * type colors, edges, optional change highlights.
 */

import type { Parcel } from "@/lib/all_types";

const TYPE_FILL: Record<string, string> = {
  residential: "rgba(255,170,120,0.88)",
  commercial: "rgba(64,156,255,0.88)",
  park: "rgba(46,180,90,0.9)",
  road: "rgba(170,175,210,0.8)",
  civic: "rgba(160,145,120,0.88)",
  empty: "rgba(50,70,95,0.55)",
};

const TYPE_STROKE: Record<string, string> = {
  residential: "rgba(255,210,170,0.9)",
  commercial: "rgba(140,200,255,0.95)",
  park: "rgba(120,230,150,0.95)",
  road: "rgba(200,205,230,0.7)",
  civic: "rgba(210,195,170,0.85)",
  empty: "rgba(100,130,160,0.5)",
};

type LngLat = [number, number];

function asLngLat(c: unknown): LngLat | null {
  if (!Array.isArray(c) || c.length < 2) return null;
  const lng = Number(c[0]);
  const lat = Number(c[1]);
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
  return [lng, lat];
}

function ringCoords(geometry: Parcel["geometry"]): LngLat[][] {
  if (!geometry) return [];
  const raw = geometry as {
    type: string;
    coordinates: unknown;
  };
  if (raw.type === "Polygon" && Array.isArray(raw.coordinates)) {
    return (raw.coordinates as unknown[][]).map((ring) =>
      (ring as unknown[]).map(asLngLat).filter((p): p is LngLat => p != null)
    );
  }
  if (raw.type === "MultiPolygon" && Array.isArray(raw.coordinates)) {
    return (raw.coordinates as unknown[][][]).flatMap((poly) =>
      poly.map((ring) =>
        (ring as unknown[]).map(asLngLat).filter((p): p is LngLat => p != null)
      )
    );
  }
  return [];
}

export function drawParcelMiniMap(
  parcels: Array<{
    geometry: Parcel["geometry"];
    type?: string;
    height?: number;
    id?: string;
    changed?: boolean;
  }>,
  opts?: {
    width?: number;
    height?: number;
    background?: string;
    title?: string;
    /** Highlight parcels flagged changed with survey-green stroke */
    emphasizeChanged?: boolean;
  }
): HTMLCanvasElement | null {
  if (typeof document === "undefined" || parcels.length === 0) return null;

  // High resolution for print PDF
  const width = opts?.width ?? 2000;
  const height = opts?.height ?? 1500;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";

  // Dark blueprint ground + subtle grid
  ctx.fillStyle = opts?.background ?? "#0c121c";
  ctx.fillRect(0, 0, width, height);

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const p of parcels) {
    for (const ring of ringCoords(p.geometry)) {
      for (const c of ring) {
        minX = Math.min(minX, c[0]);
        maxX = Math.max(maxX, c[0]);
        minY = Math.min(minY, c[1]);
        maxY = Math.max(maxY, c[1]);
      }
    }
  }
  if (!Number.isFinite(minX) || maxX <= minX || maxY <= minY) return canvas;

  const pad = 56;
  const sx = (width - pad * 2) / (maxX - minX);
  const sy = (height - pad * 2) / (maxY - minY);
  const scale = Math.min(sx, sy);

  // Soft grid in projected space
  ctx.strokeStyle = "rgba(76,122,94,0.08)";
  ctx.lineWidth = 1;
  const gridN = 12;
  for (let i = 0; i <= gridN; i++) {
    const t = i / gridN;
    ctx.beginPath();
    ctx.moveTo(pad + t * (width - pad * 2), pad);
    ctx.lineTo(pad + t * (width - pad * 2), height - pad);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(pad, pad + t * (height - pad * 2));
    ctx.lineTo(width - pad, pad + t * (height - pad * 2));
    ctx.stroke();
  }

  const project = (lng: number, lat: number): [number, number] => {
    const x = pad + (lng - minX) * scale;
    const y = height - pad - (lat - minY) * scale;
    return [x, y];
  };

  // Draw taller buildings first (paint order by height)
  const sorted = [...parcels].sort(
    (a, b) => (a.height ?? 0) - (b.height ?? 0)
  );

  for (const p of sorted) {
    const rings = ringCoords(p.geometry);
    const type = p.type ?? "empty";
    for (const ring of rings) {
      if (ring.length < 3) continue;
      ctx.beginPath();
      ring.forEach((c, i) => {
        const [x, y] = project(c[0], c[1]);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.closePath();
      ctx.fillStyle = TYPE_FILL[type] ?? TYPE_FILL.empty;
      ctx.fill();
      if (opts?.emphasizeChanged && p.changed) {
        ctx.strokeStyle = "rgba(76,122,94,1)";
        ctx.lineWidth = 2.5;
      } else {
        ctx.strokeStyle = TYPE_STROKE[type] ?? "rgba(232,236,244,0.35)";
        ctx.lineWidth = 1.1;
      }
      ctx.stroke();
    }
  }

  // Legend
  const legendTypes = [
    "residential",
    "commercial",
    "park",
    "road",
    "civic",
  ] as const;
  let lx = pad;
  const ly = height - 22;
  ctx.font = "500 16px system-ui,sans-serif";
  for (const t of legendTypes) {
    ctx.fillStyle = TYPE_FILL[t];
    ctx.fillRect(lx, ly - 12, 14, 14);
    ctx.strokeStyle = TYPE_STROKE[t];
    ctx.strokeRect(lx, ly - 12, 14, 14);
    ctx.fillStyle = "rgba(232,236,244,0.75)";
    ctx.fillText(t, lx + 18, ly);
    lx += 18 + ctx.measureText(t).width + 18;
  }

  ctx.fillStyle = "rgba(232,236,244,0.85)";
  ctx.font = "600 22px system-ui,sans-serif";
  ctx.fillText(
    opts?.title ?? `Plan map · ${parcels.length} parcels`,
    pad,
    34
  );

  return canvas;
}
