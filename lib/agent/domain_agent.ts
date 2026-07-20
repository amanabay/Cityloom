// Domain agent runner — loads SKILL.md, prefetches MCP for priority parcels,
// optionally uses native Qwen tool-calling for additional MCP lookups,
// validates grounding against the per-round ledger.

import type {
  CityState,
  McpCallRecord,
  Parcel,
  ProposalAction,
} from "@/lib/all_types";
import {
  CACHED_PROTOCOL_PAD,
  serverCallLLMJson,
  serverCallLLMWithTools,
  type TokenLedger,
} from "@/lib/llm/serverClient";
import {
  getParcelMcpClient,
  getZoningMcpClient,
} from "@/lib/mcp/client";
import { LoggingMcpClient, type McpCallLedger } from "@/lib/agent/mcp_call_log";
import { loadAgentSkill } from "@/lib/agent/loadSkill";
import { applyGroundingToProposals } from "@/lib/agent/validate_grounding";
import {
  PARCEL_TOOLS,
  toolsForRole,
  ZONING_TOOLS,
} from "@/lib/agent/tools";
import { estimateConstructionCost } from "@/lib/agent/costEstimator";
import {
  flagsRoadGeometryRationale,
  transportRationaleFlagMessage,
} from "@/lib/agent/transportRationale";

/**
 * Overwrite budget_impact with geometry-based construction cost and cite
 * the formula via the same cited_mcp_calls path as real MCP tools.
 * Economic agent always; other agents whenever they set a positive budget.
 */
function applyDeterministicBudgetCosts(
  proposals: ProposalAction[],
  parcels: Parcel[],
  ledger: McpCallLedger,
  agentLabel: string,
  role: string
): void {
  const byId = new Map(parcels.map((p) => [p.id, p]));
  const forceAll = role.toLowerCase() === "economic";
  for (const prop of proposals) {
    const parcel = byId.get(prop.parcel_id);
    if (!parcel) continue;
    if (
      !forceAll &&
      (prop.budget_impact == null || prop.budget_impact === 0) &&
      prop.action === "reserve"
    ) {
      // Soft reserve can stay low; still estimate parks for transparency
    }
    const est = estimateConstructionCost(
      parcel,
      prop.proposed_type,
      prop.proposed_height
    );
    prop.budget_impact = est.totalCost;
    const citation = {
      tool: "estimate_construction_cost",
      parameters: {
        parcel_id: prop.parcel_id,
        proposed_type: prop.proposed_type ?? parcel.type,
        proposed_height: prop.proposed_height ?? parcel.height,
      },
      returned_value: est.formula,
    };
    prop.cited_mcp_calls = [...(prop.cited_mcp_calls ?? []), citation];
    // Ledger entry so validate_grounding accepts the citation
    ledger.append({
      agent: agentLabel,
      tool: "estimate_construction_cost",
      parameters: citation.parameters,
      response: {
        totalCost: est.totalCost,
        costPerSqm: est.costPerSqm,
        formula: est.formula,
        footprintM2: est.footprintM2,
        floors: est.floors,
        ratePerSqmFloor: est.ratePerSqmFloor,
      },
      round: ledger.round,
    });
    // Surface cost in rationale for Economic agent if missing
    if (
      forceAll &&
      prop.rationale &&
      !prop.rationale.includes("$") &&
      !prop.rationale.includes(String(est.totalCost))
    ) {
      prop.rationale = `${prop.rationale} Cost ≈ $${est.totalCost.toLocaleString()} (${est.formula}).`;
    }
  }
}

export const AGENT_ROLES = [
  "zoning",
  "transportation",
  "sustainability",
  "economic",
] as const;

export type AgentRole = (typeof AGENT_ROLES)[number];

export interface DomainAgentOutput {
  proposals: ProposalAction[];
  rationale: string;
  records: McpCallRecord[];
  groundingStats: { clean: number; warned: number };
  /** Max heights observed from MCP this turn (parcel_id → meters). */
  heightLimitsByParcel: Record<string, number>;
  /** How many native tool_calls the model issued this turn. */
  toolCallCount: number;
  /** How many host-side MCP prefetches ran this turn. */
  mcpPrefetchCount: number;
}

