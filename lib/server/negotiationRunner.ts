// Server-side negotiation runner.
//
// Runs the full Cityloom pipeline server-side:
//   decomposeBrief → runDomainAgent → runNegotiation → commitPlan → scorePlan → citizenCritiques
//
// Emits typed events to the session's EventEmitter at each step. The SSE
// endpoint (GET /api/cityloom/:sessionId/stream) forwards these to the client.
//
// Unlike the client-side useNegotiationRun.ts, this runner:
//   - Speaks MCP via the standalone MCP client to external server processes
//   - Directly uses the OpenAI client instead of calling /api/llm
//   - Checks an AbortSignal between steps for graceful interruption
//   - Supports brief redirect mid-pipeline

import {
  cloneParcels,
  type CityState,
  type ProposalAction,
  type Conflict,
  type BenchmarkScore,
} from "@/lib/all_types";
import {
  serverCallLLMJson,
  TokenLedger,
  modelForRole,
  isCheapMode,
} from "@/lib/llm/serverClient";
import type { NegotiationSession, SSESessionEvent, SSEProposalEvent, SSERoundEvent, SSECommitEvent, SSEScoreEvent, SSECitizenEvent } from "./sessionManager";
import { persistSessionStatus, waitForCouncilVote } from "./sessionManager";
import { McpCallLedger } from "@/lib/agent/mcp_call_log";
import { initZoningSession, initParcelSession } from "@/lib/mcp/client";
import { runNegotiation } from "@/lib/agent/negotiation";
import {
  createVoteFn,
  clearCoordinatorResponseChain,
} from "@/lib/agent/negotiation_vote";
import { runDomainAgent } from "@/lib/agent/domain_agent";
import { decomposeBrief, commitPlan } from "@/lib/agent/coordinator";
import { scorePlan } from "@/lib/benchmark/score";
import { generateInsights } from "@/lib/geo/insightsGenerator";
import {
  CONTESTED_TOP_PCT,
  selectPriorityParcels,
  scoreAllParcels,
} from "@/lib/geo/contestedness";
import type { CitizenCritique } from "@/lib/agent/citizen";
import { applyChangeCap } from "@/lib/agent/changeCap";

// ── Tension narration ────────────────────────────────────────────────────
//
// Builds a plain-English sentence describing what two agents are actually
// fighting over, without any LLM call.  Derives the text purely from
// conflict_type, agent proposals, and cited_mcp_calls values already in memory.

function buildTensionNarration(
  conflict: { parcel_id: string; agents_involved: string[]; conflict_type: string },
  proposals: Array<{ agent: string; action: ProposalAction }>
): string {
  const [agentA, agentB] = conflict.agents_involved;
  const propA = proposals.find((p) => p.agent === agentA && p.action.parcel_id === conflict.parcel_id);
  const propB = proposals.find((p) => p.agent === agentB && p.action.parcel_id === conflict.parcel_id);

  switch (conflict.conflict_type) {
    case "same_parcel": {
      const wantsA = propA ? `${propA.action.proposed_type ?? propA.action.action}${propA.action.proposed_height ? ` at ${propA.action.proposed_height}m` : ""}` : "unknown use";
      const wantsB = propB ? `${propB.action.proposed_type ?? propB.action.action}${propB.action.proposed_height ? ` at ${propB.action.proposed_height}m` : ""}` : "unknown use";
      return `${agentA ?? "Agent"} wants ${wantsA} here; ${agentB ?? "Agent"} wants ${wantsB} - same parcel, different visions.`;
    }
    case "height_violation": {
      const violator = propA?.action.proposed_height ? agentA : agentB;
      const limit = propA?.action.cited_mcp_calls?.find((c) => c.tool === "get_height_limits")?.returned_value;
      return `${violator}'s proposed height exceeds the zone limit${limit ? ` (limit: ${limit})` : ""} on this parcel.`;
    }
    case "green_space_violation": {
      const violator = agentA ?? "an agent";
      return `${violator} proposes converting green space - this breaks the minimum green-coverage constraint.`;
    }
    case "budget_overrun": {
      const totalImpact = proposals
        .filter((p) => p.action.parcel_id === conflict.parcel_id)
        .reduce((s, p) => s + (p.action.budget_impact ?? 0), 0);
      return `Cumulative proposals on this parcel ($${(totalImpact / 1000).toFixed(0)}K) push the session over budget cap.`;
    }
    case "broken_connectivity": {
      const violator = agentA ?? "an agent";
      return `${violator}'s development leaves this parcel without road access, breaking the connectivity requirement.`;
    }
    default:
      return `${conflict.agents_involved.join(" and ")} are in conflict (${conflict.conflict_type}) over parcel ${conflict.parcel_id}.`;
  }
}

// ── Emit helper ─────────────────────────────────────────────────────────

function emit(session: NegotiationSession, event: SSESessionEvent): void {
  if (session.abortController.signal.aborted) return;
  session.emitter.emit("event", event);
}

