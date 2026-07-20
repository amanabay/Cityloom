// Server-side session manager for SSE-streamed negotiation sessions.
//
// Each session stores:
//   - The original brief, parcels, and adjacency
//   - An EventEmitter that the negotiation runner pushes events to
//   - An AbortController for graceful interruption
//   - A redirectBrief field for mid-session brief revision
//
// The SSE endpoint (GET /api/cityloom/:sessionId/stream) subscribes to
// the emitter and forwards events as Server-Sent Events.
// The interrupt endpoint (POST .../interrupt) calls abort().
// The redirect endpoint (POST .../redirect) sets a new brief.
//
// Sessions are cleaned up via TTL (30 min after creation).

import { EventEmitter } from "events";
import type { Parcel } from "@/lib/all_types";
import { saveSession, loadSession, deleteSession } from "./redisSessionStore";

// ── Event types streamed to the client via SSE ──────────────────────────

export interface SSEProposalEvent {
  agent: string;
  proposals: Array<{
    parcel_id: string;
    action: string;
    proposed_type?: string;
    proposed_height?: number;
    budget_impact: number;
    rationale: string;
    grounding_warning?: boolean;
    cited_mcp_calls: Array<{
      tool: string;
      parameters: Record<string, unknown>;
      returned_value: string;
    }>;
  }>;
  rationale: string;
  groundingStats: { clean: number; warned: number };
}

export interface SSERoundEvent {
  round: number;
  proposals: Array<{
    agent: string;
    parcel_id: string;
    rationale: string;
    /** Drives desaturation in volumetric conflict blend. */
    grounding_warning?: boolean;
    proposed_type?: string;
    proposed_height?: number;
  }>;
  conflicts: Array<{
    id: string;
    parcel_id: string;
    agents_involved: string[];
    conflict_type: string;
    round: number;
    /** Plain-language description of what's actually being contested.
     *  Built from conflict_type + proposal data — no LLM call needed. */
    tension_narration?: string;
  }>;
  resolutions: Array<{
    conflict_id: string;
    winner: string;
    method: string;
    /** Plain-language reason the losing proposal was rejected. */
    rejection_narration?: string;
  }>;
}

export interface SSECommitEvent {
  proposals: Array<{
    agent: string;
    parcel_id: string;
    action: string;
    rationale: string;
    proposed_type?: string;
    proposed_height?: number;
    /** True when proposed_type differs from the original ingested OSM type, OR
     *  proposed_height differs from the original by more than 0.5m.
     *  Computed server-side where the original state is still available.
     *  Drives the distinct highlight treatment in useProposalLayer. */
    changed: boolean;
  }>;
  report: string;
}

export interface SSEScoreEvent {
  total_score: number;
  violations: number;
  green_pct: number;
  budget_used: number;
  diversity_index: number;
  coverage_score: number;
  street_connectivity: number;
  building_density: number;
  insights: Array<{ title: string; description: string; type: "positive" | "neutral" | "caution"; confidence: "high" | "medium" | "low" }>;
}

export interface SSECitizenEvent {
  critiques: Array<{
    persona: string;
    sentiment: string;
    concerns: string[];
    suggestions: string[];
  }>;
}