export interface RunDomainAgentArgs {
  role: string;
  goal: string;
  constraints: string[];
  state: CityState;
  round: number;
  ledger: McpCallLedger;
  agentLabel: string;
  priorityParcelIds?: string[];
  tokenLedger?: TokenLedger;
  sessionId?: string;
  /** Prefer native tool-calling loop (default true). Falls back to JSON-only. */
  enableToolCalling?: boolean;
  /**
   * Force the [FALLBACK] recovery path (demo / env CITYLOOM_FORCE_FALLBACK=1).
   * Skips the LLM call and returns synthetic proposals with grounding_warning.
   */
  forceFailure?: boolean;
}

function domainDefaults(role: string): {
  action: ProposalAction["action"];
  proposed_type: NonNullable<ProposalAction["proposed_type"]>;
} {
  if (role === "sustainability") return { action: "reserve", proposed_type: "park" };
  // Transportation acts on *buildings* with mobility rationale — never road geometry
  if (role === "transportation")
    return { action: "rezone", proposed_type: "commercial" };
  if (role === "economic") return { action: "develop", proposed_type: "commercial" };
  return { action: "develop", proposed_type: "residential" };
}

/** Prefer role default, but always differ from current parcel type so maps change. */
function distinctTypeFor(
  role: string,
  current: string | undefined
): NonNullable<ProposalAction["proposed_type"]> {
  const pref = domainDefaults(role).proposed_type;
  if (pref !== current) return pref;
  // No "road" — roads are not proposable units; only building parcels
  const cycle = ["park", "commercial", "residential", "civic"] as const;
  return cycle.find((t) => t !== current) ?? "park";
}

/**
 * Soft target for *real* (non-no_change) proposals per agent.
 * Default behavior is no_change; agents should only change where justified.
 * Deterministic changeCap also caps total site mutations.
 */
export const MIN_PROPOSALS_PER_AGENT = 3;
/** Soft max so prompts/MCP stay bounded. */
export const MAX_PROPOSALS_PER_AGENT = 8;

/** Role index for staggered exclusive parcel picks (less total overlap outside priority). */
function roleOffset(role: string): number {
  const r = role.toLowerCase();
  if (r === "zoning") return 0;
  if (r === "transportation") return 1;
  if (r === "sustainability") return 2;
  if (r === "economic") return 3;
  return 0;
}

/**
 * Build a dense set of proposals: all priority parcels (for conflicts) +
 * staggered exclusive parcels so each domain paints a distinct map region.
 */
function buildFallbackProposals(
  role: string,
  parcels: Array<{ id: string; type: string; height: number }>,
  priorityParcelIds: string[],
  reason: string
): ProposalAction[] {
  const defaults = domainDefaults(role);
  const byId = new Map(parcels.map((p) => [p.id, p]));
  const offset = roleOffset(role);
  const prioritySet = new Set(priorityParcelIds);

  // Exclusive stripe: every 4th parcel starting at role offset (not priority)
  const exclusive = parcels
    .filter((p) => !prioritySet.has(p.id))
    .filter((_, i) => i % 4 === offset)
    .slice(0, MIN_PROPOSALS_PER_AGENT);

  // Priority first (shared fight), then exclusive paint
  const pickIds: string[] = [];
  for (const pid of priorityParcelIds) {
    if (byId.has(pid) && !pickIds.includes(pid)) pickIds.push(pid);
  }
  for (const p of exclusive) {
    if (!pickIds.includes(p.id)) pickIds.push(p.id);
  }
  // Fill to min with sequential parcels
  for (const p of parcels) {
    if (pickIds.length >= MIN_PROPOSALS_PER_AGENT) break;
    if (!pickIds.includes(p.id)) pickIds.push(p.id);
  }
  const capped = pickIds.slice(0, MAX_PROPOSALS_PER_AGENT);

  return capped.map((pid, i) => {
    const parcel = byId.get(pid);
    const isPriority = prioritySet.has(pid);
    // Fallback recovery still needs a few real changes on priority parcels;
    // non-priority get no_change so we don't paint the whole site.
    if (!isPriority && i >= 2) {
      return {
        parcel_id: pid,
        action: "no_change" as const,
        proposed_type: (parcel?.type ?? "residential") as ProposalAction["proposed_type"],
        proposed_height: parcel?.height ?? 10,
        budget_impact: 0,
        rationale: `${role}: no_change default — no citable deficiency (${reason})`,
        cited_mcp_calls: [],
        grounding_warning: true,
      };
    }
    const proposed_type = distinctTypeFor(role, parcel?.type);
    const proposed_height =
      proposed_type === "park"
        ? 0
        : Math.max(12, Math.round((parcel?.height || 10) * (1.15 + (i % 5) * 0.08)));
    const transportNote =
      role === "transportation"
        ? "building action for mobility (setback/TOD/height vs infrastructure adjacency)"
        : "";
    return {
      parcel_id: pid,
      action: defaults.action,
      proposed_type,
      proposed_height,
      budget_impact: 0,
      rationale: `${role}: ${reason} → ${parcel?.type ?? "?"} to ${proposed_type}${transportNote ? ` — ${transportNote}` : ""}`,
      cited_mcp_calls: [],
      grounding_warning: true,
    };
  });
}