// Contested parcel selection: lib/geo/contestedness.ts
// Domain agents: lib/agent/domain_agent.ts (SKILL.md + MCP tool loop)
// Coordinator: lib/agent/coordinator.ts (LLM decompose + commit report)
// Grounding: lib/agent/validate_grounding.ts

// ── Server-side citizen critiques ───────────────────────────────────────

const CITIZEN_PERSONAS = [
  { name: "Local Resident", perspective: "Lives in the neighborhood, cares about quality of life, noise, green space, and property values." },
  { name: "Small Business Owner", perspective: "Runs a local shop, cares about foot traffic, parking, and commercial zoning." },
  { name: "Environmental Advocate", perspective: "Prioritizes parks, tree cover, air quality, and sustainable development." },
  { name: "Transit Commuter", perspective: "Relies on public transit, cares about walkability, bike lanes, and road connectivity." },
  { name: "Property Developer", perspective: "Interested in height allowances, density bonuses, and commercial opportunities." },
];

async function generateCitizenCritiquesServer(
  state: CityState,
  brief?: string,
  tokenLedger?: TokenLedger
): Promise<CitizenCritique[]> {
  // Build plan summary
  const typeCounts: Record<string, number> = {};
  for (const p of state.parcels) typeCounts[p.type] = (typeCounts[p.type] || 0) + 1;
  const parcelSummary = Object.entries(typeCounts).map(([t, c]) => `${c} ${t}`).join(", ");

  const eventSummary = state.event_log.slice(-20).map((e) => `- [${e.type}] ${e.agent}: ${JSON.stringify(e.payload)}`).join("\n");

  const planContext = [
    brief ? `Original brief: "${brief}"` : "",
    `Total parcels: ${state.parcels.length}`,
    `Parcel mix: ${parcelSummary}`,
    `Budget used: $${state.constraints.budget_spent.toLocaleString()} / $${state.constraints.budget_cap.toLocaleString()}`,
    `Green space min: ${state.constraints.green_space_min_pct}%`,
    `Max height: ${state.constraints.max_height}m`,
    `Negotiation rounds: ${state.round}`,
    `\nRecent events:\n${eventSummary}`,
  ].filter(Boolean).join("\n");

  const results = await Promise.all(
    CITIZEN_PERSONAS.map(async (persona) => {
      const systemPrompt = `You are simulating a citizen persona in an urban planning consultation.
Your role: ${persona.name}
Your perspective: ${persona.perspective}

Review the proposed urban plan and provide:
1. A sentiment: "support" | "neutral" | "oppose"
2. 1-3 specific concerns from your persona's perspective
3. 1-3 constructive suggestions

Respond with JSON only (valid JSON object):
{
  "sentiment": "support" | "neutral" | "oppose",
  "concerns": string[],
  "suggestions": string[]
}

Be specific and grounded in the actual plan data.`;

      try {
        const result = await serverCallLLMJson<{
          sentiment: "support" | "neutral" | "oppose";
          concerns: string[];
          suggestions: string[];
        }>(systemPrompt, planContext, {
          temperature: 0.6,
          maxTokens: 1024,
          timeout: 60_000,
          ledger: tokenLedger,
          modelRole: "citizen",
          // Short persona prompts — skip explicit cache floor
          enableExplicitCache: false,
        });

        return {
          persona: persona.name,
          sentiment: result.sentiment,
          concerns: result.concerns.slice(0, 3),
          suggestions: result.suggestions.slice(0, 3),
        } satisfies CitizenCritique;
      } catch {
        return {
          persona: persona.name,
          sentiment: "neutral" as const,
          concerns: ["Unable to fully analyze the plan details"],
          suggestions: ["Ensure the plan considers all community perspectives"],
        } satisfies CitizenCritique;
      }
    })
  );

  return results;
}

// ── Main runner ──────────────────────────────────────────────────────────

/**
 * Run the full negotiation pipeline server-side.
 * Emits events to the session's emitter at each step.
 * Checks abort signal between steps.
 * Returns the final state.
 */
