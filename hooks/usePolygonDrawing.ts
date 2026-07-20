/**
 * Cityloom study-area drawing state.
 *
 * Manages polygon / rectangle / circle stake sequences, screen→lnglat
 * unprojection via deck.gl WebMercatorViewport, and drag-vs-tap detection
 * so map pan does not drop accidental stakes.
 */

"use client";

import { useState, useCallback, useRef } from "react";
import { WebMercatorViewport } from "@deck.gl/core";
import type { Polygon } from "geojson";
import type { ShapeInfo, DrawingMode } from "@/components/map/DrawingTool";

const MOUSE_DRAG_PX = 5;
const TOUCH_DRAG_PX = 10;

export interface ViewSnapshot {
  longitude: number;
  latitude: number;
  zoom: number;
  pitch: number;
  bearing: number;
}

interface UsePolygonDrawingOptions {
  onComplete?: (shape: ShapeInfo) => void;
}

interface UsePolygonDrawingReturn {
  shape: ShapeInfo | null;
  drawing: boolean;
  drawingMode: DrawingMode;
  drawingPoints: [number, number][];
  startDrawing: (mode?: DrawingMode) => void;
  addPoint: (
    screenX: number,
    screenY: number,
    containerElement: HTMLDivElement | null,
    viewState: ViewSnapshot
  ) => void;
  undoLastPoint: () => void;
  completeDrawing: () => Polygon | null;
  cancelDrawing: () => void;
  clearShape: () => void;
  handlePointerStart: (x: number, y: number, isTouch: boolean) => void;
  isDrag: (endX: number, endY: number) => boolean;
  clearPointerStart: () => void;
}

function maxStakesFor(mode: DrawingMode): number {
  if (mode === "circle") return 2;
  if (mode === "rectangle") return 3;
  return Number.POSITIVE_INFINITY;
}

function unprojectClick(
  screenX: number,
  screenY: number,
  el: HTMLDivElement,
  view: ViewSnapshot
): [number, number] {
  const rect = el.getBoundingClientRect();
  const viewport = new WebMercatorViewport({
    width: rect.width,
    height: rect.height,
    longitude: view.longitude,
    latitude: view.latitude,
    zoom: view.zoom,
    pitch: view.pitch,
    bearing: view.bearing,
  });
  const [lng, lat] = viewport.unproject([
    screenX - rect.left,
    screenY - rect.top,
  ]);
  return [lng, lat];
}

function closedPolygon(points: [number, number][]): Polygon {
  return {
    type: "Polygon",
    coordinates: [[...points, points[0]]],
  };
}

export function usePolygonDrawing(
  options: UsePolygonDrawingOptions = {}
): UsePolygonDrawingReturn {
  const [shape, setShape] = useState<ShapeInfo | null>(null);
  const [drawing, setDrawing] = useState(false);
  const [drawingMode, setDrawingMode] = useState<DrawingMode>("polygon");
  const [drawingPoints, setDrawingPoints] = useState<[number, number][]>([]);
  const pointerOrigin = useRef<{
    x: number;
    y: number;
    isTouch: boolean;
  } | null>(null);

  const startDrawing = useCallback((mode?: DrawingMode) => {
    if (mode) setDrawingMode(mode);
    setDrawing(true);
    setDrawingPoints([]);
    setShape(null);
  }, []);

  const handlePointerStart = useCallback(
    (x: number, y: number, isTouch: boolean) => {
      pointerOrigin.current = { x, y, isTouch };
    },
    []
  );

  const isDrag = useCallback((endX: number, endY: number): boolean => {
    const origin = pointerOrigin.current;
    if (!origin) return false;
    const dx = endX - origin.x;
    const dy = endY - origin.y;
    const dist = Math.hypot(dx, dy);
    const threshold = origin.isTouch ? TOUCH_DRAG_PX : MOUSE_DRAG_PX;
    return dist > threshold;
  }, []);

  const clearPointerStart = useCallback(() => {
    pointerOrigin.current = null;
  }, []);

  const addPoint = useCallback(
    (
      screenX: number,
      screenY: number,
      containerElement: HTMLDivElement | null,
      viewState: ViewSnapshot
    ) => {
      if (!containerElement) return;

      const lngLat = unprojectClick(
        screenX,
        screenY,
        containerElement,
        viewState
      );
      const cap = maxStakesFor(drawingMode);

      setDrawingPoints((prev) => {
        let next: [number, number][];
        if (prev.length >= cap) {
          // Replace last stake (live edge / radius for rect & circle)
          next = [...prev.slice(0, -1), lngLat];
        } else {
          next = [...prev, lngLat];
        }

        if (next.length >= 3 && drawingMode === "polygon") {
          setShape({
            polygon: closedPolygon(next),
            shapeType: "polygon",
          });
        }

        return next;
      });
    },
    [drawingMode]
  );

  const undoLastPoint = useCallback(() => {
    setDrawingPoints((prev) => prev.slice(0, -1));
  }, []);

  const completeDrawing = useCallback((): Polygon | null => {
    if (drawingPoints.length < 3) {
      setDrawing(false);
      setDrawingPoints([]);
      setShape(null);
      return null;
    }

    const polygon = closedPolygon(drawingPoints);
    const info: ShapeInfo = {
      polygon,
      shapeType: drawingMode,
    };
    setShape(info);
    setDrawing(false);
    setDrawingPoints([]);
    options.onComplete?.(info);
    return polygon;
  }, [drawingPoints, drawingMode, options]);

  const cancelDrawing = useCallback(() => {
    setDrawing(false);
    setDrawingPoints([]);
    setShape(null);
  }, []);

  const clearShape = useCallback(() => {
    setShape(null);
  }, []);

  return {
    shape,
    drawing,
    drawingMode,
    drawingPoints,
    startDrawing,
    addPoint,
    undoLastPoint,
    completeDrawing,
    cancelDrawing,
    clearShape,
    handlePointerStart,
    isDrag,
    clearPointerStart,
  };
}
