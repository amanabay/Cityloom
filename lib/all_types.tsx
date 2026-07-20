// Cityloom Data Schema — source of truth for all types.
// lib/geo/types.ts holds OSM ingestion/metrics layer types.
// This file defines the core Cityloom domain model.

import type { GeoJSON } from "geojson";

// ── Parcel ────────────────────────────────────────────────────────────────

export type ParcelType =
  | "empty"
  | "residential"
  | "commercial"
  | "park"
  | "road"
  | "civic";

/** A single real-estate parcel, derived from an ingested OSM feature */
export interface Parcel {
  id: string;
  geometry: GeoJSON.Polygon;
  centroid: [number, number];
  type: ParcelType;
  owner: string | null;
  height: number;
  locked: boolean;
  osm_tags: Record<string, string>;
  /**
   * How land-use type was assigned at ingest.
   * building_tag = confirmed OSM building=*; poi_join / landuse_fallback =
   * inferred (lower confidence, like grounding_warning visually).
   */
  classification_source?:
    | "building_tag"
    | "footprint_tags"
    | "poi_join"
    | "landuse_fallback"
    | "soft_residential"
    | "other_default"
    | "layer";
  /** True when type was inferred (POI/landuse/other), not direct building=* */
  classification_inferred?: boolean;
}

// ── Constraints ───────────────────────────────────────────────────────────

export interface Constraints {
  budget_cap: number;
  budget_spent: number;
  green_space_min_pct: number;
  max_height: number;
  target_density: string;
}

// ── Events (append-only log) ──────────────────────────────────────────────

export type EventType =
  | "proposal"
  | "conflict_raised"
  | "negotiation_round"
  | "vote"
  | "resolution"
  | "commit"
  | "citizen_critique"
  | "human_vote"
  | "mcp_call"
  | "priority_parcels_selected";

export interface Event {
  type: EventType;
  agent: string;
  payload: Record<string, unknown>;
  round: number;
  timestamp: string;
  /** Set when validate_grounding flags a proposal/conflict whose
   *  cited_mcp_calls don't match any real request/response captured this
   *  round. Not a rejection — just visible in the log and UI. */
  grounding_warning?: boolean;
}

// ── MCP Grounding ─────────────────────────────────────────────────────────

/** A single MCP tool call cited by a proposal/conflict rationale. */
export interface McpCitation {
  tool: string;
  parameters: Record<string, unknown>;
  /** LLM may emit string or number — grounding coerces before compare. */
  returned_value: string | number | boolean | null;
}

/** A recorded MCP request/response pair used by validate_grounding to
 *  check whether a citation refers to a call that actually happened. */
export interface McpCallRecord {
  agent: string;
  tool: string;
  parameters: Record<string, unknown>;
  response: unknown;
  round: number;
  timestamp: string;
}

// ── Conflicts ─────────────────────────────────────────────────────────────

export type ConflictType =
  | "same_parcel"
  | "budget_overrun"
  | "green_space_violation"
  | "height_violation"
  | "broken_connectivity";

export interface Conflict {
  id: string;
  parcel_id: string;
  agents_involved: string[];
  conflict_type: ConflictType;
  round: number;
  /** Plain-language description of the disagreement, built server-side from
   *  proposal data — no LLM required. Shown in ChatPanel and hover tooltips
   *  on the volumetric conflict blend. */
  tension_narration?: string;
}

// ── Resolutions ───────────────────────────────────────────────────────────

export type ResolutionMethod = "vote" | "weighted_formula" | "concession";

export interface Resolution {
  conflict_id: string;
  winner: string;
  method: ResolutionMethod;
  details: string;
}

// ── Proposals ─────────────────────────────────────────────────────────────

export interface ProposalAction {
  parcel_id: string;
  /**
   * `no_change` = leave the parcel at its ingested state (DEFAULT expectation
   * unless a citable deficiency or brief-driven need justifies a real change).
   */
  action: "develop" | "rezone" | "reserve" | "infrastructure" | "no_change";
  proposed_type?: ParcelType;
  proposed_height?: number;
  budget_impact: number;
  rationale: string;
  /** MCP tool calls the rationale depends on. Non-empty is required for any
   *  rationale that references a constraint (height/setback/adjacency/etc).
   *  See lib/agent/validate_grounding.ts. */
  cited_mcp_calls: McpCitation[];
  /** Set by validate_grounding when a cited call cannot be matched against
   *  a real MCP request/response captured this round. */
  grounding_warning?: boolean;
  /**
   * Set when Transportation rationale text implies modifying road/path
   * geometry rather than a building-level action (auditable flag — proposal
   * is kept, not silently dropped).
   */
  transport_vocab_flag?: boolean;
}

// ── City State ────────────────────────────────────────────────────────────

export interface CityState {
  /**
   * Working parcel set. May be mutated on commit (type/height/owner/locked).
   * Never use this as the Diff-lens "before" baseline after commit.
   */
  parcels: Parcel[];
  /**
   * Immutable snapshot of parcels at session start (ingested OSM state).
   * Set once when the session is created; never mutated by negotiation or
   * commit. Source of truth for Diff lens EXISTING side, GeoJSON
   * original_type/height, and proposal "old → new" labels.
   */
  original_parcels: Parcel[];
  adjacency: Record<string, string[]>;
  constraints: Constraints;
  event_log: Event[];
  round: number;
  conflicts: Conflict[];
  resolutions: Resolution[];
}

/** Deep-clone a parcel array (structured snapshot for original_parcels). */
export function cloneParcels(parcels: Parcel[]): Parcel[] {
  return JSON.parse(JSON.stringify(parcels)) as Parcel[];
}

// ── Session ───────────────────────────────────────────────────────────────

export interface PlanningSession {
  id: string;
  brief: string;
  state: CityState;
  status: "ingesting" | "ready" | "negotiating" | "committed" | "error";
  created_at: string;
}

// ── Benchmark ─────────────────────────────────────────────────────────────

export interface BenchmarkScore {
  total_score: number;
  violations: number;
  green_pct: number;
  budget_used: number;
  diversity_index: number;
  coverage_score: number;
  street_connectivity: number;
  building_density: number;
}

export interface BenchmarkRun {
  brief_id: string;
  baseline: BenchmarkScore;
  multiagent: BenchmarkScore;
  revision_cycles: number;
  violations_diff: number;
  baseline_cost: { tokens: number; api_calls: number };
  multiagent_cost: { tokens: number; api_calls: number };
}

// ── Agent Constants ───────────────────────────────────────────────────────

export type AgentRole =
  | "coordinator"
  | "zoning"
  | "transportation"
  | "sustainability"
  | "economic"
  | "citizen";

export const AGENT_NAMES: Record<AgentRole, string> = {
  coordinator: "Coordinator",
  zoning: "Zoning",
  transportation: "Transportation",
  sustainability: "Sustainability",
  economic: "Economic",
  citizen: "Citizen",
};

export const MAX_ROUNDS = 3;
export const DEFAULT_WEIGHTS = {
  zoning: 0.2,
  transportation: 0.2,
  sustainability: 0.2,
  economic: 0.2,
  coordinator: 0.2,
};