export async function runNegotiationSession(
  session: NegotiationSession
): Promise<void> {
  const { brief, parcels, adjacency, emitter, abortController } = session;
  const signal = abortController.signal;

  const checkAborted = (): boolean => {
    if (signal.aborted) {
      emit(session, { type: "status", message: "Session interrupted." });
      return true;
    }
    return false;
  };

  // Session-level token ledger — accumulates across all LLM calls.
  const tokenLedger = new TokenLedger();
  // Separate ledger for the baseline run so costs are reported separately.
  const baselineLedger = new TokenLedger();

  // Mutable city state — initialized here so it's accessible in try/catch blocks.
  let state: CityState | null = null;

  // Wall-clock cap so a hung LLM never leaves the judge staring at a spinner.
  // Full runs need more headroom (baseline + citizens); cheap demos stay shorter.
  const SESSION_WALL_MS =
    Number(process.env.CITYLOOM_SESSION_TIMEOUT_MS) ||
    (isCheapMode() ? 8 * 60_000 : 18 * 60_000);
  const wallTimer = setTimeout(() => {
    if (!abortController.signal.aborted) {
      console.warn(`[serverRunner] Session ${session.id} hit wall-clock limit (${SESSION_WALL_MS}ms)`);
      emit(session, {
        type: "error",
        message: `Session timed out after ${Math.round(SESSION_WALL_MS / 1000)}s — partial results may be incomplete. Try a smaller area or quick-pick neighborhood.`,
      });
      abortController.abort();
    }
  }, SESSION_WALL_MS);

  try {
    session.status = "running";
    // Fresh Coordinator multi-turn chain for this session
    clearCoordinatorResponseChain(session.id);
    emit(session, { type: "status", message: "Starting negotiation session..." });
    emit(session, { type: "parcels_created", count: parcels.length });

    if (checkAborted()) return;

    // ── Initialize MCP servers with session data ────────────────────────
    await initParcelSession(parcels, adjacency, session.id);
    await initZoningSession(parcels, session.id);
    emit(session, { type: "status", message: "MCP servers initialized." });

    if (checkAborted()) return;

    // ── Build initial city state ────────────────────────────────────────
    // original_parcels is a frozen deep clone of the ingested OSM set.
    // commitPlanServer mutates only `parcels` (via its own deep clone of
    // state); original_parcels stays the Diff-lens / export baseline.
    state = {
      parcels: cloneParcels(parcels),
      original_parcels: cloneParcels(parcels),
      adjacency,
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
    };

    persistSessionStatus(session.id, "running", JSON.stringify(state!)).catch(() => {});

    // ── Score original ingested state ──────────────────────────────────
    // Emit the pre-negotiation baseline — the AccordSignature "Original"
    // trace is computed from this. Distinct from the single-agent baseline
    // (which reflects what one solo agent would do given the same brief).
    try {
      const originalScore = scorePlan(state!);
      const originalInsights = generateInsights(originalScore);
      emit(session, {
        type: "original_score",
        data: {
          total_score: originalScore.total_score,
          violations: originalScore.violations,
          green_pct: originalScore.green_pct,
          budget_used: originalScore.budget_used,
          diversity_index: originalScore.diversity_index,
          coverage_score: originalScore.coverage_score,
          street_connectivity: originalScore.street_connectivity,
          building_density: originalScore.building_density,
          insights: originalInsights.map((i) => ({
            title: i.title,
            description: i.description,
            type: i.type,
            confidence: i.confidence,
          })),
        },
      });
    } catch (origErr) {
      console.warn("[serverRunner] Original score computation failed (non-fatal):", origErr);
    }

    // ── Decompose brief ──────────────────────────────────────────────────
    // Check for redirect brief
    const effectiveBrief = session.redirectBrief ?? brief;

    // Score parcels by contestedness and select top ~18% as priority.
    // All domain agents will be required to propose on these, guaranteeing
    // genuine same_parcel conflicts on the most high-value sites.
    // Also emit the full intensity map so the client heatmap matches the
    // server's priority selection exactly (no client-side re-score drift).
    const contestedScores = scoreAllParcels(parcels, adjacency);
    const priorityParcelIds = selectPriorityParcels(parcels, adjacency);
    emit(session, {
      type: "status",
      message: `Selected ${priorityParcelIds.length} priority contested parcels (top ${Math.round(CONTESTED_TOP_PCT * 100)}% by contestedness score).`,
    });
    emit(session, {
      type: "contestedness_map",
      parcels: contestedScores.map((c) => ({
        parcel_id: c.id,
        score: c.score,
        intensity: c.normalized,
        priority: priorityParcelIds.includes(c.id),
      })),
    });

    // Push to the append-only event log so priority selection is auditable
    // in replays and by the AccordSignature / grounding analysis.
    state.event_log.push({
      type: "priority_parcels_selected",
      agent: "coordinator",
      payload: {
        parcel_ids: priorityParcelIds,
        count: priorityParcelIds.length,
        pct: CONTESTED_TOP_PCT,
        scores: contestedScores.slice(0, priorityParcelIds.length).map((c) => ({
          parcel_id: c.id,
          score: c.score,
          intensity: c.normalized,
        })),
      },
      round: 0,
      timestamp: new Date().toISOString(),
    });

    // Applied brief can change mid-session via POST .../redirect.
    let appliedBrief = effectiveBrief;
    let instructions: Awaited<ReturnType<typeof decomposeBrief>>["instructions"] =
      [];

    const applyRedirectIfAny = async (phase: string): Promise<void> => {
      const pending = session.redirectBrief?.trim();
      if (!pending || pending === appliedBrief) return;
      appliedBrief = pending;
      session.brief = pending;
      emit(session, {
        type: "status",
        message: `Brief redirected (${phase}) — re-framing domain goals…`,
      });
      const next = await decomposeBrief(appliedBrief, state!, priorityParcelIds, {
        tokenLedger,
        useLlm: true,
      });
      instructions = next.instructions;
      emit(session, {
        type: "brief_decomposed",
        instructionCount: instructions.length,
      });
      emit(session, {
        type: "status",
        message: `Re-framed after redirect (${next.method}): ${instructions
          .map((i) => i.agent)
          .join(", ")}`,
      });
      // Clear so we don't re-apply the same text every loop
      session.redirectBrief = null;
    };

    const consumeForceFallback = (): boolean => {
      if (!session.forceFallbackOnce) return false;
      session.forceFallbackOnce = false;
      emit(session, {
        type: "status",
        message:
          "Demo failure triggered — next agent uses [FALLBACK] recovery path.",
      });
      return true;
    };

    emit(session, { type: "status", message: "Coordinator decomposing brief..." });
    {
      const decomposed = await decomposeBrief(
        appliedBrief,
        state,
        priorityParcelIds,
        { tokenLedger, useLlm: true }
      );
      instructions = decomposed.instructions;
      emit(session, {
        type: "brief_decomposed",
        instructionCount: instructions.length,
      });
      emit(session, {
        type: "status",
        message: `Coordinator framing ready (${decomposed.method}) — ${instructions.length} domain goals`,
      });
    }

    if (checkAborted()) return;

    await applyRedirectIfAny("pre-agents");

    // ── Run domain agents in parallel ────────────────────────────────────
    emit(session, { type: "status", message: "Running domain agents (parallel, MCP + tools)..." });

    const allProposals: Array<{ agent: string; action: ProposalAction }> = [];
    let totalGroundingClean = 0;
    let totalGroundingWarned = 0;
    const sessionHeightLimits: Record<string, number> = {};
    let totalToolCalls = 0;
    let totalMcpPrefetch = 0;

    // Run all 4 agents in parallel for speed
    const agentResults = await Promise.all(
      instructions.map(async (instr) => {
        if (checkAborted()) return null;

        const ledger = new McpCallLedger(0);
        const forceFailure = consumeForceFallback();
        const result = await runDomainAgent({
          role: instr.agent,
          goal: instr.goal,
          constraints: instr.constraints,
          state: state!,
          round: 0,
          ledger,
          agentLabel: instr.agent,
          priorityParcelIds: instr.priorityParcelIds,
          tokenLedger,
          sessionId: session.id,
          // Tool loops = extra LLM round-trips; disable in cheap mode to save tokens
          enableToolCalling: !isCheapMode(),
          forceFailure,
        });

        // Emit agent proposals event (for the client to render in feed)
        const agentEvent: SSEProposalEvent = {
          agent: instr.agent,
          proposals: result.proposals.map((p) => ({
            parcel_id: p.parcel_id,
            action: p.action,
            proposed_type: p.proposed_type,
            proposed_height: p.proposed_height,
            budget_impact: p.budget_impact,
            rationale: p.rationale,
            grounding_warning: p.grounding_warning,
            cited_mcp_calls: p.cited_mcp_calls ?? [],
          })),
          rationale: result.rationale,
          groundingStats: result.groundingStats,
        };
        emit(session, { type: "agent_proposals", data: agentEvent });

        return { agent: instr.agent, result };
      })
    );

    for (const entry of agentResults) {
      if (!entry) return;
      const { agent, result } = entry;

      totalGroundingClean += result.groundingStats.clean;
      totalGroundingWarned += result.groundingStats.warned;
      totalToolCalls += result.toolCallCount;
      totalMcpPrefetch += result.mcpPrefetchCount;
      Object.assign(sessionHeightLimits, result.heightLimitsByParcel);

      for (const prop of result.proposals) {
        allProposals.push({ agent, action: prop });
        state.event_log.push({
          type: "proposal",
          agent,
          payload: {
            parcel_id: prop.parcel_id,
            action: prop.action,
            proposed_type: prop.proposed_type,
            proposed_height: prop.proposed_height,
            budget_impact: prop.budget_impact,
            rationale: prop.rationale,
            cited_mcp_calls: prop.cited_mcp_calls,
          },
          round: 0,
          timestamp: new Date().toISOString(),
          grounding_warning: prop.grounding_warning,
        });
      }
    }

    emit(session, {
      type: "status",
      message: `MCP: ${totalMcpPrefetch} prefetches · ${totalToolCalls} native tool_calls · grounding ${totalGroundingClean} clean / ${totalGroundingWarned} warned`,
    });

    emit(session, {
      type: "grounding_report",
      clean: totalGroundingClean,
      warned: totalGroundingWarned,
      total: totalGroundingClean + totalGroundingWarned,
    });

    if (checkAborted()) return;

    // ── Negotiation loop ────────────────────────────────────────────────
    emit(session, {
      type: "negotiation_start",
      proposalCount: allProposals.length,
      agentCount: instructions.length,
    });

    if (allProposals.length === 0) {
      emit(session, { type: "error", message: "No valid proposals generated." });
      return;
    }

    const parcelTypeSummary = Object.entries(
      state.parcels.reduce(
        (acc: Record<string, number>, p) => {
          acc[p.type] = (acc[p.type] || 0) + 1;
          return acc;
        },
        {}
      )
    )
      .map(([type, count]) => `${count} ${type}`)
      .join(", ");

    const humanVoteFn = async (args: {
      conflict: { id: string; parcel_id: string; conflict_type: string; agents_involved: string[]; round: number };
      candidates: Array<{ agent: string; action: ProposalAction }>;
      round: number;
    }) => {
      if (checkAborted()) return null;
      emit(session, {
        type: "status",
        message: `Council Vote: pick a winner for parcel ${args.conflict.parcel_id} (${args.candidates.map((c) => c.agent).join(" vs ")}) — ${90}s`,
      });
      const winner = await waitForCouncilVote(session, {
        conflict_id: args.conflict.id,
        parcel_id: args.conflict.parcel_id,
        conflict_type: args.conflict.conflict_type,
        round: args.round,
        tension_narration: buildTensionNarration(args.conflict, args.candidates),
        candidates: args.candidates.map((c) => ({
          agent: c.agent,
          action: c.action.action,
          proposed_type: c.action.proposed_type,
          proposed_height: c.action.proposed_height,
          budget_impact: c.action.budget_impact,
          rationale: c.action.rationale,
          grounding_warning: c.action.grounding_warning,
        })),
        timeoutMs: 90_000,
      });
      if (winner) {
        state!.event_log.push({
          type: "human_vote",
          agent: "user",
          payload: {
            conflict_id: args.conflict.id,
            parcel_id: args.conflict.parcel_id,
            winner,
            score: 5,
          },
          round: args.round,
          timestamp: new Date().toISOString(),
        });
      }
      return winner;
    };

    const voteFn = createVoteFn(
      parcelTypeSummary,
      serverCallLLMJson,
      tokenLedger,
      session.id,
      humanVoteFn
    );

    const reproposeFn = async (
      keptProposals: Array<{ agent: string; action: ProposalAction }>,
      resolvedConflicts: Array<{ conflict_id: string; winner: string; method: string }>,
      roundConflicts: Conflict[],
      round: number
    ) => {
      if (checkAborted()) return [];

      // Mid-session brief revision takes effect on the next re-proposal wave
      await applyRedirectIfAny(`round-${round}`);

      // ── OPTIMIZATION: Only re-run agents involved in conflicts ──
      // Build set of agents that had proposals contested this round.
      // Winners keep their proposals; losers repropose. Agents with no
      // conflicts don't need to re-run (saves ~75% of reproposal cost).
      const conflictedAgents = new Set<string>();
      for (const c of roundConflicts) {
        for (const a of c.agents_involved) {
          conflictedAgents.add(a.toLowerCase());
        }
      }

      // Agents to re-run: only those whose proposals were contested.
      // Winners keep their proposals via keptProposals — no need to re-run.
      // Agents with no conflicts save ~75% of reproposal LLM cost per round.
      const agentsToRun = instructions.filter((instr) =>
        conflictedAgents.has(instr.agent.toLowerCase())
      );

      if (agentsToRun.length === 0) {
        return [];
      }

      // Build updated state from kept proposals
      const updatedState: CityState = JSON.parse(JSON.stringify(state));
      for (const { agent, action } of keptProposals) {
        const p = updatedState.parcels.find((pp) => pp.id === action.parcel_id);
        if (p) {
          p.owner = agent;
          p.locked = true;
          if (action.proposed_type) p.type = action.proposed_type;
          if (action.proposed_height) p.height = action.proposed_height;
        }
      }
      updatedState.constraints.budget_spent = keptProposals.reduce((sum, p) => sum + p.action.budget_impact, 0);

      const reproposalResults = await Promise.all(
        agentsToRun.map(async (instr) => {
          if (checkAborted()) return null;
          const ledger = new McpCallLedger(round);
          const forceFailure = consumeForceFallback();
          const result = await runDomainAgent({
            role: instr.agent,
            goal: instr.goal,
            constraints: instr.constraints,
            state: updatedState,
            round,
            ledger,
            agentLabel: instr.agent,
            priorityParcelIds: instr.priorityParcelIds,
            tokenLedger,
            sessionId: session.id,
            enableToolCalling: !isCheapMode(),
            forceFailure,
          });
          Object.assign(sessionHeightLimits, result.heightLimitsByParcel);
          const reproposalEvent: SSEProposalEvent = {
            agent: instr.agent,
            proposals: result.proposals.map((p) => ({
              parcel_id: p.parcel_id,
              action: p.action,
              proposed_type: p.proposed_type,
              proposed_height: p.proposed_height,
              budget_impact: p.budget_impact,
              rationale: p.rationale,
              grounding_warning: p.grounding_warning,
              cited_mcp_calls: p.cited_mcp_calls ?? [],
            })),
            rationale: result.rationale,
            groundingStats: result.groundingStats,
          };
          emit(session, { type: "agent_proposals", data: reproposalEvent });
          return { agent: instr.agent, result };
        })
      );

      const reproposals: Array<{ agent: string; action: ProposalAction }> = [];
      for (const entry of reproposalResults) {
        if (!entry) continue;
        const { agent, result } = entry;
        for (const prop of result.proposals) {
          reproposals.push({ agent, action: prop });
        }
      }
      return reproposals;
    };

    const negotiationResult = await runNegotiation(
      allProposals,
      state,
      voteFn,
      async (event) => {
        if (checkAborted()) return;

        // Convert to SSE-compatible types, adding tension narration per conflict
        // and rejection narration per resolution.
        const roundEvent: SSERoundEvent = {
          round: event.round,
          proposals: event.proposals.map((p) => ({
            agent: p.agent,
            parcel_id: p.action.parcel_id,
            rationale: p.action.rationale,
            grounding_warning: p.action.grounding_warning,
            proposed_type: p.action.proposed_type,
            proposed_height: p.action.proposed_height,
          })),
          conflicts: event.conflicts.map((c) => ({
            id: c.id,
            parcel_id: c.parcel_id,
            agents_involved: c.agents_involved,
            conflict_type: c.conflict_type,
            round: c.round,
            tension_narration: buildTensionNarration(c, event.proposals),
          })),
          resolutions: event.resolutions.map((r) => ({
            conflict_id: r.conflict_id,
            winner: r.winner,
            method: r.method,
            rejection_narration: r.details,
          })),
        };
        emit(session, { type: "negotiation_round", data: roundEvent });

        // Brief pause so the client can paint the round without feeling stuck
        await new Promise((resolve) => setTimeout(resolve, 350));
      },
      reproposeFn,
      { heightLimitsByParcel: sessionHeightLimits }
    );

    emit(session, {
      type: "negotiation_complete",
      rounds: negotiationResult.rounds.length,
      endedEarly: negotiationResult.endedEarly,
      finalCount: negotiationResult.finalProposals.length,
    });

    if (checkAborted()) return;

    // ── Change-cap: select top ~65% of parcels max as "changed" ──────────
    // Forced/contested proposals compete in the same ranking (not exempt).
    if (negotiationResult.finalProposals.length > 0) {
      const capped = applyChangeCap(
        negotiationResult.finalProposals,
        state.parcels,
        state.original_parcels
      );
      for (const line of capped.log) console.info(line);
      emit(session, {
        type: "status",
        message:
          `Change cap: ${capped.stats.changedBefore}/${capped.stats.totalParcels} would change ` +
          `→ committing ${capped.stats.changedAfter} ` +
          `(max ${capped.stats.maxAllowedChanges}, reverted ${capped.stats.revertedCount}).`,
      });
      negotiationResult.finalProposals = capped.proposals;
    }

    // ── Commit plan ──────────────────────────────────────────────────────
    if (negotiationResult.finalProposals.length > 0) {
      const { report, updatedState } = await commitPlan(appliedBrief, state, negotiationResult.finalProposals, tokenLedger);
      // Point session state at the committed parcel set for persistence / score
      state = updatedState;

      const commitEvent: SSECommitEvent = {
        proposals: negotiationResult.finalProposals.map((p) => {
          // Compare against the frozen original snapshot (not working parcels,
          // which may already have interim owner/lock from re-proposals).
          const baseline =
            updatedState.original_parcels.length > 0
              ? updatedState.original_parcels
              : updatedState.parcels;
          const originalParcel = baseline.find((pp) => pp.id === p.action.parcel_id);
          const typeChanged = !!(
            p.action.proposed_type &&
            p.action.proposed_type !== originalParcel?.type
          );
          const heightChanged = !!(
            p.action.proposed_height != null &&
            Math.abs(
              p.action.proposed_height - (originalParcel?.height ?? 0)
            ) > 0.5
          );
          return {
            agent: p.agent,
            parcel_id: p.action.parcel_id,
            action: p.action.action,
            rationale: p.action.rationale,
            proposed_type: p.action.proposed_type,
            proposed_height: p.action.proposed_height,
            // domain_agent forces distinct land-use vs OSM so this is usually true
            changed: typeChanged || heightChanged,
          };
        }),
        report,
      };
      emit(session, { type: "commit", data: commitEvent });

      if (checkAborted()) return;

      // ── Score multi-agent plan ─────────────────────────────────────────
      const score = scorePlan(updatedState);
      const insights = generateInsights(score);

      const scoreEvent: SSEScoreEvent = {
        total_score: score.total_score,
        violations: score.violations,
        green_pct: score.green_pct,
        budget_used: score.budget_used,
        diversity_index: score.diversity_index,
        coverage_score: score.coverage_score,
        street_connectivity: score.street_connectivity,
        building_density: score.building_density,
        insights: insights.map((i) => ({
          title: i.title,
          description: i.description,
          type: i.type,
          confidence: i.confidence,
        })),
      };
      emit(session, { type: "score", data: scoreEvent });

      if (checkAborted()) return;

      // ── Cost summary for multi-agent (baseline ledger may still be empty) ─
      {
        const ma = tokenLedger.summary();
        const bl = baselineLedger.summary();
        emit(session, {
          type: "cost_summary",
          multiagent: {
            tokens: ma.tokens,
            api_calls: ma.api_calls,
            estimated_usd: ma.estimated_usd,
            cached_tokens: ma.cached_tokens,
            cache_creation_tokens: ma.cache_creation_tokens,
            cache_hit_rate: ma.cache_hit_rate,
            token_savings_from_cache: ma.token_savings_from_cache,
            json_ok: ma.json_ok,
            json_repaired: ma.json_repaired,
            json_failed: ma.json_failed,
            malformed_json_rate: ma.malformed_json_rate,
          },
          baseline: {
            tokens: bl.tokens,
            api_calls: bl.api_calls,
            estimated_usd: bl.estimated_usd,
            cached_tokens: bl.cached_tokens,
            cache_hit_rate: bl.cache_hit_rate,
            malformed_json_rate: bl.malformed_json_rate,
          },
          models: {
            domain: modelForRole("domain"),
            coordinator: modelForRole("coordinator"),
            citizen: modelForRole("citizen"),
          },
          telemetry: {
            grounding_clean: totalGroundingClean,
            grounding_warned: totalGroundingWarned,
            mcp_prefetch_count: totalMcpPrefetch,
            tool_call_count: totalToolCalls,
          },
        });
      }

      // ── Post-compare: baseline + citizens ──────────────────────────────
      // Full run (default): real solo baseline + citizen critiques BEFORE complete
      // so the UI stays "processing" until everything is ready.
      // Cheap mode: heuristic baseline only, then complete (skip LLM post work).
      const skipPost =
        isCheapMode() ||
        ["1", "true", "yes"].includes(
          (process.env.CITYLOOM_SKIP_POST_COMPARE || "").trim().toLowerCase()
        );
      // CITYLOOM_FULL_COMPARE=1 forces full post-compare even in cheap mode
      const forcePost = ["1", "true", "yes"].includes(
        (process.env.CITYLOOM_FULL_COMPARE || "").trim().toLowerCase()
      );
      const runFullPost = forcePost || !skipPost;

      if (!runFullPost) {
        // Cheap heuristic baseline (no LLM)
        try {
          const cheapBaseline: CityState = JSON.parse(
            JSON.stringify({
              parcels: cloneParcels(parcels),
              original_parcels: state?.original_parcels?.length
                ? state.original_parcels
                : parcels,
              adjacency,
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
            })
          );
          const sorted = [...cheapBaseline.parcels].sort((a, b) =>
            a.id.localeCompare(b.id)
          );
          const cheapProps: Array<{
            parcel_id: string;
            action: string;
            proposed_type?: string;
            proposed_height?: number;
            budget_impact?: number;
            rationale?: string;
          }> = [];
          sorted.slice(0, Math.min(12, sorted.length)).forEach((p, i) => {
            let proposed_type: string = "residential";
            let proposed_height = Math.max(12, p.height || 10);
            let action = "develop";
            if (i % 5 === 0) {
              proposed_type = "park";
              proposed_height = 0;
              action = "reserve";
            } else if (i % 3 === 0) {
              proposed_type = "commercial";
              proposed_height = Math.max(18, proposed_height);
            }
            p.type = proposed_type as typeof p.type;
            p.height = proposed_height;
            p.locked = true;
            p.owner = "baseline";
            cheapBaseline.constraints.budget_spent += 100_000;
            cheapProps.push({
              parcel_id: p.id,
              action,
              proposed_type,
              proposed_height,
              budget_impact: 100_000,
              rationale: `Cheap-mode solo heuristic → ${proposed_type}`,
            });
          });
          const baselineScore = scorePlan(cheapBaseline);
          emit(session, {
            type: "baseline_score",
            data: {
              total_score: baselineScore.total_score,
              violations: baselineScore.violations,
              green_pct: baselineScore.green_pct,
              budget_used: baselineScore.budget_used,
              diversity_index: baselineScore.diversity_index,
              coverage_score: baselineScore.coverage_score,
              street_connectivity: baselineScore.street_connectivity,
              building_density: baselineScore.building_density,
              insights: [
                {
                  title: "Cheap-mode baseline",
                  description:
                    "Deterministic solo heuristic (no LLM). Set CITYLOOM_CHEAP_MODE=0 for a real single-agent baseline.",
                  type: "neutral" as const,
                  confidence: "medium" as const,
                },
              ],
            },
            proposals: cheapProps,
          });
        } catch (cheapErr) {
          console.warn("[serverRunner] Cheap baseline failed:", cheapErr);
        }
      } else {
        // Full run: LLM baseline + citizens before unblocking UI
        try {
          emit(session, {
            type: "status",
            message: "Computing single-agent baseline for comparison…",
          });
          const baselineState: CityState = JSON.parse(
            JSON.stringify({
              parcels: cloneParcels(parcels),
              original_parcels: state?.original_parcels?.length
                ? state.original_parcels
                : parcels,
              adjacency,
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
            })
          );
          const baselineGoal = `As a solo urban planner, develop the best possible plan for: "${appliedBrief}". Cover all domains: zoning, transport, green space, and economics.`;
          const baselineConstraints = [
            `Max height: ${baselineState.constraints.max_height}m`,
            `Budget: $${baselineState.constraints.budget_cap.toLocaleString()}`,
            `Green space: ≥${baselineState.constraints.green_space_min_pct}%`,
          ];
          const baselineMcpLedger = new McpCallLedger(0);
          const baselineOutput = await runDomainAgent({
            role: "zoning",
            goal: baselineGoal,
            constraints: baselineConstraints,
            state: baselineState,
            round: 0,
            ledger: baselineMcpLedger,
            agentLabel: "baseline",
            priorityParcelIds: [],
            tokenLedger: baselineLedger,
            sessionId: session.id,
            enableToolCalling: true,
          });
          for (const p of baselineOutput.proposals) {
            const parcel = baselineState.parcels.find(
              (pp) => pp.id === p.parcel_id
            );
            if (!parcel) continue;
            parcel.locked = true;
            parcel.owner = "baseline";
            if (p.proposed_type) parcel.type = p.proposed_type;
            if (p.proposed_height != null) parcel.height = p.proposed_height;
            baselineState.constraints.budget_spent += p.budget_impact;
          }
          const baselineScore = scorePlan(baselineState);
          const baselineInsights = generateInsights(baselineScore);
          emit(session, {
            type: "baseline_score",
            data: {
              total_score: baselineScore.total_score,
              violations: baselineScore.violations,
              green_pct: baselineScore.green_pct,
              budget_used: baselineScore.budget_used,
              diversity_index: baselineScore.diversity_index,
              coverage_score: baselineScore.coverage_score,
              street_connectivity: baselineScore.street_connectivity,
              building_density: baselineScore.building_density,
              insights: baselineInsights.map((i) => ({
                title: i.title,
                description: i.description,
                type: i.type,
                confidence: i.confidence,
              })),
            },
            proposals: baselineOutput.proposals.map((p) => ({
              parcel_id: p.parcel_id,
              action: p.action,
              proposed_type: p.proposed_type,
              proposed_height: p.proposed_height,
              budget_impact: p.budget_impact,
              rationale: p.rationale,
            })),
          });
        } catch (baselineErr) {
          console.warn(
            "[serverRunner] Baseline run failed (non-fatal):",
            baselineErr
          );
        }

        if (checkAborted()) return;

        try {
          emit(session, {
            type: "status",
            message: "Gathering citizen critiques…",
          });
          const critiques = await generateCitizenCritiquesServer(
            updatedState,
            appliedBrief,
            tokenLedger
          );
          const citizenEvent: SSECitizenEvent = {
            critiques: critiques.map((c) => ({
              persona: c.persona,
              sentiment: c.sentiment,
              concerns: c.concerns,
              suggestions: c.suggestions,
            })),
          };
          emit(session, { type: "citizen_critiques", data: citizenEvent });
        } catch (citErr) {
          console.warn(
            "[serverRunner] Citizen critiques failed (non-fatal):",
            citErr
          );
        }

        // Refresh cost panel after full post-compare
        {
          const ma2 = tokenLedger.summary();
          const bl2 = baselineLedger.summary();
          emit(session, {
            type: "cost_summary",
            multiagent: {
              tokens: ma2.tokens,
              api_calls: ma2.api_calls,
              estimated_usd: ma2.estimated_usd,
              cached_tokens: ma2.cached_tokens,
              cache_creation_tokens: ma2.cache_creation_tokens,
              cache_hit_rate: ma2.cache_hit_rate,
              token_savings_from_cache: ma2.token_savings_from_cache,
              json_ok: ma2.json_ok,
              json_repaired: ma2.json_repaired,
              json_failed: ma2.json_failed,
              malformed_json_rate: ma2.malformed_json_rate,
            },
            baseline: {
              tokens: bl2.tokens,
              api_calls: bl2.api_calls,
              estimated_usd: bl2.estimated_usd,
              cached_tokens: bl2.cached_tokens,
              cache_hit_rate: bl2.cache_hit_rate,
              malformed_json_rate: bl2.malformed_json_rate,
            },
            models: {
              domain: modelForRole("domain"),
              coordinator: modelForRole("coordinator"),
              citizen: modelForRole("citizen"),
            },
            telemetry: {
              grounding_clean: totalGroundingClean,
              grounding_warned: totalGroundingWarned,
              mcp_prefetch_count: totalMcpPrefetch,
              tool_call_count: totalToolCalls,
            },
          });
        }
      }

      // Unblock UI only after post-compare (or cheap heuristic) finishes
      emit(session, {
        type: "status",
        message: runFullPost
          ? "Commission complete — baseline and citizen feedback ready."
          : "Commission plan ready (cheap mode).",
      });
      emit(session, { type: "complete" });
      session.status = "completed";
      persistSessionStatus(
        session.id,
        "completed",
        JSON.stringify(state!)
      ).catch(() => {});
    } else {
      emit(session, { type: "error", message: "No proposals survived negotiation." });
      emit(session, { type: "complete" });
      session.status = "completed";
    }
    persistSessionStatus(session.id, "completed", JSON.stringify(state!)).catch(() => {});
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[serverRunner] Pipeline error:", err);
    emit(session, { type: "error", message });
    session.status = "error";
    // state may be undefined if the error occurred before initialization
    persistSessionStatus(session.id, "error", state ? JSON.stringify(state) : undefined).catch(() => {});
    state = null;
  } finally {
    clearTimeout(wallTimer);
    // Emit a final "done" event so the SSE stream knows to close
    session.emitter.emit("end");
  }
}
