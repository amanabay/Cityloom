// Stretch A — client-side hand-place validation + apply.
// Uses the same detectConflicts rules engine as agent proposals.

import type {
  CityState,
  Parcel,
  ParcelType,
  ProposalAction,
  Event,
} from "@/lib/all_types";
import { detectConflicts } from "./rules_engine";

export interface HandPlaceResult {
  ok: boolean;
  error?: string;
  conflicts?: string[];
  nextState?: CityState;
  proposal?: {
    parcel_id: string;
    agent: string;
    action: string;
    proposed_type?: ParcelType;
    proposed_height?: number;
    rationale: string;
    changed: boolean;
  };
  event?: Event;
}

function actionKind(type: ParcelType): ProposalAction["action"] {
  if (type === "park") return "reserve";
  if (type === "road") return "infrastructure";
  return "develop";
}

/**
 * Validate and apply a user hand-place after a commission plan.
 *
 * Unlocked parcels: normal placement.
 * Locked parcels: allowed as a **council override** of the agent plan
 * (Stretch A UX — otherwise every negotiated parcel is unclickable).
 *
 * budget_impact is 0 so placements don't silently blow the session budget;
 * height / green / connectivity still go through the rules engine. For
 * overrides we unlock the parcel for conflict checks, then re-lock as user.
 */
export function applyHandPlace(args: {
  state: CityState;
  parcelId: string;
  proposed_type: ParcelType;
  proposed_height: number;
  /** When true (default), locked commission parcels can be overridden. */
  allowOverride?: boolean;
}): HandPlaceResult {
  const {
    state,
    parcelId,
    proposed_type,
    proposed_height,
    allowOverride = true,
  } = args;
  const parcel = state.parcels.find((p) => p.id === parcelId);
  if (!parcel) {
    return { ok: false, error: "Parcel not found on the current map." };
  }
  const isOverride = parcel.locked;
  if (isOverride && !allowOverride) {
    return {
      ok: false,
      error:
        "That parcel is locked by the committed plan. Enable override or pick an open block.",
    };
  }

  const action: ProposalAction = {
    parcel_id: parcelId,
    action: actionKind(proposed_type),
    proposed_type,
    proposed_height,
    budget_impact: 0,
    rationale: isOverride
      ? `Council override: ${proposed_type}${
          proposed_height ? ` @ ${proposed_height}m` : ""
        } (replaces agent plan on this parcel)`
      : `Human hand-place: ${proposed_type}${
          proposed_height ? ` @ ${proposed_height}m` : ""
        }`,
    cited_mcp_calls: [],
  };

  // Rules engine treats locked parcels as non-modifiable for agent proposals;
  // for user override, check against a temporarily unlocked clone.
  const parcelsForCheck = isOverride
    ? state.parcels.map((p) =>
        p.id === parcelId ? { ...p, locked: false } : p
      )
    : state.parcels;

  const conflicts = detectConflicts({
    proposals: [{ agent: "user", action }],
    parcels: parcelsForCheck,
    adjacency: state.adjacency,
    constraints: state.constraints,
    currentRound: state.round,
  }).filter((c) => c.conflict_type !== "same_parcel"); // user sole claim

  if (conflicts.length > 0) {
    return {
      ok: false,
      error: `Rules engine blocked this place: ${conflicts
        .map((c) => c.conflict_type.replace(/_/g, " "))
        .join(", ")}`,
      conflicts: conflicts.map((c) => c.conflict_type),
    };
  }

  const prevType = parcel.type;
  const prevHeight = parcel.height;
  const nextParcels: Parcel[] = state.parcels.map((p) => {
    if (p.id !== parcelId) return p;
    return {
      ...p,
      type: proposed_type,
      height: proposed_height,
      owner: "user",
      locked: true,
    };
  });

  const event: Event = {
    type: "proposal",
    agent: "user",
    payload: {
      parcel_id: parcelId,
      action: action.action,
      proposed_type,
      proposed_height,
      budget_impact: 0,
      rationale: action.rationale,
      hand_place: true,
      council_override: isOverride,
    },
    round: state.round,
    timestamp: new Date().toISOString(),
  };

  const nextState: CityState = {
    ...state,
    parcels: nextParcels,
    event_log: [...state.event_log, event],
  };

  const changed =
    prevType !== proposed_type ||
    Math.abs((prevHeight ?? 0) - proposed_height) > 0.5;

  return {
    ok: true,
    nextState,
    event,
    proposal: {
      parcel_id: parcelId,
      agent: "user",
      action: action.action,
      proposed_type,
      proposed_height,
      rationale: action.rationale,
      changed,
    },
  };
}
