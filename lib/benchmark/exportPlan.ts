// exportPlan.ts — Convert a committed Cityloom plan into a standard GeoJSON
// FeatureCollection suitable for import into QGIS, Mapbox, kepler.gl, etc.
//
// One Feature per committed parcel. Properties preserve enough of the
// negotiation outcome to be readable outside the app: original vs. new
// type, height, owning agent, rationale, action.

import type { CityState } from "@/lib/all_types";

export interface CommittedProposalLite {
  agent: string;
  parcel_id: string;
  action: string;
  rationale: string;
  proposed_type?: string;
  proposed_height?: number;
  changed: boolean;
}

interface ExportPlanArgs {
  state: CityState | null;
  committedProposals: CommittedProposalLite[];
  /** Optional session identifier — written into the top-level FeatureCollection
   *  properties so downstream users can trace exports back to a specific run. */
  sessionId?: string;
  /** Optional original brief — written into top-level properties. */
  brief?: string;
}

export interface ExportedPlan {
  type: "FeatureCollection";
  features: Array<{
    type: "Feature";
    geometry: GeoJSON.Polygon;
    properties: Record<string, unknown>;
  }>;
  properties: {
    cityloom_export_version: "1";
    session_id?: string;
    brief?: string;
    exported_at: string;
    total_parcels: number;
    changed_parcels: number;
  };
}

/**
 * Build a GeoJSON FeatureCollection of the committed plan. Parcels that
 * were never touched by the negotiation are omitted; only committed
 * proposals appear.  If a proposal's parcel_id has no matching geometry
 * (should never happen post-Task S1 fix, but defensive), that entry is
 * skipped.
 */
export function buildPlanGeoJSON(args: ExportPlanArgs): ExportedPlan {
  const { state, committedProposals, sessionId, brief } = args;

  const features: ExportedPlan["features"] = [];
  let changedCount = 0;

  // Prefer frozen original_parcels for baseline type/height. Fall back to
  // working parcels only when the snapshot is missing (legacy sessions).
  const originals =
    state?.original_parcels && state.original_parcels.length > 0
      ? state.original_parcels
      : state?.parcels ?? [];
  const originalById = new Map(originals.map((p) => [p.id, p]));
  const workingById = new Map((state?.parcels ?? []).map((p) => [p.id, p]));

  for (const proposal of committedProposals) {
    const original = originalById.get(proposal.parcel_id);
    const working = workingById.get(proposal.parcel_id);
    // Geometry can come from either; original is preferred for stability
    const geometrySource = original ?? working;
    if (!geometrySource) continue;

    if (proposal.changed) changedCount++;

    const originalType = original?.type ?? working?.type ?? "empty";
    const originalHeight = original?.height ?? working?.height ?? 0;

    features.push({
      type: "Feature",
      geometry: geometrySource.geometry,
      properties: {
        parcel_id: proposal.parcel_id,
        agent: proposal.agent,
        action: proposal.action,
        original_type: originalType,
        original_height: originalHeight,
        proposed_type: proposal.proposed_type ?? originalType,
        proposed_height: proposal.proposed_height ?? originalHeight,
        changed: proposal.changed,
        rationale: proposal.rationale,
      },
    });
  }

  return {
    type: "FeatureCollection",
    features,
    properties: {
      cityloom_export_version: "1",
      session_id: sessionId,
      brief,
      exported_at: new Date().toISOString(),
      total_parcels: features.length,
      changed_parcels: changedCount,
    },
  };
}

/**
 * Trigger a browser download of the committed plan as a `.geojson` file.
 * Client-side only — do not call from the server.
 */
export function downloadPlanGeoJSON(args: ExportPlanArgs, filename?: string): void {
  if (typeof window === "undefined") {
    throw new Error("downloadPlanGeoJSON must be called from the browser");
  }

  const plan = buildPlanGeoJSON(args);
  if (plan.features.length < args.committedProposals.length) {
    console.warn(
      `[exportPlan] ${args.committedProposals.length - plan.features.length} of ` +
      `${args.committedProposals.length} committed proposals had no matching parcel ` +
      `geometry and were omitted from the export.`
    );
  }
  const blob = new Blob([JSON.stringify(plan, null, 2)], {
    type: "application/geo+json",
  });
  const url = URL.createObjectURL(blob);

  const a = document.createElement("a");
  a.href = url;
  // Include time (HHMMSS) so repeated same-day exports don't collide.
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
  a.download = filename ?? `cityloom-plan-${stamp}.geojson`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
