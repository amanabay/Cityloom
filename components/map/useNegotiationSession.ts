"use client";

// SSE negotiation session hook.
//
// Connects to GET /api/cityloom/:sessionId/stream and handles the richer
// SSESessionEvent types emitted by the server-side negotiation runner.
// Updates React state (feed, conflicts, proposals, score, insights, etc.)
// through the provided sinks.
//
// Usage from MapRenderer:
//   const session = useNegotiationSession(sessionId, { setFeed, setLiveConflicts, ... });

import { useEffect, useRef, useCallback } from "react";
import type { Conflict, Parcel } from "@/lib/all_types";
import type { FeedItem } from "./streamTypes";
import type { SSESessionEvent } from "@/lib/server/sessionManager";

export interface CompletionSummary {
  proposals: number;
  citizenSupport: number;
  citizenTotal: number;
  citizenOppose: number;
}

export interface ProposalWithParcel {
  agent: string;
  parcel: Parcel;
  rationale: string;
  grounding_warning?: boolean;
  proposed_type?: string;
  proposed_height?: number;
}

export interface ContestednessParcel {
  parcel_id: string;
  score: number;
  intensity: number;
  priority: boolean;
}

export interface CostSummaryPayload {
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
  models?: {
    domain: string;
    coordinator: string;
    citizen: string;
  };
  telemetry?: {
    grounding_clean: number;
    grounding_warned: number;
    mcp_prefetch_count: number;
    tool_call_count: number;
  };
}

export interface NegotiationSessionSinks {
  appendFeed: (item: FeedItem) => void;
  setLiveConflicts: (c: Conflict[]) => void;
  setLiveProposalsByConflict: (
    p: Record<string, Array<ProposalWithParcel>>
  ) => void;
  setLiveResolvedByConflict: (r: Record<string, string>) => void;
  /** Resolution method per conflict_id (vote / concession / weighted_formula). */
  setResolvedMethods?: (m: Record<string, string>) => void;
  /** All proposals from all agents (not just conflicted ones), for map overlay */
  setAllProposals: (proposals: ProposalWithParcel[]) => void;
  setCommittedProposals: (p: Array<{ agent: string; parcel_id: string; action: string; rationale: string; proposed_type?: string; proposed_height?: number; changed: boolean }>) => void;
  /** Snapshot last fight for delayed clear + replay button */
  setLastConflictSnapshot?: (s: {
    conflicts: Conflict[];
    proposals: Record<
      string,
      Array<{
        agent: string;
        parcel: Parcel;
        rationale: string;
        grounding_warning?: boolean;
      }>
    >;
    resolved: Record<string, string>;
    methods: Record<string, string>;
  } | null) => void;
  setCurrentReport: (r: string | null) => void;
  setCurrentScore: (score: { total_score: number; violations: number; green_pct: number; budget_used: number; diversity_index: number; coverage_score: number; street_connectivity: number; building_density: number } | null) => void;
  setBaselineScore: (score: { total_score: number; violations: number; green_pct: number; budget_used: number; diversity_index: number; coverage_score: number; street_connectivity: number; building_density: number } | null) => void;
  setBaselineProposals?: (
    p: Array<{
      parcel_id: string;
      action: string;
      proposed_type?: string;
      proposed_height?: number;
      budget_impact?: number;
      rationale?: string;
    }>
  ) => void;
  setOriginalScore: (score: { total_score: number; violations: number; green_pct: number; budget_used: number; diversity_index: number; coverage_score: number; street_connectivity: number; building_density: number } | null) => void;
  setCostSummary: (summary: CostSummaryPayload | null) => void;
  setRevisionCycles?: (n: number) => void;
  setGroundingStats?: (clean: number, warned: number) => void;
  setCurrentInsights: (insights: Array<{ title: string; description: string; type: "positive" | "neutral" | "caution"; confidence: "high" | "medium" | "low" }>) => void;
  setSessionStatus: (status: string) => void;
  setIsProcessing: (v: boolean) => void;
  onComplete: (summary: CompletionSummary) => void;
  /**
   * Apply winning proposals onto the live city parcel set so base map
   * colors / heights update (not only the overlay layer).
   */
  applyCommittedProposals?: (
    proposals: Array<{
      agent: string;
      parcel_id: string;
      action: string;
      rationale: string;
      proposed_type?: string;
      proposed_height?: number;
      changed: boolean;
    }>
  ) => void;
  parcelsById: Map<string, Parcel>;
  /** Server-computed contestedness intensity (heatmap base layer). */
  setContestednessMap?: (entries: ContestednessParcel[]) => void;
  /** Accumulate conflict hits per parcel across rounds (heatmap live signal). */
  recordConflictHits?: (parcelIds: string[]) => void;
  /** Reset heatmap accumulators at session start. */
  resetHeatmap?: () => void;
  /** Stretch B: human council vote request from server. */
  setCouncilVote?: (vote: {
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
    timeout_sec: number;
  } | null) => void;
  /** Live progress label for the processing overlay. */
  setPipelineProgress?: (label: string) => void;
  /** Living-phase citizen personas. */
  setCitizenCritiques?: (
    critiques: Array<{
      persona: string;
      sentiment: string;
      concerns: string[];
      suggestions: string[];
    }>
  ) => void;
}