// Union of all possible SSE event payloads
export type SSESessionEvent =
  | { type: "connection"; status: "connected"; sessionId: string }
  | { type: "status"; message: string }
  | { type: "parcels_created"; count: number }
  | { type: "brief_decomposed"; instructionCount: number }
  /** Predictive contestedness intensity per parcel (drives conflict heatmap). */
  | {
      type: "contestedness_map";
      parcels: Array<{
        parcel_id: string;
        score: number;
        intensity: number;
        priority: boolean;
      }>;
    }
  | { type: "agent_proposals"; data: SSEProposalEvent }
  | { type: "grounding_report"; clean: number; warned: number; total: number }
  | { type: "negotiation_start"; proposalCount: number; agentCount: number }
  | { type: "negotiation_round"; data: SSERoundEvent }
  | { type: "negotiation_complete"; rounds: number; endedEarly: boolean; finalCount: number }
  | { type: "commit"; data: SSECommitEvent }
  | { type: "score"; data: SSEScoreEvent }
  | { type: "citizen_critiques"; data: SSECitizenEvent }
  | {
      type: "cost_summary";
      multiagent: {
        tokens: number;
        api_calls: number;
        estimated_usd: number;
        cached_tokens?: number;
        cache_creation_tokens?: number;
        cache_hit_rate?: number;
        token_savings_from_cache?: number;
        json_ok?: number;
        json_repaired?: number;
        json_failed?: number;
        malformed_json_rate?: number;
      };
      baseline: {
        tokens: number;
        api_calls: number;
        estimated_usd: number;
        cached_tokens?: number;
        cache_hit_rate?: number;
        malformed_json_rate?: number;
      };
      /** Model IDs used this session (judge-visible stack sophistication). */
      models?: {
        domain: string;
        coordinator: string;
        citizen: string;
      };
      /** Grounding + MCP telemetry from domain agents. */
      telemetry?: {
        grounding_clean: number;
        grounding_warned: number;
        mcp_prefetch_count: number;
        tool_call_count: number;
      };
    }
  | {
      type: "baseline_score";
      data: SSEScoreEvent;
      /** Parcel-level solo-agent outcomes for Baseline vs Negotiated swipe */
      proposals?: Array<{
        parcel_id: string;
        action: string;
        proposed_type?: string;
        proposed_height?: number;
        budget_impact?: number;
        rationale?: string;
      }>;
    }
  | { type: "original_score"; data: SSEScoreEvent }
  | { type: "complete" }
  | { type: "error"; message: string }
  | { type: "redirected"; brief: string }
  /** Client reconnected to a session that already finished. Do not hang. */
  | {
      type: "session_ended";
      sessionId: string;
      status: "completed" | "error" | "interrupted";
      message: string;
    }
  /** Stretch B: pause pipeline for human council vote on a conflict. */
  | {
      type: "council_vote";
      conflict_id: string;
      parcel_id: string;
      conflict_type: string;
      round: number;
      tension_narration?: string;
      candidates: Array<{
        agent: string;
        action: string;
        proposed_type?: string;
        proposed_height?: number;
        budget_impact: number;
        rationale: string;
        grounding_warning?: boolean;
      }>;
      /** Seconds until auto-fallback if no human pick. */
      timeout_sec: number;
    }
  | {
      type: "council_vote_resolved";
      conflict_id: string;
      winner: string;
      method: "human_vote" | "timeout_fallback";
    };

// ── Session data ─────────────────────────────────────────────────────────

export interface NegotiationSession {
  id: string;
  brief: string;
  redirectBrief: string | null;
  parcels: Parcel[];
  adjacency: Record<string, string[]>;
  emitter: EventEmitter;
  abortController: AbortController;
  status: "pending" | "running" | "completed" | "error" | "interrupted";
  createdAt: number;
  /**
   * When true, the next domain-agent LLM call fails on purpose so the
   * [FALLBACK] recovery path is visible on stage. Consumed once per flag.
   */
  forceFallbackOnce: boolean;
  /** Pending human council votes: conflict_id → resolver */
  pendingCouncilVotes: Map<
    string,
    {
      resolve: (winner: string | null) => void;
      candidates: string[];
    }
  >;
}

// ── Manager ──────────────────────────────────────────────────────────────

const SESSION_TTL_MS = 30 * 60 * 1000; // 30 minutes

const sessions = new Map<string, NegotiationSession>();

function cleanupExpired(): void {
  const now = Date.now();
  for (const [id, session] of sessions) {
    if (now - session.createdAt > SESSION_TTL_MS) {
      session.abortController.abort();
      session.emitter.removeAllListeners();
      deleteSession(id); // remove from Redis too
      sessions.delete(id);
    }
  }
}

// Run cleanup every 5 minutes
setInterval(cleanupExpired, 5 * 60 * 1000);

/**
 * Create a new negotiation session.
 * Persists to Redis asynchronously (non-blocking — fire-and-forget).
 */
