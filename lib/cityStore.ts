"use client";

import { create } from "zustand";
import type { GeoJSON, Polygon } from "geojson";
import type { CityState, PlanningSession } from "./all_types";
import type { LayerData } from "./geo/types";

const DEFAULT_CONSTRAINTS = {
  budget_cap: 1_000_000_000,
  budget_spent: 0,
  green_space_min_pct: 15,
  max_height: 100,
  target_density: "medium",
};

function emptyState(): CityState {
  return {
    parcels: [],
    original_parcels: [],
    adjacency: {},
    constraints: { ...DEFAULT_CONSTRAINTS },
    event_log: [],
    round: 0,
    conflicts: [],
    resolutions: [],
  };
}

// ── Area / Ingestion state ──

export interface SelectedArea {
  id: string;
  name: string;
  polygon: Polygon;
  bbox: [number, number, number, number];
  /** Map<layerId, LayerData> — ingested OSM data per layer */
  layerData: Map<string, LayerData>;
  status: "drawing" | "ingesting" | "ready" | "error";
  progress: { loaded: number; total: number };
  error?: string;
}

// ── Store interface ───────────────────────────────────────────────────────

interface CityStore {
  // Session
  session: PlanningSession | null;
  loading: boolean;
  error: string | null;

  createSession: (brief: string) => void;
  setState: (state: CityState) => void;
  appendEvent: (event: PlanningSession["state"]["event_log"][0]) => void;
  setLoading: (loading: boolean) => void;
  setError: (error: string | null) => void;
  reset: () => void;
  exportEventLog: () => string;

  // Area / Ingestion
  areas: SelectedArea[];
  activeAreaId: string | null;
  /** The points the user has clicked during drawing */
  drawingPoints: [number, number][];
  isDrawingMode: boolean;

  addArea: (polygon: Polygon, bbox: [number, number, number, number]) => string;
  removeArea: (areaId: string) => void;
  setActiveAreaId: (areaId: string | null) => void;
  clearAreas: () => void;
  updateAreaLayerData: (areaId: string, layerId: string, data: LayerData) => void;
  setAreaProgress: (areaId: string, loaded: number, total: number) => void;
  setAreaStatus: (areaId: string, status: SelectedArea["status"], error?: string) => void;

  // Layer visibility — tracks which layers are hidden (empty = all visible)
  hiddenLayerIds: string[];
  toggleLayerHidden: (layerId: string) => void;
  setHiddenLayers: (ids: string[]) => void;

  setDrawingPoints: (pts: [number, number][]) => void;
  addDrawingPoint: (pt: [number, number]) => void;
  updateDrawingPoint: (index: number, pt: [number, number]) => void;
  insertDrawingPoint: (index: number, pt: [number, number]) => void;
  removeDrawingPoint: (index: number) => void;
  setIsDrawingMode: (v: boolean) => void;
}

// ── Impl ──────────────────────────────────────────────────────────────────