/** Agents that have emitted proposals this session (module-level for event handler). */
let _agentsResponded = new Set<string>();
let _sessionTerminal = false;

export function useNegotiationSession(
  sessionId: string | null,
  sinks: NegotiationSessionSinks
) {
  const eventSourceRef = useRef<EventSource | null>(null);
  const sinksRef = useRef(sinks);
  sinksRef.current = sinks;
  /** Once true, refuse EventSource auto-reconnect (session is done). */
  const terminalRef = useRef(false);

  const disconnect = useCallback(() => {
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
      eventSourceRef.current = null;
    }
    sinksRef.current.setIsProcessing(false);
  }, []);

  const connect = useCallback(() => {
    if (!sessionId) return;
    if (terminalRef.current) return;

    if (eventSourceRef.current) {
      eventSourceRef.current.close();
    }

    const es = new EventSource(`/api/cityloom/${sessionId}/stream`);
    eventSourceRef.current = es;
    sinksRef.current.setIsProcessing(true);
    sinksRef.current.setPipelineProgress?.("Connecting to negotiation server…");

    es.onmessage = (e) => {
      try {
        const event = JSON.parse(e.data) as SSESessionEvent;
        handleEvent(event, sinksRef.current);

        // "complete" unblocks the UI but the runner may still emit baseline /
        // citizen events — keep the EventSource open until server ends stream.
        if (event.type === "complete") {
          // Prevent reconnect to a finished session id if ES drops mid-trail
          terminalRef.current = true;
          _sessionTerminal = true;
          sinksRef.current.setIsProcessing(false);
          // Do not es.close() here — cheap/full baseline may still arrive
        }

        // Hard terminal: close ES so browser will not auto-reconnect
        if (event.type === "error" || event.type === "session_ended") {
          terminalRef.current = true;
          _sessionTerminal = true;
          es.close();
          eventSourceRef.current = null;
          sinksRef.current.setIsProcessing(false);
        }
      } catch {
        // Ignore malformed messages (e.g. keepalive comments)
      }
    };

    es.onerror = () => {
      // Server closed cleanly after complete → treat as session done, no spin
      if (es.readyState === EventSource.CLOSED) {
        terminalRef.current = true;
        _sessionTerminal = true;
        eventSourceRef.current = null;
        sinksRef.current.setIsProcessing(false);
        return;
      }
      if (terminalRef.current || _sessionTerminal) {
        es.close();
        eventSourceRef.current = null;
        sinksRef.current.setIsProcessing(false);
        return;
      }
      // readyState CONNECTING = browser will retry
      if (es.readyState === EventSource.CONNECTING) {
        return;
      }
    };
  }, [sessionId]);

  useEffect(() => {
    terminalRef.current = false;
    _sessionTerminal = false;
    _agentsResponded = new Set();
    if (sessionId) {
      connect();
    }
    return () => disconnect();
  }, [sessionId, connect, disconnect]);

  return { connect, disconnect };
}

// ── Event handler ─────────────────────────────────────────────────────────

let _feedIdCounter = 0;

// Track latest citizen and proposal counts so they're available when the "complete" event fires.
// These are reset at the top of handleEvent in case a new pipeline starts.
let _latestCitizenSupport = 0;
let _latestCitizenOppose = 0;
let _latestCitizenTotal = 0;
let _latestProposalCount = 0;

// Track ALL proposals (from all agents) across events for the map overlay
let _allProposals: Array<{
  agent: string;
  parcel: Parcel;
  rationale: string;
  grounding_warning?: boolean;
  proposed_type?: string;
  proposed_height?: number;
}> = [];