export function createSession(
  brief: string,
  parcels: Parcel[],
  adjacency: Record<string, string[]>
): NegotiationSession {
  const session: NegotiationSession = {
    id: crypto.randomUUID(),
    brief,
    redirectBrief: null,
    parcels,
    adjacency,
    emitter: new EventEmitter(),
    abortController: new AbortController(),
    status: "pending",
    createdAt: Date.now(),
    forceFallbackOnce: false,
    pendingCouncilVotes: new Map(),
  };
  sessions.set(session.id, session);
  // Fire-and-forget Redis persistence
  saveSession(session.id, {
    brief: session.brief,
    status: session.status,
    stateJson: JSON.stringify({
      parcels: session.parcels,
      adjacency: session.adjacency,
      constraints: {
        budget_cap: 1_000_000_000,
        budget_spent: 0,
        green_space_min_pct: 15,
        max_height: 100,
        target_density: "medium",
      },
      event_log: [],
      round: 0,
      conflicts: [],
      resolutions: [],
    }),
    createdAt: session.createdAt,
  });
  return session;
}

/**
 * Get a session by ID, falling back to Redis if the in-memory store
 * doesn't have it (e.g. after a server restart).  Restoration from Redis
 * is best-effort — the session will have its stored data but no active
 * EventEmitter/AbortController (the SSE client will need to reconnect).
 */
export async function getSession(id: string): Promise<NegotiationSession | undefined> {
  const existing = sessions.get(id);
  if (existing) return existing;

  // Try Redis fallback
  try {
    const saved = await loadSession(id);
    if (!saved) return undefined;

    const parsed = JSON.parse(saved.stateJson);
    const session: NegotiationSession = {
      id,
      brief: saved.brief,
      redirectBrief: null,
      parcels: parsed.parcels ?? [],
      adjacency: parsed.adjacency ?? {},
      emitter: new EventEmitter(),
      abortController: new AbortController(),
      status: (saved.status as NegotiationSession["status"]) ?? "pending",
      createdAt: saved.createdAt,
      forceFallbackOnce: false,
      pendingCouncilVotes: new Map(),
    };
    sessions.set(id, session);
    return session;
  } catch {
    return undefined;
  }
}

/**
 * Persist a session status change to Redis.
 * Accepts an optional stateJson (serialized CityState) to capture the
 * evolving pipeline state; if omitted, serializes the initial empty state.
 */
export async function persistSessionStatus(id: string, status: string, stateJson?: string): Promise<void> {
  const session = sessions.get(id);
  if (!session) return;
  session.status = status as NegotiationSession["status"];
  await saveSession(id, {
    brief: session.brief,
    status: session.status,
    stateJson: stateJson ?? JSON.stringify({
      parcels: session.parcels,
      adjacency: session.adjacency,
      constraints: {
        budget_cap: 1_000_000_000,
        budget_spent: 0,
        green_space_min_pct: 15,
        max_height: 100,
        target_density: "medium",
      },
      event_log: [],
      round: 0,
      conflicts: [],
      resolutions: [],
    }),
    createdAt: session.createdAt,
  });
}

/**
 * Update the brief for a running session (redirect).
 */
export async function redirectSession(id: string, newBrief: string): Promise<NegotiationSession | undefined> {
  const session = await getSession(id);
  if (!session) return undefined;
  session.redirectBrief = newBrief;
  session.emitter.emit("event", {
    type: "redirected",
    brief: newBrief,
  } satisfies SSESessionEvent);
  // Persist the redirect to Redis
  saveSession(id, {
    brief: session.brief,
    status: session.status,
    stateJson: JSON.stringify({
      parcels: session.parcels,
      adjacency: session.adjacency,
      constraints: {
        budget_cap: 1_000_000_000,
        budget_spent: 0,
        green_space_min_pct: 15,
        max_height: 100,
        target_density: "medium",
      },
      event_log: [],
      round: 0,
      conflicts: [],
      resolutions: [],
    }),
    createdAt: session.createdAt,
  });
  return session;
}

/**
 * Interrupt (abort) a running session.
 */
