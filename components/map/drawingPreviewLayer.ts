// Survey-stake drawing preview for Cityloom.
// Polygon fill + stake markers + optional mid-edge ghosts for insert.

import { PolygonLayer, ScatterplotLayer, PathLayer } from "@deck.gl/layers";
import type { DrawingMode } from "@/components/map/DrawingTool";

// Token RGB
const AMBER: [number, number, number, number] = [214, 162, 76, 230];
const AMBER_SOFT: [number, number, number, number] = [214, 162, 76, 50];
const AMBER_LINE: [number, number, number, number] = [214, 162, 76, 220];
const PAPER: [number, number, number, number] = [237, 235, 227, 220];
const INK: [number, number, number, number] = [22, 50, 79, 200];
const REDLINE: [number, number, number, number] = [193, 67, 43, 230];
const SURVEY: [number, number, number, number] = [76, 122, 94, 200];

export interface DrawingEditState {
  /** Point index being dragged, or null */
  dragIndex: number | null;
  /** Edge index (0 = between 0-1) for mid-point ghost, or null */
  hoverEdge: number | null;
  /** Point flashing redline after delete */
  deleteFlashIndex: number | null;
  /** Cursor world coords for live rubber-band */
  cursorLngLat: [number, number] | null;
}

function buildPreviewRing(
  points: [number, number][],
  mode: DrawingMode,
  cursor: [number, number] | null
): [number, number][] | null {
  if (points.length === 0 && !cursor) return null;

  if (mode === "polygon") {
    const ring = [...points];
    if (cursor && points.length >= 1) ring.push(cursor);
    if (ring.length >= 3) {
      // close for fill preview
      return [...ring, ring[0]];
    }
    if (ring.length >= 2) return ring;
    return null;
  }

  if (mode === "rectangle") {
    if (points.length === 3) {
      const [o, e, w] = points;
      const vx = e[0] - o[0],
        vy = e[1] - o[1];
      const wx = w[0] - o[0],
        wy = w[1] - o[1];
      const dot = wx * vx + wy * vy;
      const lenSq = vx * vx + vy * vy;
      const scale = lenSq > 0 ? dot / lenSq : 0;
      const px = wx - scale * vx,
        py = wy - scale * vy;
      return [o, e, [e[0] + px, e[1] + py], [o[0] + px, o[1] + py], o];
    }
    if (points.length === 2) return [points[0], points[1]];
    if (points.length === 1 && cursor) return [points[0], cursor];
    return null;
  }

  if (mode === "circle" && points.length >= 1) {
    const c = points[0];
    const ePt = points[1] ?? cursor;
    if (!ePt) return null;
    const r = Math.sqrt((ePt[0] - c[0]) ** 2 + (ePt[1] - c[1]) ** 2);
    const lcf = Math.cos((c[1] * Math.PI) / 180);
    const pts: [number, number][] = [];
    for (let i = 0; i <= 32; i++) {
      const a = (i / 32) * 2 * Math.PI;
      pts.push([c[0] + (r * Math.cos(a)) / lcf, c[1] + r * Math.sin(a)]);
    }
    return pts;
  }

  return null;
}

/**
 * Returns deck.gl layers for the active drawing session.
 */
export function createDrawingPreviewLayers(
  points: [number, number][],
  mode: DrawingMode,
  edit: DrawingEditState = {
    dragIndex: null,
    hoverEdge: null,
    deleteFlashIndex: null,
    cursorLngLat: null,
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): any[] {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const layers: any[] = [];
  const ring = buildPreviewRing(points, mode, edit.cursorLngLat);

  if (ring && ring.length >= 2) {
    const closed = ring.length >= 4 && mode === "polygon";
    layers.push(
      new PolygonLayer({
        id: "drawing-preview-fill",
        data: closed || mode !== "polygon" ? [{ polygon: [ring] }] : [],
        getPolygon: (d: { polygon: [number, number][][] }) => d.polygon,
        getFillColor: AMBER_SOFT,
        getLineColor: AMBER_LINE,
        getLineWidth: 2.5,
        lineWidthUnits: "pixels" as const,
        stroked: true,
        filled: true,
        pickable: false,
      })
    );

    // Edge path always (including open polyline)
    layers.push(
      new PathLayer({
        id: "drawing-preview-path",
        data: [{ path: ring }],
        getPath: (d: { path: [number, number][] }) => d.path,
        getColor: AMBER_LINE,
        getWidth: 2.5,
        widthUnits: "pixels" as const,
        pickable: false,
      })
    );
  }

  // Survey-stake points (ScatterplotLayer double-ring ≈ stake head)
  if (points.length > 0) {
    layers.push(
      new ScatterplotLayer({
        id: "drawing-stakes",
        data: points.map((p, i) => ({
          position: p,
          index: i,
          isFirst: i === 0,
          isActive: edit.dragIndex === i,
          isFlash: edit.deleteFlashIndex === i,
          canClose: mode === "polygon" && points.length >= 3 && i === 0,
        })),
        getPosition: (d: { position: [number, number] }) => d.position,
        getRadius: (d: { isActive: boolean; canClose: boolean }) =>
          d.canClose ? 9 : d.isActive ? 8 : 6,
        radiusUnits: "pixels" as const,
        getFillColor: (d: {
          isFlash: boolean;
          isActive: boolean;
          canClose: boolean;
          isFirst: boolean;
        }) => {
          if (d.isFlash) return REDLINE;
          if (d.isActive) return AMBER;
          if (d.canClose) return SURVEY;
          if (d.isFirst) return PAPER;
          return INK;
        },
        getLineColor: (d: { canClose: boolean; isFlash: boolean }) =>
          d.isFlash ? REDLINE : d.canClose ? SURVEY : AMBER,
        lineWidthMinPixels: 2,
        stroked: true,
        filled: true,
        pickable: true,
        autoHighlight: true,
        // Pulse-ish: larger outline on close target
        updateTriggers: {
          getFillColor: [edit.dragIndex, edit.deleteFlashIndex, points.length],
          getRadius: [edit.dragIndex, points.length],
        },
      })
    );
  }

  // Mid-edge ghost stakes (polygon only, one edge at a time on hover)
  if (
    mode === "polygon" &&
    edit.hoverEdge !== null &&
    points.length >= 2 &&
    edit.dragIndex === null
  ) {
    const i = edit.hoverEdge;
    const a = points[i];
    const b = points[(i + 1) % points.length];
    // Only close ring for midpoints when we already have 3+ points
    if (a && b && (i + 1 < points.length || points.length >= 3)) {
      const mid: [number, number] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      layers.push(
        new ScatterplotLayer({
          id: "drawing-mid-ghost",
          data: [{ position: mid, edgeIndex: i }],
          getPosition: (d: { position: [number, number] }) => d.position,
          getRadius: 5,
          radiusUnits: "pixels" as const,
          getFillColor: [214, 162, 76, 80],
          getLineColor: AMBER,
          lineWidthMinPixels: 1.5,
          stroked: true,
          filled: true,
          pickable: true,
        })
      );
    }
  }

  return layers;
}

/** @deprecated use createDrawingPreviewLayers */
export function createDrawingPreviewLayer(
  points: [number, number][],
  mode: DrawingMode
) {
  const layers = createDrawingPreviewLayers(points, mode);
  return layers[0] ?? null;
}