// Parcel IDs already warned about (missing geometry) — prevents console spam
// when the same unmatched ID reappears every negotiation round.
const _warnedParcelIds = new Set<string>();

function handleEvent(event: SSESessionEvent, sinks: NegotiationSessionSinks) {
  // Reset counters on connection event (new pipeline run)
  if (event.type === "connection") {
    _latestCitizenSupport = 0;
    _latestCitizenOppose = 0;
    _latestCitizenTotal = 0;
    _latestProposalCount = 0;
    _allProposals = [];
    _agentsResponded = new Set();
    _warnedParcelIds.clear();
    sinks.resetHeatmap?.();
    sinks.setBaselineProposals?.([]);
    sinks.setRevisionCycles?.(0);
    sinks.setGroundingStats?.(0, 0);
    sinks.setPipelineProgress?.("Connected — starting pipeline…");
  }
  const now = new Date().toISOString();
  const seq = ++_feedIdCounter;
  const {
    appendFeed,
    setLiveConflicts,
    setLiveProposalsByConflict,
    setLiveResolvedByConflict,
    setCommittedProposals,
    setCurrentReport,
    setCurrentScore,
    setBaselineScore,
    setOriginalScore,
    setCostSummary,
    setCurrentInsights,
    setSessionStatus,
    parcelsById,
  } = sinks;

  switch (event.type) {
    case "connection":
      appendFeed({
        id: `sse-connect-${now}-${seq}`,
        type: "proposal",
        agent: "Cityloom",
        summary: `Connected to negotiation server (session ${event.sessionId}).`,
        timestamp: now,
        round: 0,
      });
      break;

    case "contestedness_map": {
      sinks.setContestednessMap?.(event.parcels);
      const priorityCount = event.parcels.filter((p) => p.priority).length;
      appendFeed({
        id: `contestedness-${now}-${seq}`,
        type: "proposal",
        agent: "Coordinator",
        summary: `Contestedness map ready — ${event.parcels.length} parcels scored, ${priorityCount} priority hotspots for multi-agent proposals.`,
        timestamp: now,
        round: 0,
      });
      break;
    }

    case "status":
      appendFeed({
        id: `sse-status-${now}-${seq}`,
        type: "proposal",
        agent: "Cityloom",
        summary: event.message,
        timestamp: now,
        round: 0,
      });
      sinks.setPipelineProgress?.(event.message);
      break;

    case "parcels_created":
      appendFeed({
        id: `parcels-${now}-${seq}`,
        type: "proposal",
        agent: "Cityloom",
        summary: `Created ${event.count} building parcels from the ingested data.`,
        timestamp: now,
        round: 0,
      });
      sinks.setPipelineProgress?.(`Parcels ready · ${event.count} buildings`);
      break;

    case "brief_decomposed":
      appendFeed({
        id: `decompose-${now}-${seq}`,
        type: "proposal",
        agent: "Coordinator",
        summary: `Decomposed brief into ${event.instructionCount} domain instructions.`,
        timestamp: now,
        round: 0,
      });
      sinks.setPipelineProgress?.(
        `Brief decomposed · ${event.instructionCount} domain agents`
      );
      break;

    case "agent_proposals": {
      const { agent, proposals: agentProps, rationale, groundingStats } = event.data;
      const aggCitations: Array<{
        tool: string;
        parameters: Record<string, unknown>;
        returned_value: string | number | boolean | null;
      }> = [];
      let anyWarning = false;
      for (const p of agentProps) {
        if (p.grounding_warning) anyWarning = true;
        for (const c of p.cited_mcp_calls) aggCitations.push(c);
      }

      const isFallback = /\[FALLBACK\]|fallback/i.test(rationale);
      _agentsResponded.add(agent.toLowerCase());
      sinks.setPipelineProgress?.(
        `Proposals · ${_agentsResponded.size}/4 agents responded`
      );
      appendFeed({
        id: `${agent}-${now}-${seq}`,
        type: "proposal",
        agent,
        summary: `${isFallback ? "⚠ FALLBACK · " : ""}${agent}: ${agentProps.length} proposals — ${rationale}`,
        timestamp: now,
        round: 0,
        cited_mcp_calls: aggCitations.slice(0, 6),
        grounding_warning: anyWarning || isFallback,
        detail: agentProps
          .slice(0, 3)
          .map((p) => {
            const cites = p.cited_mcp_calls
              .slice(0, 2)
              .map((c) => {
                const val = String(c.returned_value ?? "").slice(0, 30);
                return `${c.tool}=${val}`;
              })
              .join("; ");
            const flag = p.grounding_warning ? " ⚠ grounding" : "";
            return `- Parcel ${p.parcel_id}: ${p.action} ($${p.budget_impact})${flag}${cites ? ` [${cites}]` : ""}`;
          })
          .join("\n"),
      });

      // Accumulate proposals into the all-proposals overlay.
      // Warn on miss so mismatch between server parcel_ids and client ingested IDs is visible.
      // Dedup against _warnedParcelIds so repeated rounds don't spam the console.
      let missCount = 0;
      for (const p of agentProps) {
        const parcel = parcelsById.get(p.parcel_id);
        if (!parcel) {
          missCount++;
          if (!_warnedParcelIds.has(p.parcel_id)) {
            _warnedParcelIds.add(p.parcel_id);
            if (_warnedParcelIds.size <= 10) {
              console.warn(
                `[useNegotiationSession] agent_proposals: parcel_id "${p.parcel_id}" ` +
                `(agent=${agent}) not found in parcelsById (${parcelsById.size} entries). ` +
                `First 3 known IDs: ${[...parcelsById.keys()].slice(0, 3).join(", ")}`
              );
            }
          }
          continue;
        }
        _allProposals.push({
          agent,
          parcel,
          rationale: p.rationale,
          grounding_warning: p.grounding_warning,
          proposed_type: p.proposed_type,
          proposed_height: p.proposed_height,
        });
      }
      if (missCount > 0 && _warnedParcelIds.size > 10) {
        // Summarise instead of per-parcel spam past the first 10 unique IDs.
        console.warn(`[useNegotiationSession] agent_proposals: ${missCount} misses this event for agent=${agent} (${_warnedParcelIds.size} unique unmatched IDs total)`);
      }
      sinks.setAllProposals([..._allProposals]);
      break;
    }

    case "grounding_report":
      sinks.setGroundingStats?.(event.clean, event.warned);
      appendFeed({
        id: `grounding-${now}-${seq}`,
        type: "proposal",
        agent: "Coordinator",
        summary: `Grounding: ${event.clean}/${event.total} proposals cite verified MCP calls${event.warned > 0 ? ` — ${event.warned} flagged` : ""}.`,
        timestamp: now,
        round: 0,
      });
      break;

    case "negotiation_start":
      appendFeed({
        id: `negotiate-start-${now}-${seq}`,
        type: "proposal",
        agent: "Coordinator",
        summary: `Starting negotiation with ${event.proposalCount} proposals across ${event.agentCount} agents...`,
        timestamp: now,
        round: 0,
      });
      sinks.setPipelineProgress?.(
        `Negotiation · ${event.proposalCount} proposals from ${event.agentCount} agents`
      );
      break;

    case "negotiation_round": {
      const { round, conflicts, resolutions, proposals } = event.data;

      // Update live conflict state for volumetric conflict-blend layers
      const typedConflicts: Conflict[] = conflicts.map((c) => ({
        id: c.id,
        parcel_id: c.parcel_id,
        agents_involved: c.agents_involved,
        conflict_type: c.conflict_type as Conflict["conflict_type"],
        round: c.round,
        tension_narration: c.tension_narration,
      }));
      setLiveConflicts(typedConflicts);

      // Feed conflict hits into the heatmap accumulator (one hit per conflict per round)
      if (conflicts.length > 0) {
        sinks.recordConflictHits?.(conflicts.map((c) => c.parcel_id));
      }

      // Build proposals by conflict for volumetric blend layers
      const propsByConflict: Record<
        string,
        Array<{ agent: string; parcel: Parcel; rationale: string; grounding_warning?: boolean }>
      > = {};
      for (const c of conflicts) {
        const parcel = parcelsById.get(c.parcel_id);
        if (!parcel) {
          console.warn(
            `[useNegotiationSession] negotiation_round: conflict parcel_id "${c.parcel_id}" ` +
            `not found in parcelsById — conflict blend for this parcel will be empty.`
          );
          continue;
        }
        propsByConflict[c.id] = proposals
          .filter((p) => c.agents_involved.includes(p.agent) && p.parcel_id === c.parcel_id)
          .map((p) => ({
            agent: p.agent,
            parcel,
            rationale: p.rationale,
            grounding_warning: p.grounding_warning,
          }));
      }
      setLiveProposalsByConflict(propsByConflict);

      const resolvedMap: Record<string, string> = {};
      const methodMap: Record<string, string> = {};
      for (const r of resolutions) {
        resolvedMap[r.conflict_id] = r.winner;
        methodMap[r.conflict_id] = r.method;
      }
      setLiveResolvedByConflict(resolvedMap);
      sinks.setResolvedMethods?.(methodMap);

      // Snapshot for post-session "Replay last fight" (latest non-empty round)
      if (typedConflicts.length > 0) {
        sinks.setLastConflictSnapshot?.({
          conflicts: typedConflicts,
          proposals: propsByConflict,
          resolved: resolvedMap,
          methods: methodMap,
        });
      }

      // Update the all-proposals overlay with this round's proposals
      _allProposals = [];
      for (const p of proposals) {
        const parcel = parcelsById.get(p.parcel_id);
        if (!parcel) continue;
        _allProposals.push({
          agent: p.agent,
          parcel,
          rationale: p.rationale,
          grounding_warning: p.grounding_warning,
          proposed_type: p.proposed_type,
          proposed_height: p.proposed_height,
        });
      }
      sinks.setAllProposals([..._allProposals]);

      sinks.setRevisionCycles?.(round);
      sinks.setPipelineProgress?.(
        `Negotiation · Round ${round}/3 · ${conflicts.length} conflict${conflicts.length !== 1 ? "s" : ""}`
      );
      appendFeed({
        id: `negotiate-round-${round}-${now}-${seq}`,
        type: "negotiation_round",
        agent: "Coordinator",
        summary: `Rev ${round}: ${conflicts.length} conflict${conflicts.length !== 1 ? "s" : ""} detected, ${resolutions.length} resolved.`,
        timestamp: now,
        round,
        detail: [
          ...conflicts.map((c) => {
            const narration = c.tension_narration ? `\n  "${c.tension_narration}"` : "";
            return `- ${c.conflict_type} · ${c.parcel_id} (${c.agents_involved.join(" vs ")})${narration}`;
          }),
          resolutions.length > 0 ? "" : undefined,
          ...resolutions
            .filter((r) => r.rejection_narration)
            .map((r) => `> ${r.rejection_narration}`),
        ].filter((l): l is string => l !== undefined).join("\n"),
      });
      break;
    }

    case "negotiation_complete":
      _latestProposalCount = event.finalCount;
      // Hold exploded stacks on-screen so the fight is readable, then clear.
      // Snapshot for "Replay last fight" after commit.
      {
        // Capture via store getters is not available here — sinks set snapshot
        // from MapRenderer after a microtask; we delay clear only.
        const HOLD_MS = 2200;
        appendFeed({
          id: `negotiate-end-${now}-${seq}`,
          type: "commit",
          agent: "Coordinator",
          summary: `Negotiation complete after ${event.rounds} round(s). ${event.finalCount} proposals surviving${event.endedEarly ? " (no conflicts — early exit)" : "."} Holding conflict view ${HOLD_MS / 1000}s…`,
          timestamp: now,
          round: 0,
        });
        // Defer clear so volumetric explosion stays visible during settle
        window.setTimeout(() => {
          setLiveConflicts([]);
          setLiveProposalsByConflict({});
          setLiveResolvedByConflict({});
          _allProposals = [];
          sinks.setAllProposals([]);
        }, HOLD_MS);
      }
      break;

    case "commit":
      sinks.setPipelineProgress?.("Committing plan…");
      appendFeed({
        id: `committing-${now}-${seq}`,
        type: "proposal",
        agent: "Coordinator",
        summary: `Committing plan with ${event.data.proposals.length} negotiated proposals...`,
        timestamp: now,
        round: 0,
      });
      // Ensure map shows real land-use deltas (overlay + base parcel layer)
      setCommittedProposals(
        event.data.proposals.map((p) => ({
          ...p,
          changed: p.changed !== false, // default true if server omitted
        }))
      );
      setCurrentReport(event.data.report);
      // Apply to live city state so base map colors/heights update
      sinks.applyCommittedProposals?.(event.data.proposals);
      appendFeed({
        id: `committed-${now}-${seq}`,
        type: "commit",
        agent: "Coordinator",
        summary: `Plan committed. ${event.data.proposals.length} proposals applied to the map.`,
        timestamp: now,
        round: 0,
        detail: event.data.report.slice(0, 500),
      });
      break;

    case "score":
      sinks.setPipelineProgress?.("Scoring plan…");
      setCurrentScore({
        total_score: event.data.total_score,
        violations: event.data.violations,
        green_pct: event.data.green_pct,
        budget_used: event.data.budget_used,
        diversity_index: event.data.diversity_index,
        coverage_score: event.data.coverage_score,
        street_connectivity: event.data.street_connectivity,
        building_density: event.data.building_density,
      });
      setCurrentInsights(event.data.insights);
      break;

    case "citizen_critiques":
      sinks.setCitizenCritiques?.(event.data.critiques);
      for (const c of event.data.critiques) {
        appendFeed({
          id: `citizen-${c.persona}-${now}-${seq}`,
          type: "citizen_critique",
          agent: `Citizen · ${c.persona}`,
          summary: `${c.sentiment.toUpperCase()}: ${c.concerns[0] ?? "No specific concerns."}`,
          timestamp: now,
          round: 0,
          detail: [
            "── Citizen living-phase critique ──",
            `Persona: ${c.persona}`,
            `Sentiment: ${c.sentiment}`,
            "",
            "Concerns:",
            ...c.concerns.map((cc) => `- ${cc}`),
            "",
            "Suggestions:",
            ...c.suggestions.map((s) => `- ${s}`),
          ].join("\n"),
        });
      }

      const supportCount = event.data.critiques.filter((c) => c.sentiment === "support").length;
      const opposeCount = event.data.critiques.filter((c) => c.sentiment === "oppose").length;
      appendFeed({
        id: `done-${now}-${seq}`,
        type: "commit",
        agent: "Coordinator",
        summary: `Living phase complete — ${supportCount}/${event.data.critiques.length} citizen personas support the plan${opposeCount > 0 ? `, ${opposeCount} oppose` : ""}. See Outcomes → Citizen voices.`,
        timestamp: now,
        round: 0,
      });
      _latestCitizenSupport = supportCount;
      _latestCitizenOppose = opposeCount;
      _latestCitizenTotal = event.data.critiques.length;
      setSessionStatus("committed");
      break;

    case "original_score":
      setOriginalScore({
        total_score: event.data.total_score,
        violations: event.data.violations,
        green_pct: event.data.green_pct,
        budget_used: event.data.budget_used,
        diversity_index: event.data.diversity_index,
        coverage_score: event.data.coverage_score,
        street_connectivity: event.data.street_connectivity,
        building_density: event.data.building_density,
      });
      appendFeed({
        id: `original-${now}-${seq}`,
        type: "proposal",
        agent: "Coordinator",
        summary: `Pre-negotiation state scored: ${event.data.total_score.toFixed(0)}/100.`,
        timestamp: now,
        round: 0,
      });
      break;

    case "baseline_score":
      setBaselineScore({
        total_score: event.data.total_score,
        violations: event.data.violations,
        green_pct: event.data.green_pct,
        budget_used: event.data.budget_used,
        diversity_index: event.data.diversity_index,
        coverage_score: event.data.coverage_score,
        street_connectivity: event.data.street_connectivity,
        building_density: event.data.building_density,
      });
      if (event.proposals && event.proposals.length > 0) {
        sinks.setBaselineProposals?.(event.proposals);
      }
      appendFeed({
        id: `baseline-${now}-${seq}`,
        type: "proposal",
        agent: "Coordinator",
        summary: `Baseline computed: single-agent score ${event.data.total_score.toFixed(0)}/100${
          event.proposals?.length
            ? ` · ${event.proposals.length} parcel outcomes (lens 5 unlocked)`
            : ""
        }.`,
        timestamp: now,
        round: 0,
      });
      break;

    case "cost_summary":
      // Pass only the data shape the sink expects — not the full SSE event
      // (which carries a stray `type` discriminator field).
      setCostSummary({
        multiagent: event.multiagent,
        baseline: event.baseline,
        models: event.models,
        telemetry: event.telemetry,
      });
      {
        const cacheBit =
          event.multiagent.cache_hit_rate != null
            ? ` · cache ${(event.multiagent.cache_hit_rate * 100).toFixed(0)}%`
            : "";
        const jsonBit =
          event.multiagent.malformed_json_rate != null
            ? ` · JSON repair ${(event.multiagent.malformed_json_rate * 100).toFixed(0)}%`
            : "";
        const modelBit = event.models
          ? ` · models ${event.models.domain}/${event.models.coordinator}`
          : "";
        const mcpBit =
          event.telemetry != null
            ? ` · MCP prefetch ${event.telemetry.mcp_prefetch_count} · tools ${event.telemetry.tool_call_count} · ground ${event.telemetry.grounding_clean}/${event.telemetry.grounding_clean + event.telemetry.grounding_warned}`
            : "";
        appendFeed({
          id: `cost-${now}-${seq}`,
          type: "proposal",
          agent: "Coordinator",
          summary: `Cost: multi-agent ${event.multiagent.tokens.toLocaleString()} tokens (~$${event.multiagent.estimated_usd.toFixed(3)})${cacheBit}${jsonBit}${modelBit}${mcpBit} · baseline ${event.baseline.tokens.toLocaleString()} tokens.`,
          timestamp: now,
          round: 0,
        });
      }
      break;

    case "redirected":
      appendFeed({
        id: `redirect-${now}-${seq}`,
        type: "negotiation_round",
        agent: "Coordinator",
        summary: `Brief revised mid-session: "${event.brief.slice(0, 120)}${event.brief.length > 120 ? "…" : ""}" — goals will re-frame on next agent wave.`,
        timestamp: now,
        round: 0,
      });
      sinks.setPipelineProgress?.("Brief revised — re-framing…");
      break;

    case "council_vote":
      sinks.setCouncilVote?.({
        conflict_id: event.conflict_id,
        parcel_id: event.parcel_id,
        conflict_type: event.conflict_type,
        round: event.round,
        tension_narration: event.tension_narration,
        candidates: event.candidates,
        timeout_sec: event.timeout_sec,
      });
      appendFeed({
        id: `council-${now}-${seq}`,
        type: "negotiation_round",
        agent: "Council",
        summary: `Council Vote open: ${event.candidates.map((c) => c.agent).join(" vs ")} on ${event.parcel_id} (${event.timeout_sec}s).`,
        timestamp: now,
        round: event.round,
        detail: event.tension_narration,
      });
      break;

    case "council_vote_resolved":
      sinks.setCouncilVote?.(null);
      appendFeed({
        id: `council-done-${now}-${seq}`,
        type: "resolution",
        agent: event.method === "human_vote" ? "user" : "Coordinator",
        summary:
          event.method === "human_vote"
            ? `Council Vote: human selected ${event.winner}.`
            : `Council Vote timed out — Coordinator will auto-mediate.`,
        timestamp: now,
        round: 0,
      });
      break;

    case "session_ended":
      _sessionTerminal = true;
      sinks.setPipelineProgress?.(event.message);
      appendFeed({
        id: `session-ended-${now}-${seq}`,
        type: "proposal",
        agent: "Cityloom",
        summary: event.message,
        timestamp: now,
        round: 0,
      });
      setSessionStatus(event.status);
      sinks.setIsProcessing(false);
      break;

    case "complete":
      _sessionTerminal = true;
      sinks.setPipelineProgress?.("Complete");
      appendFeed({
        id: `sse-done-${now}-${seq}`,
        type: "commit",
        agent: "Cityloom",
        summary: "Negotiation session complete. All events processed.",
        timestamp: now,
        round: 0,
      });
      setSessionStatus("committed");
      // Fire the completion callback so MapRenderer can show the overlay.
      // Counts come from module-level trackers populated by earlier events.
      sinks.onComplete({
        citizenSupport: _latestCitizenSupport,
        citizenOppose: _latestCitizenOppose,
        citizenTotal: _latestCitizenTotal,
        proposals: _latestProposalCount,
      });
      // Clear the all-proposals overlay (commit phase already rendered the final plan)
      _allProposals = [];
      sinks.setAllProposals([]);
      // Clear processing state immediately so UI is no longer blocked.
      sinks.setIsProcessing(false);
      break;

    case "error":
      _sessionTerminal = true;
      sinks.setPipelineProgress?.(`Error: ${event.message}`);
      appendFeed({
        id: `sse-error-${now}-${seq}`,
        type: "proposal",
        agent: "Cityloom",
        summary: `Error: ${event.message}`,
        timestamp: now,
        round: 0,
      });
      setSessionStatus("error");
      sinks.setIsProcessing(false);
      break;
  }
}