export async function interruptSession(id: string): Promise<NegotiationSession | undefined> {
  const session = await getSession(id);
  if (!session) return undefined;
  session.abortController.abort();
  session.status = "interrupted";
  await persistSessionStatus(id, "interrupted");
  return session;
}

/**
 * Arm a one-shot simulated LLM failure so the next domain agent emits [FALLBACK]
 * proposals. Used for stage demos of error recovery.
 */
export async function armDemoFailure(id: string): Promise<NegotiationSession | undefined> {
  const session = await getSession(id);
  if (!session) return undefined;
  if (
    session.status === "completed" ||
    session.status === "interrupted" ||
    session.status === "error"
  ) {
    return session;
  }
  session.forceFallbackOnce = true;
  session.emitter.emit("event", {
    type: "status",
    message:
      "Demo failure armed — next domain agent will use [FALLBACK] recovery path.",
  } satisfies SSESessionEvent);
  return session;
}

const DEFAULT_COUNCIL_TIMEOUT_MS = 90_000;

/**
 * Pause the negotiation runner until the user picks a winner (or timeout).
 * Emits `council_vote` SSE; client POSTs to /council-vote to resolve.
 */
export function waitForCouncilVote(
  session: NegotiationSession,
  args: {
    conflict_id: string;
    parcel_id: string;
    conflict_type: string;
    round: number;
    tension_narration?: string;
    candidates: Array<{
      agent: string;
      action: string;
      proposed_type?: string;
      proposed_height?: number;
      budget_impact: number;
      rationale: string;
      grounding_warning?: boolean;
    }>;
    timeoutMs?: number;
  }
): Promise<string | null> {
  const timeoutMs = args.timeoutMs ?? DEFAULT_COUNCIL_TIMEOUT_MS;

  return new Promise((resolve) => {
    if (!session.pendingCouncilVotes) {
      session.pendingCouncilVotes = new Map();
    }
    const existing = session.pendingCouncilVotes.get(args.conflict_id);
    if (existing) existing.resolve(null);

    const timer = setTimeout(() => {
      session.pendingCouncilVotes.delete(args.conflict_id);
      session.emitter.emit("event", {
        type: "council_vote_resolved",
        conflict_id: args.conflict_id,
        winner: "",
        method: "timeout_fallback",
      } satisfies SSESessionEvent);
      resolve(null);
    }, timeoutMs);

    session.pendingCouncilVotes.set(args.conflict_id, {
      candidates: args.candidates.map((c) => c.agent),
      resolve: (winner) => {
        clearTimeout(timer);
        session.pendingCouncilVotes.delete(args.conflict_id);
        if (winner) {
          session.emitter.emit("event", {
            type: "council_vote_resolved",
            conflict_id: args.conflict_id,
            winner,
            method: "human_vote",
          } satisfies SSESessionEvent);
        }
        resolve(winner);
      },
    });

    session.emitter.emit("event", {
      type: "council_vote",
      conflict_id: args.conflict_id,
      parcel_id: args.parcel_id,
      conflict_type: args.conflict_type,
      round: args.round,
      tension_narration: args.tension_narration,
      candidates: args.candidates,
      timeout_sec: Math.round(timeoutMs / 1000),
    } satisfies SSESessionEvent);
  });
}

/**
 * Resolve a pending council vote from the API route.
 */
export function submitCouncilVote(
  sessionId: string,
  conflictId: string,
  winnerAgent: string
): boolean {
  const session = sessions.get(sessionId);
  if (!session?.pendingCouncilVotes) return false;
  const pending = session.pendingCouncilVotes.get(conflictId);
  if (!pending) return false;
  if (!pending.candidates.includes(winnerAgent)) return false;
  pending.resolve(winnerAgent);
  return true;
}

/**
 * Remove a session and clean up listeners.
 */
export async function removeSession(id: string): Promise<void> {
  const session = await getSession(id);
  if (session) {
    session.abortController.abort();
    session.emitter.removeAllListeners();
    sessions.delete(id);
  }
  deleteSession(id);
}