export const useCityStore = create<CityStore>((set, get) => ({
  // Session
  session: null,
  loading: false,
  error: null,

  createSession: (brief: string) => {
    const session: PlanningSession = {
      id: crypto.randomUUID(),
      brief,
      state: emptyState(),
      status: "ingesting",
      created_at: new Date().toISOString(),
    };
    set({ session, loading: false, error: null });
  },

  setState: (state: CityState) => {
    const session = get().session;
    if (!session) return;
    set({ session: { ...session, state } });
  },

  appendEvent: (event) => {
    const cur = get().session;
    if (!cur) return;
    cur.state.event_log = [...cur.state.event_log, event];
    set({ session: { ...cur } });
  },

  setLoading: (loading) => set({ loading }),
  setError: (error) => set({ error, loading: false }),

  reset: () => set({ session: null, loading: false, error: null, areas: [], activeAreaId: null, isDrawingMode: false, drawingPoints: [] }),

  exportEventLog: () => {
    const cur = get().session;
    if (!cur) return "null";
    // Fix #18: Wrap the event log in a schema-versioned envelope so
    // replay files exported today don't silently break if the Event
    // shape changes in a future release.
    const payload = {
      version: 1,
      exported_at: new Date().toISOString(),
      session_id: cur.id,
      brief: cur.brief,
      events: cur.state.event_log,
    };
    return JSON.stringify(payload, null, 2);
  },

  // Area / Ingestion
  areas: [],
  activeAreaId: null,
  drawingPoints: [],
  isDrawingMode: false,

  addArea: (polygon: Polygon, bbox: [number, number, number, number]) => {
    const id = `area-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    const area: SelectedArea = {
      id,
      name: `Area ${get().areas.length + 1}`,
      polygon,
      bbox,
      layerData: new Map(),
      status: "ingesting",
      progress: { loaded: 0, total: 0 },
    };
    set((s) => ({
      areas: [...s.areas, area],
      activeAreaId: id,
      isDrawingMode: false,
      drawingPoints: [],
    }));
    return id;
  },

  removeArea: (areaId: string) =>
    set((state) => {
      const newAreas = state.areas.filter((a) => a.id !== areaId);
      const newActive = state.activeAreaId === areaId
        ? (newAreas[0]?.id ?? null)
        : state.activeAreaId;
      return { areas: newAreas, activeAreaId: newActive };
    }),

  setActiveAreaId: (areaId) => set({ activeAreaId: areaId }),

  clearAreas: () => set({ areas: [], activeAreaId: null, isDrawingMode: false, drawingPoints: [] }),

  updateAreaLayerData: (areaId, layerId, data) =>
    set((state) => {
      const idx = state.areas.findIndex((a) => a.id === areaId);
      if (idx === -1) return state;
      const newAreas = [...state.areas];
      const newMap = new Map(newAreas[idx].layerData);
      newMap.set(layerId, data);
      newAreas[idx] = { ...newAreas[idx], layerData: newMap };
      return { areas: newAreas };
    }),

  setAreaProgress: (areaId, loaded, total) =>
    set((state) => {
      const idx = state.areas.findIndex((a) => a.id === areaId);
      if (idx === -1) return state;
      const newAreas = [...state.areas];
      newAreas[idx] = { ...newAreas[idx], progress: { loaded, total } };
      return { areas: newAreas };
    }),

  setAreaStatus: (areaId, status, error) =>
    set((state) => {
      const idx = state.areas.findIndex((a) => a.id === areaId);
      if (idx === -1) return state;
      const newAreas = [...state.areas];
      newAreas[idx] = { ...newAreas[idx], status, error };
      return { areas: newAreas };
    }),

  setDrawingPoints: (pts) => set({ drawingPoints: pts }),
  addDrawingPoint: (pt) => set((s) => ({ drawingPoints: [...s.drawingPoints, pt] })),
  updateDrawingPoint: (index, pt) =>
    set((s) => {
      if (index < 0 || index >= s.drawingPoints.length) return s;
      const next = [...s.drawingPoints];
      next[index] = pt;
      return { drawingPoints: next };
    }),
  insertDrawingPoint: (index, pt) =>
    set((s) => {
      const next = [...s.drawingPoints];
      next.splice(index, 0, pt);
      return { drawingPoints: next };
    }),
  removeDrawingPoint: (index) =>
    set((s) => {
      if (index < 0 || index >= s.drawingPoints.length) return s;
      return {
        drawingPoints: s.drawingPoints.filter((_, i) => i !== index),
      };
    }),
  setIsDrawingMode: (v) => set({ isDrawingMode: v }),

  // Layer visibility (hidden list — empty = all visible)
  hiddenLayerIds: [],
  toggleLayerHidden: (layerId) =>
    set((state) => {
      const isHidden = state.hiddenLayerIds.includes(layerId);
      return {
        hiddenLayerIds: isHidden
          ? state.hiddenLayerIds.filter((id) => id !== layerId)
          : [...state.hiddenLayerIds, layerId],
      };
    }),
  setHiddenLayers: (ids) => set({ hiddenLayerIds: ids }),
}));