/**
 * Prefetch MCP tools for priority parcels (+ capped regular sample).
 * All calls go through LoggingMcpClient so grounding can match them.
 */
async function prefetchMcpForParcels(
  role: string,
  agentLabel: string,
  parcels: Array<{ id: string }>,
  ledger: McpCallLedger,
  sessionId: string,
  heightLimits: Record<string, number>
): Promise<{ findings: string[]; count: number }> {
  const zoningLog = new LoggingMcpClient(getZoningMcpClient(), agentLabel, ledger);
  const parcelLog = new LoggingMcpClient(getParcelMcpClient(), agentLabel, ledger);
  const findings: string[] = [];
  let count = 0;
  const sid = sessionId;
  const r = role.toLowerCase();

  // Parallel per-parcel to cut latency
  await Promise.all(
    parcels.map(async (p) => {
      try {
        const bits: string[] = [];
        if (r === "zoning" || r === "economic" || r === "sustainability") {
          const rules = await zoningLog.callTool<{
            zone_type: string;
            permitted_uses: string[];
            max_far: number;
          }>("get_zoning_rules", { parcel_id: p.id, session_id: sid });
          count++;
          const height = await zoningLog.callTool<{ max_height: number }>(
            "get_height_limits",
            { parcel_id: p.id, session_id: sid }
          );
          count++;
          if (typeof height.max_height === "number") {
            heightLimits[p.id] = height.max_height;
          }
          bits.push(
            `zone=${rules.zone_type}, uses=[${(rules.permitted_uses ?? []).join(",")}], max_height=${height.max_height}m, FAR=${rules.max_far}`
          );
        }
        if (r === "transportation" || r === "sustainability" || r === "zoning") {
          const adj = await parcelLog.callTool<{
            adjacent_ids: string[];
            adjacent_types: string[];
          }>("get_adjacent_parcels", { parcel_id: p.id, session_id: sid });
          count++;
          bits.push(`${adj.adjacent_ids?.length ?? 0} adjacent`);
        }
        if (r === "transportation" || r === "sustainability") {
          const infra = await parcelLog.callTool<{
            nearby_roads: string[];
            nearby_green_spaces: string[];
          }>("get_existing_infrastructure", {
            parcel_id: p.id,
            session_id: sid,
            radius_meters: 200,
          });
          count++;
          bits.push(
            `${infra.nearby_roads?.length ?? 0} nearby roads, ${infra.nearby_green_spaces?.length ?? 0} green`
          );
        }
        if (bits.length > 0) {
          findings.push(`- ${p.id}: ${bits.join("; ")}`);
        }
      } catch (e) {
        console.warn(
          `[domain_agent] MCP prefetch failed for ${role}/${p.id}:`,
          e instanceof Error ? e.message : e
        );
      }
    })
  );

  return { findings, count };
}

