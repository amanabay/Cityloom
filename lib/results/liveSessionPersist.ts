// Persist the live map session so navigating to /plan/[id] and back
// keeps parcels, camera, and the committed plan.
//
// Restore is gated by a sessionStorage flag set only when intentionally
// leaving the map for the plan story page. That way:
//   - Fresh app load / new tab  → clean slate (no auto Diff/plan)
//   - Plan page → back to map  → restore session
//   - New session / clear      → wipe persist + flag

import type { CityState, PlanningSession, BenchmarkScore } from "@/lib/all_types";
import type { CostSummaryPayload } from "@/components/map/useNegotiationSession";

const LIVE_KEY = "cityloom-live-session-v1";
/** Set only when navigating map → plan story; consumed once on map mount. */
const RESTORE_FLAG = "cityloom-restore-on-map";

export interface LiveSessionPersist {
  version: 1;
  savedAt: string;
  sessionId: string;
  brief: string;
  areaId: string | null;
  areaName?: string;
  cityState: CityState;
  sessionStatus: PlanningSession["status"];
  committedProposals: Array<{
    agent: string;
    parcel_id: string;
    action: string;
    rationale: string;
    proposed_type?: string;
    proposed_height?: number;
    changed: boolean;
  }>;
  currentReport: string | null;
  currentScore: BenchmarkScore | null;
  baselineScore: BenchmarkScore | null;
  originalScore: BenchmarkScore | null;
  costSummary: CostSummaryPayload | null;
  groundingClean: number;
  groundingWarned: number;
  revisionCycles: number;
  activeLens?: string;
  viewState?: {
    longitude: number;
    latitude: number;
    zoom: number;
    pitch?: number;
    bearing?: number;
  };
  areaBbox?: [number, number, number, number];
}

export function saveLiveSession(data: LiveSessionPersist): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(LIVE_KEY, JSON.stringify(data));
  } catch (e) {
    console.warn("[liveSessionPersist] save failed", e);
  }
}

export function loadLiveSession(): LiveSessionPersist | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(LIVE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LiveSessionPersist;
    if (parsed.version !== 1 || !parsed.sessionId || !parsed.cityState) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearLiveSession(): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(LIVE_KEY);
    sessionStorage.removeItem(RESTORE_FLAG);
  } catch {
    /* ignore */
  }
}

/**
 * Call right before router.push(/plan/...) so the next map mount restores.
 * Uses sessionStorage so a full browser refresh of `/` stays a clean slate.
 */
export function markExpectMapRestore(): void {
  if (typeof window === "undefined") return;
  try {
    sessionStorage.setItem(RESTORE_FLAG, "1");
  } catch {
    /* ignore */
  }
}

/**
 * True once if we should hydrate from localStorage on this map mount.
 * Consumes the flag so a later refresh does not re-restore.
 */
export function consumeExpectMapRestore(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const v = sessionStorage.getItem(RESTORE_FLAG);
    if (v === "1") {
      sessionStorage.removeItem(RESTORE_FLAG);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function hasLiveSession(): boolean {
  return loadLiveSession() != null;
}

const CAMERA_HINT_KEY = "cityloom-camera-hint";

/** Optional camera hint written by the plan story page when live session is thin. */
export function saveCameraHint(hint: {
  longitude: number;
  latitude: number;
  zoom?: number;
}): void {
  if (typeof window === "undefined") return;
  try {
    sessionStorage.setItem(CAMERA_HINT_KEY, JSON.stringify(hint));
  } catch {
    /* ignore */
  }
}

export function consumeCameraHint(): {
  longitude: number;
  latitude: number;
  zoom?: number;
} | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(CAMERA_HINT_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(CAMERA_HINT_KEY);
    const parsed = JSON.parse(raw) as {
      longitude?: number;
      latitude?: number;
      zoom?: number;
    };
    if (
      !Number.isFinite(parsed.longitude) ||
      !Number.isFinite(parsed.latitude)
    ) {
      return null;
    }
    return {
      longitude: Number(parsed.longitude),
      latitude: Number(parsed.latitude),
      zoom: Number.isFinite(parsed.zoom) ? Number(parsed.zoom) : undefined,
    };
  } catch {
    return null;
  }
}