function makeToolExecutor(
  agentLabel: string,
  ledger: McpCallLedger,
  sessionId: string,
  heightLimits: Record<string, number>
): (name: string, args: Record<string, unknown>) => Promise<unknown> {
  const zoningLog = new LoggingMcpClient(getZoningMcpClient(), agentLabel, ledger);
  const parcelLog = new LoggingMcpClient(getParcelMcpClient(), agentLabel, ledger);

  return async (name: string, args: Record<string, unknown>) => {
    const parcel_id = String(args.parcel_id ?? "");
    const params = {
      ...args,
      parcel_id,
      session_id: sessionId,
    };

    if (ZONING_TOOLS.has(name)) {
      const result = await zoningLog.callTool(name, params);
      if (
        name === "get_height_limits" &&
        result &&
        typeof result === "object" &&
        "max_height" in (result as object)
      ) {
        const mh = Number((result as { max_height: number }).max_height);
        if (!Number.isNaN(mh)) heightLimits[parcel_id] = mh;
      }
      return result;
    }
    if (PARCEL_TOOLS.has(name)) {
      return parcelLog.callTool(name, params);
    }
    throw new Error(`Unknown tool: ${name}`);
  };
}

/**
 * Run one domain specialist for a negotiation round.
 */
export async function runDomainAgent(
  args: RunDomainAgentArgs
): Promise<DomainAgentOutput> {
  const {
    role,
    goal,
    constraints,
    state,
    round,
    ledger,
    agentLabel,
    priorityParcelIds = [],
    tokenLedger,
    sessionId = "default",
    enableToolCalling = true,
    forceFailure = false,
  } = args;

  const heightLimitsByParcel: Record<string, number> = {};
  const candidateParcels = state.parcels.filter((p) => !p.locked);

  const envForce =
    process.env.CITYLOOM_FORCE_FALLBACK === "1" ||
    process.env.CITYLOOM_FORCE_FALLBACK === "true";
  const shouldForceFail = forceFailure || envForce;

  if (candidateParcels.length === 0) {
    return {
      proposals: [],
      rationale: `${role}: all parcels locked`,
      records: ledger.records,
      groundingStats: { clean: 0, warned: 0 },
      heightLimitsByParcel,
      toolCallCount: 0,
      mcpPrefetchCount: 0,
    };
  }

  const typeSummary: Record<string, number> = {};
  for (const p of candidateParcels) {
    typeSummary[p.type] = (typeSummary[p.type] || 0) + 1;
  }

  const prioritySet = new Set(priorityParcelIds);
  const priorityParcels = candidateParcels.filter((p) => prioritySet.has(p.id));
  const regularParcels = candidateParcels.filter((p) => !prioritySet.has(p.id));
  // Show enough parcels that agents can paint a real plan (not 3–5 dots)
  const exclusiveStripe = regularParcels.filter(
    (_, i) => i % 4 === roleOffset(role)
  );
  const shownParcels = [
    ...priorityParcels,
    ...exclusiveStripe.slice(0, 10),
    ...regularParcels
      .filter((p) => !exclusiveStripe.slice(0, 10).some((e) => e.id === p.id))
      .slice(0, Math.max(0, 18 - priorityParcels.length - Math.min(10, exclusiveStripe.length))),
  ];

  // Prefetch: priority first, modest exclusive tail
  const prefetchCap = enableToolCalling ? 12 : 8;
  const prefetchTargets = [
    ...priorityParcels,
    ...exclusiveStripe.slice(0, 4),
  ].slice(0, prefetchCap);

  const { findings: mcpFindings, count: mcpPrefetchCount } =
    await prefetchMcpForParcels(
      role,
      agentLabel,
      prefetchTargets,
      ledger,
      sessionId,
      heightLimitsByParcel
    );

  const skill = loadAgentSkill(role);
  const prioritySection =
    priorityParcels.length > 0
      ? `\n## REQUIRED: You MUST propose on every one of these ${priorityParcels.length} contested parcels:\n` +
        priorityParcels
          .map(
            (p) =>
              `- ${p.id}: type=${p.type}, height=${p.height}m [PRIORITY — all agents propose here]`
          )
          .join("\n") +
        "\n"
      : "";

  const parcelList = shownParcels
    .map((p) => {
      const lim = heightLimitsByParcel[p.id];
      return `- ${p.id}: type=${p.type}, height=${p.height}m${lim != null ? `, mcp_max_height=${lim}m` : ""}`;
    })
    .join("\n");

  const mcpSection =
    mcpFindings.length > 0
      ? `\n## MCP Tool Findings (this round — prefetched + any tool calls you make)\n${mcpFindings.join("\n")}\n`
      : "";

  const transportExtra =
    role === "transportation"
      ? `
## Transportation vocabulary (STRICT)
Roads/paths are NOT proposable objects — only building parcels are.
Every proposal MUST be a building-level action (reduce setback for sidewalk
clearance, require ground-floor transit-oriented use, adjust height/footprint
for adjacency to existing infrastructure) with a transportation RATIONALE.
Do NOT claim to "widen this road", "add a bike lane", "new road", or "add a stop"
as if modifying road geometry. proposed_type must be a building type
(residential/commercial/civic/park), never "road".
`
      : "";

  const systemPrompt = `You are an urban planning specialist agent for the ${role} domain.

# Skill (authoritative)
${skill}
${transportExtra}

${CACHED_PROTOCOL_PAD}

You may call MCP tools (get_zoning_rules, get_height_limits, get_setback_requirements, get_adjacent_parcels, get_existing_infrastructure) for any parcel before proposing.
After tools, return JSON only:
{
  "proposals": [{ "parcel_id": string, "action": "develop"|"rezone"|"reserve"|"infrastructure"|"no_change", "proposed_type"?: string, "proposed_height"?: number, "budget_impact": number, "rationale": string, "cited_mcp_calls": [{ "tool": string, "parameters": object, "returned_value": string }] }],
  "strategy": "brief description"
}

## Selectivity (CRITICAL)
- DEFAULT action is no_change for any parcel without a specific, citable deficiency or brief-driven need.
- Proposing a real change is the EXCEPTION you must justify in rationale.
- Emit ${MIN_PROPOSALS_PER_AGENT}–${MAX_PROPOSALS_PER_AGENT} proposals total: ALL priority parcels (change OR no_change with reason) plus a few domain-relevant candidates.
- For real changes only: proposed_type should differ from current type when the change is a land-use action.
- Rationale under 40 words. At most 2 cited_mcp_calls per proposal.
- proposed_height must not exceed mcp_max_height when listed (and never exceed session max_height).
Compact JSON — no markdown fences.`;

  const userMessage = [
    `## Your Goal`,
    goal,
    "",
    `## Your Constraints`,
    constraints.map((c) => `- ${c}`).join("\n"),
    "",
    `## Area Summary`,
    `Total candidate parcels: ${candidateParcels.length}`,
    `Types: ${Object.entries(typeSummary)
      .map(([t, c]) => `${c} ${t}`)
      .join(", ")}`,
    `Budget remaining: $${(
      state.constraints.budget_cap - state.constraints.budget_spent
    ).toLocaleString()}`,
    `Session max height: ${state.constraints.max_height}m`,
    `Min green space: ${state.constraints.green_space_min_pct}%`,
    "",
    `## Candidate Parcels`,
    prioritySection,
    parcelList,
    mcpSection,
    `Generate proposals. Every constraint you reference MUST appear in cited_mcp_calls with values from real MCP results above or from tools you call. Priority parcels are MANDATORY.`,
  ].join("\n");

  const defaults = domainDefaults(role);

  if (shouldForceFail) {
    console.warn(
      `[domain_agent] Forced failure for ${role} (demo recovery path)`
    );
    const fallbackProposals = buildFallbackProposals(
      role,
      candidateParcels,
      priorityParcelIds,
      "[FALLBACK] simulated LLM failure"
    );
    applyDeterministicBudgetCosts(
      fallbackProposals,
      state.parcels,
      ledger,
      agentLabel,
      role
    );
    return {
      proposals: fallbackProposals,
      rationale: `${role}: ${fallbackProposals.length} proposals [FALLBACK — simulated failure for demo recovery]`,
      records: ledger.records,
      groundingStats: { clean: 0, warned: fallbackProposals.length },
      heightLimitsByParcel,
      toolCallCount: 0,
      mcpPrefetchCount: 0,
    };
  }

  try {
    let result: {
      proposals: Array<{
        parcel_id: string;
        action: string;
        proposed_type?: string;
        proposed_height?: number;
        budget_impact: number;
        rationale: string;
        cited_mcp_calls?: Array<{
          tool: string;
          parameters: Record<string, unknown>;
          returned_value: string;
        }>;
      }>;
      strategy: string;
    };
    let toolCallCount = 0;

    if (enableToolCalling) {
      try {
        const toolResult = await serverCallLLMWithTools<typeof result>(
          systemPrompt,
          userMessage,
          toolsForRole(role),
          makeToolExecutor(agentLabel, ledger, sessionId, heightLimitsByParcel),
          {
            temperature: 0.5,
            maxTokens: 8192,
            timeout: 120_000,
            ledger: tokenLedger,
            modelRole: "domain",
            maxToolRounds: 4,
          }
        );
        result = toolResult.data;
        toolCallCount = toolResult.toolCallCount;
      } catch (toolErr) {
        console.warn(
          `[domain_agent] Tool loop failed for ${role}, falling back to JSON-only:`,
          toolErr instanceof Error ? toolErr.message : toolErr
        );
        result = await serverCallLLMJson(systemPrompt, userMessage, {
          temperature: 0.5,
          maxTokens: 8192,
          timeout: 120_000,
          ledger: tokenLedger,
          modelRole: "domain",
          enableExplicitCache: true,
        });
      }
    } else {
      result = await serverCallLLMJson(systemPrompt, userMessage, {
        temperature: 0.5,
        maxTokens: 8192,
        timeout: 120_000,
        ledger: tokenLedger,
        modelRole: "domain",
        enableExplicitCache: true,
      });
    }

    const rawProposals: ProposalAction[] = [];
    for (const prop of result.proposals ?? []) {
      const parcel = state.parcels.find((p) => p.id === prop.parcel_id);
      if (!parcel || parcel.locked) continue;

      rawProposals.push({
        parcel_id: prop.parcel_id,
        action: prop.action as ProposalAction["action"],
        proposed_type: prop.proposed_type as ProposalAction["proposed_type"],
        proposed_height: prop.proposed_height,
        budget_impact: prop.budget_impact ?? 0,
        rationale: prop.rationale ?? "",
        cited_mcp_calls: Array.isArray(prop.cited_mcp_calls)
          ? prop.cited_mcp_calls
          : [],
      });
    }

    // Post-fetch MCP for proposed parcels not yet in the ledger (helps grounding)
    const ledgedParcels = new Set(
      ledger.records
        .map((r) => String(r.parameters?.parcel_id ?? ""))
        .filter(Boolean)
    );
    const needFetch = rawProposals
      .map((p) => p.parcel_id)
      .filter((id) => !ledgedParcels.has(id));
    if (needFetch.length > 0) {
      const extra = await prefetchMcpForParcels(
        role,
        agentLabel,
        needFetch.slice(0, 8).map((id) => ({ id })),
        ledger,
        sessionId,
        heightLimitsByParcel
      );
      // count added into mcpPrefetch via outer variable — re-sum from ledger later
      void extra;
    }

    const grounded = applyGroundingToProposals(rawProposals, ledger.records);
    let clean = grounded.clean;
    let warned = grounded.warned;
    const validatedProposals = grounded.proposals;

    // Normalize actions; respect no_change; flag Transportation road-geometry language
    for (const prop of validatedProposals) {
      const parcel = state.parcels.find((p) => p.id === prop.parcel_id);
      if (!parcel) continue;

      if (prop.action === "no_change") {
        prop.proposed_type = parcel.type;
        prop.proposed_height = parcel.height;
        prop.budget_impact = 0;
        continue;
      }

      // Transportation must never set proposed_type to road
      if (role === "transportation" && prop.proposed_type === "road") {
        prop.proposed_type = distinctTypeFor(role, parcel.type);
        prop.action = "rezone";
      }

      if (
        role === "transportation" &&
        flagsRoadGeometryRationale(prop.rationale)
      ) {
        prop.transport_vocab_flag = true;
        prop.grounding_warning = true;
        console.warn(transportRationaleFlagMessage(prop.rationale));
        // Keep the building action; annotate rationale for auditability
        prop.rationale = `${prop.rationale} [flagged: building-level action required — road geometry not proposable]`;
        warned++;
      }

      // Only force a type/height delta when the agent proposed a real change
      // without a usable type (do NOT convert no_change or intentional same-type
      // height tweaks into mass land-use rewrites).
      if (!prop.proposed_type || prop.proposed_type === parcel.type) {
        // Height-only change is allowed; if neither type nor height differs, keep
        // but do not invent a new type unless priority parcel.
        if (
          prop.proposed_height == null ||
          Math.abs(prop.proposed_height - (parcel.height ?? 0)) < 0.5
        ) {
          if (priorityParcelIds.includes(prop.parcel_id)) {
            const nextType = distinctTypeFor(role, parcel.type);
            prop.proposed_type = nextType;
            prop.proposed_height =
              nextType === "park"
                ? 0
                : Math.max(12, Math.round((parcel.height || 10) * 1.25));
          }
          // else leave as near-no-op; changeCap / commit will treat as unchanged
        }
      }
    }

    // Priority parcel fallbacks — real domain change so contested parcels negotiate
    const proposedIds = new Set(validatedProposals.map((p) => p.parcel_id));
    for (const pid of priorityParcelIds) {
      if (proposedIds.has(pid)) continue;
      const parcel = state.parcels.find((p) => p.id === pid);
      if (!parcel || parcel.locked) continue;
      const lim = heightLimitsByParcel[pid] ?? state.constraints.max_height;
      const proposed_type = distinctTypeFor(role, parcel.type);
      validatedProposals.push({
        parcel_id: pid,
        action: defaults.action,
        proposed_type,
        proposed_height:
          proposed_type === "park" ? 0 : Math.min(24, lim),
        budget_impact: 150_000,
        rationale:
          role === "transportation"
            ? `${role}: priority parcel — building rezone to ${proposed_type} for transit-oriented ground use near existing infrastructure.`
            : `${role}: priority parcel — domain fallback → ${proposed_type}.`,
        cited_mcp_calls: [],
        grounding_warning: true,
      });
      proposedIds.add(pid);
      warned++;
    }

    // Pad lightly to MIN (prefer no_change padding over mass mutation)
    if (validatedProposals.length < MIN_PROPOSALS_PER_AGENT) {
      const pad = buildFallbackProposals(
        role,
        candidateParcels,
        priorityParcelIds,
        "pad to minimum proposal count"
      );
      for (const p of pad) {
        if (validatedProposals.length >= MIN_PROPOSALS_PER_AGENT) break;
        if (proposedIds.has(p.parcel_id)) continue;
        validatedProposals.push(p);
        proposedIds.add(p.parcel_id);
        warned++;
      }
    }
    // Cap runaway LLM lists — keep priority hits first
    if (validatedProposals.length > MAX_PROPOSALS_PER_AGENT) {
      const pri = validatedProposals.filter((p) =>
        priorityParcelIds.includes(p.parcel_id)
      );
      const rest = validatedProposals.filter(
        (p) => !priorityParcelIds.includes(p.parcel_id)
      );
      const kept = [
        ...pri,
        ...rest.slice(0, Math.max(0, MAX_PROPOSALS_PER_AGENT - pri.length)),
      ];
      validatedProposals.splice(0, validatedProposals.length, ...kept);
    }

    // Deterministic construction costs (not LLM guesses)
    applyDeterministicBudgetCosts(
      validatedProposals,
      state.parcels,
      ledger,
      agentLabel,
      role
    );
    // Re-ground so estimate_construction_cost citations match the ledger
    const regrounded = applyGroundingToProposals(
      validatedProposals,
      ledger.records
    );

    return {
      proposals: regrounded.proposals,
      rationale: `${role}: ${result.strategy ?? "strategy"} (${regrounded.proposals.length} proposals; ${regrounded.warned} grounding warnings; ${toolCallCount} tool_calls; ${mcpPrefetchCount} mcp prefetches)`,
      records: ledger.records,
      groundingStats: { clean: regrounded.clean, warned: regrounded.warned },
      heightLimitsByParcel,
      toolCallCount,
      mcpPrefetchCount,
    };
  } catch (error) {
    console.warn(`[domain_agent] LLM ${role} failed:`, error);
    const fallbackProposals = buildFallbackProposals(
      role,
      candidateParcels,
      priorityParcelIds,
      "[FALLBACK] LLM unavailable"
    );
    applyDeterministicBudgetCosts(
      fallbackProposals,
      state.parcels,
      ledger,
      agentLabel,
      role
    );
    return {
      proposals: fallbackProposals,
      rationale: `${role}: ${fallbackProposals.length} proposals [FALLBACK — LLM failed: ${error instanceof Error ? error.message.slice(0, 80) : "error"}]`,
      records: ledger.records,
      groundingStats: { clean: 0, warned: fallbackProposals.length },
      heightLimitsByParcel,
      toolCallCount: 0,
      mcpPrefetchCount: 0,
    };
  }
}
