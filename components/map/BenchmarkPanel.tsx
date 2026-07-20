"use client";

import type { BenchmarkRun, BenchmarkScore, CityState } from "@/lib/all_types";
import type { Insight } from "@/lib/geo/insightsGenerator";
import {
  exportBenchmarkCSV,
  exportSessionBenchmarkCSV,
} from "@/lib/benchmark/exportMetrics";
import { downloadPlanGeoJSON, type CommittedProposalLite } from "@/lib/benchmark/exportPlan";
import type { AccordSignatureData } from "@/lib/benchmark/accordSignature";
import type { ImpactSummary } from "@/lib/benchmark/impactSummary";
import { buildScoreStory } from "@/lib/benchmark/impactSummary";
import AccordSignature from "./AccordSignature";
import ComparisonTable from "./ComparisonTable";

interface BenchmarkPanelProps {
  runs: BenchmarkRun[];
  loading?: boolean;
  latestScore?: BenchmarkScore;
  baselineScore?: BenchmarkScore;
  /** Pre-negotiation OSM score — used when solo baseline was skipped (cheap mode). */
  originalScore?: BenchmarkScore;
  costSummary?: {
    multiagent: {
      tokens: number;
      api_calls: number;
      estimated_usd: number;
      cached_tokens?: number;
      cache_hit_rate?: number;
      token_savings_from_cache?: number;
      malformed_json_rate?: number;
      json_ok?: number;
      json_repaired?: number;
      json_failed?: number;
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
  };
  insights?: Insight[];
  /** Accord Signature data — present only after a completed multi-agent session */
  accordData?: AccordSignatureData;
  /** Committed plan + state used for GeoJSON export */
  planState?: CityState | null;
  committedProposals?: CommittedProposalLite[];
  sessionId?: string;
  brief?: string;
  /** Optional impact summary for one-line score story */
  impactSummary?: ImpactSummary | null;
}

// Semantic bar colors on the new token palette:
//   good / improved  → survey-green
//   caution          → amber accent
//   worsened         → redline
//   baseline         → blueprint coordinator tone
const COLOR_GOOD = "var(--survey-green)";
const COLOR_CAUTION = "var(--accent)";
const COLOR_WORSE = "var(--redline)";
const COLOR_BASELINE = "#3A6088"; // matches AGENT_COLORS.coordinator

/** Single-value bar — shows the committed plan's raw metric */
function MetricBar({ label, value, max = 100, unit = "", higherBetter = true }: {
  label: string;
  value: number;
  max?: number;
  unit?: string;
  higherBetter?: boolean;
}) {
  const pct = Math.min((value / max) * 100, 100);
  const isGood = higherBetter ? value >= max * 0.6 : value <= max * 0.4;

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[10px]">
        <span className="font-display uppercase tracking-wider text-muted">
          {label}
        </span>
        <span
          className="font-mono"
          style={{ color: isGood ? COLOR_GOOD : COLOR_CAUTION }}
        >
          {value.toFixed(1)}{unit}
        </span>
      </div>
      <div className="h-2 bg-surface-2 rounded-full overflow-hidden">
        <div
          className="h-full rounded-full transition-all"
          style={{
            width: `${pct}%`,
            background: isGood ? COLOR_GOOD : COLOR_CAUTION,
          }}
        />
      </div>
    </div>
  );
}

function handleExportCSV(
  runs: BenchmarkRun[],
  latestScore?: BenchmarkScore,
  compareAgainst?: BenchmarkScore | null,
  opts?: {
    brief?: string;
    sessionId?: string;
    soloLabel?: string;
    costSummary?: BenchmarkPanelProps["costSummary"];
    revisionCycles?: number;
    transformedCount?: number;
    proposalCount?: number;
  }
) {
  if (runs.length > 0) {
    exportBenchmarkCSV(runs);
    return;
  }
  if (latestScore && compareAgainst) {
    exportSessionBenchmarkCSV({
      brief: opts?.brief,
      sessionId: opts?.sessionId,
      solo: compareAgainst,
      society: latestScore,
      soloLabel: opts?.soloLabel,
      revisionCycles: opts?.revisionCycles,
      soloTokens: opts?.costSummary?.baseline.tokens,
      societyTokens: opts?.costSummary?.multiagent.tokens,
      soloApiCalls: opts?.costSummary?.baseline.api_calls,
      societyApiCalls: opts?.costSummary?.multiagent.api_calls,
      transformedParcels: opts?.transformedCount,
      totalProposals: opts?.proposalCount,
    });
    return;
  }
  if (latestScore) {
    const singleRun: BenchmarkRun = {
      brief_id: opts?.sessionId ?? "latest",
      baseline: latestScore,
      multiagent: latestScore,
      revision_cycles: 0,
      violations_diff: 0,
      baseline_cost: { tokens: 0, api_calls: 0 },
      multiagent_cost: {
        tokens: opts?.costSummary?.multiagent.tokens ?? 0,
        api_calls: opts?.costSummary?.multiagent.api_calls ?? 0,
      },
    };
    exportBenchmarkCSV([singleRun]);
  }
}

export default function BenchmarkPanel({
  runs,
  loading,
  latestScore,
  baselineScore,
  originalScore,
  costSummary,
  insights,
  accordData,
  planState,
  committedProposals,
  sessionId,
  brief,
  impactSummary,
}: BenchmarkPanelProps) {
  const canExportGeoJSON = !!(planState && committedProposals && committedProposals.length > 0);
  // Prefer solo-agent baseline; fall back to pre-plan score so cheap mode still compares
  const compareAgainst = baselineScore ?? originalScore;
  const soloLabel = baselineScore
    ? "Solo Agent"
    : originalScore
      ? "Pre-plan (OSM)"
      : "Solo";
  const compareLabel = baselineScore
    ? "Solo Agent vs Agent Society"
    : originalScore
      ? "Pre-plan vs Agent Society"
      : null;

  if (loading) {
    return (
      <div className="p-4 text-xs text-muted">Running benchmark…</div>
    );
  }

  const hasScore = latestScore !== undefined;
  const hasRuns = runs.length > 0;
  const latest = hasRuns ? runs[runs.length - 1] : null;
  const changedCount = committedProposals?.filter((p) => p.changed).length ?? 0;
  const proposalCount = committedProposals?.length ?? 0;

  if (!hasScore && !hasRuns) {
    return (
      <div className="p-4 text-xs text-muted">
        No benchmark data yet. Submit a brief to compare.
      </div>
    );
  }

  return (
    <div className="p-4 space-y-4 text-foreground">
      <div className="flex items-center justify-between">
        <h2 className="font-display text-base font-semibold tracking-wider uppercase">
          Solo vs Society
        </h2>
        <div className="flex gap-1">
          <button
            onClick={() =>
              handleExportCSV(runs, latestScore, compareAgainst, {
                brief,
                sessionId,
                soloLabel,
                costSummary,
                transformedCount: changedCount,
                proposalCount,
              })
            }
            className="text-[9px] px-2 py-1 rounded bg-surface-2 hover:bg-surface-3 text-foreground border border-border transition-colors"
            title="Download Solo Agent vs Agent Society metrics as CSV"
          >
            Export CSV
          </button>
          <button
            onClick={() =>
              downloadPlanGeoJSON({
                state: planState ?? null,
                committedProposals: committedProposals ?? [],
                sessionId,
                brief,
              })
            }
            disabled={!canExportGeoJSON}
            className="text-[9px] px-2 py-1 rounded border transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            style={
              canExportGeoJSON
                ? { background: "var(--accent)", color: "var(--accent-foreground)", borderColor: "var(--accent)" }
                : { background: "var(--surface-2)", borderColor: "var(--border)", color: "var(--muted)" }
            }
            title={
              canExportGeoJSON
                ? "Download committed plan as GeoJSON (for QGIS / Mapbox / kepler.gl)"
                : "Available once the plan has been committed"
            }
          >
            Export GeoJSON
          </button>
        </div>
      </div>

      {/* Committed plan score overview */}
      {latestScore && (
        <div className="space-y-2">
          {impactSummary && (
            <p
              className="text-[10px] leading-relaxed px-2 py-1.5 rounded border border-border mb-1"
              style={{ background: "rgba(76,122,94,0.12)" }}
            >
              {buildScoreStory(impactSummary)}
            </p>
          )}
          {proposalCount > 0 && (
            <div className="text-[10px] text-muted mb-1">
              {proposalCount} proposals committed ·{" "}
              <span style={{ color: "var(--survey-green)" }}>
                {changedCount} land-use / height changes
              </span>
              {changedCount === 0 && (
                <span style={{ color: "var(--accent)" }}>
                  {" "}
                  (no visible deltas — agents may have reconfirmed existing use)
                </span>
              )}
            </div>
          )}
          <MetricBar label="Total Score" value={latestScore.total_score} max={100} unit="" />
          <MetricBar label="Green Space" value={latestScore.green_pct} max={30} unit="%" />
          {/* Shannon diversity is typically 0–2.5 — show as raw index */}
          <MetricBar
            label="Diversity (Shannon)"
            value={latestScore.diversity_index}
            max={2.5}
            unit=""
          />
          {/* street_connectivity is ~0–150 (intersections/km² style), not 0–1 */}
          <MetricBar
            label="Connectivity"
            value={latestScore.street_connectivity}
            max={150}
            unit=""
          />
          <MetricBar
            label="Coverage (locked share)"
            value={latestScore.coverage_score * 100}
            max={100}
            unit="%"
          />
          <MetricBar
            label="Building density"
            value={latestScore.building_density}
            max={100}
            unit="%"
          />
          <MetricBar label="Open conflicts" value={latestScore.violations} max={10} higherBetter={false} />
          <MetricBar
            label="Budget used"
            value={latestScore.budget_used / 1_000_000}
            max={
              latestScore.budget_used > 0
                ? Math.max(50, latestScore.budget_used / 1_000_000 * 1.2)
                : 1
            }
            unit="M"
            higherBetter={false}
          />
        </div>
      )}

      {/* Insights */}
      {insights && insights.length > 0 && (
        <div className="border-t border-border pt-3 space-y-2">
          <h3 className="font-display text-[10px] font-semibold text-muted uppercase tracking-widest">
            Insights
          </h3>
          {insights.slice(0, 3).map((ins, i) => (
            <div
              key={i}
              className="p-2 rounded border text-[10px]"
              style={
                ins.type === "positive"
                  ? {
                      background: "rgba(76, 122, 94, 0.15)",
                      borderColor: "rgba(76, 122, 94, 0.5)",
                      color: COLOR_GOOD,
                    }
                  : ins.type === "caution"
                  ? {
                      background: "rgba(214, 162, 76, 0.14)",
                      borderColor: "rgba(214, 162, 76, 0.5)",
                      color: COLOR_CAUTION,
                    }
                  : {
                      background: "var(--surface-2)",
                      borderColor: "var(--border)",
                      color: "var(--foreground)",
                    }
              }
            >
              <div className="font-semibold">
                {ins.type === "positive" ? "●" : ins.type === "caution" ? "▲" : "◆"} {ins.title}
              </div>
              <p className="mt-0.5 text-muted">{ins.description}</p>
            </div>
          ))}
        </div>
      )}

      {/* Live session comparison: solo baseline or pre-plan fallback */}
      {latestScore && compareAgainst && compareLabel && (
        <div className="border-t border-border pt-3 space-y-3">
          <h3 className="font-display text-[10px] font-semibold text-muted uppercase tracking-widest">
            {compareLabel}
          </h3>
          {!baselineScore && originalScore && (
            <p className="text-[9px] text-muted leading-relaxed">
              Full solo-agent baseline was skipped (cheap mode). Comparing against
              the pre-negotiation OSM state instead. Unset cheap mode for a real
              single-agent run on the same brief and parcels.
            </p>
          )}
          <ComparisonTable
            baseline={compareAgainst}
            multiagent={latestScore}
            soloLabel={soloLabel}
            societyLabel="Agent Society"
          />
        </div>
      )}

      {/* Archived runs comparison (when benchmark suite was run) */}
      {hasRuns && latest && !compareAgainst && (
        <>
          <div className="border-t border-border pt-3">
            <h3 className="font-display text-[10px] font-semibold text-muted uppercase tracking-widest mb-3">
              Solo Agent vs Agent Society
            </h3>
            <ComparisonTable
              baseline={latest.baseline}
              multiagent={latest.multiagent}
              soloLabel="Solo Agent"
              societyLabel="Agent Society"
            />
          </div>
        </>
      )}

      {/* Real token cost summary + measured cache / JSON quality */}
      {costSummary && (
        <div className="border-t border-border pt-3 space-y-1">
          <h3 className="font-display text-[10px] font-semibold text-muted uppercase tracking-widest mb-2">
            Session Cost
          </h3>
          <div className="grid grid-cols-2 gap-x-2 text-[10px] font-mono">
            <span className="text-muted">Multi-agent</span>
            <span className="text-right text-foreground">
              {costSummary.multiagent.tokens.toLocaleString()} tokens
            </span>
            <span className="text-muted pl-2">API calls</span>
            <span className="text-right text-muted">{costSummary.multiagent.api_calls}</span>
            <span className="text-muted pl-2">Est. cost</span>
            <span className="text-right" style={{ color: "var(--accent)" }}>
              ${costSummary.multiagent.estimated_usd.toFixed(4)}
            </span>
            {costSummary.multiagent.cached_tokens != null && (
              <>
                <span className="text-muted pl-2">Cached tokens</span>
                <span className="text-right" style={{ color: "var(--survey-green)" }}>
                  {costSummary.multiagent.cached_tokens.toLocaleString()}
                  {costSummary.multiagent.cache_hit_rate != null
                    ? ` (${(costSummary.multiagent.cache_hit_rate * 100).toFixed(1)}%)`
                    : ""}
                </span>
              </>
            )}
            {costSummary.multiagent.malformed_json_rate != null && (
              <>
                <span className="text-muted pl-2">JSON repair/fail</span>
                <span className="text-right text-muted">
                  {(costSummary.multiagent.malformed_json_rate * 100).toFixed(1)}%
                  {costSummary.multiagent.json_ok != null
                    ? ` (ok ${costSummary.multiagent.json_ok}` +
                      `/rep ${costSummary.multiagent.json_repaired ?? 0}` +
                      `/fail ${costSummary.multiagent.json_failed ?? 0})`
                    : ""}
                </span>
              </>
            )}
            <span className="text-muted mt-1">Baseline</span>
            <span className="text-right text-foreground mt-1">
              {costSummary.baseline.tokens.toLocaleString()} tokens
            </span>
            <span className="text-muted pl-2">Est. cost</span>
            <span className="text-right" style={{ color: "var(--survey-green)" }}>
              ${costSummary.baseline.estimated_usd.toFixed(4)}
            </span>
          </div>
          {costSummary.models && (
            <div className="mt-2 pt-2 border-t border-border/60 grid grid-cols-2 gap-x-2 text-[10px] font-mono">
              <span className="text-muted">Domain model</span>
              <span className="text-right text-foreground">{costSummary.models.domain}</span>
              <span className="text-muted">Coordinator</span>
              <span className="text-right text-foreground">{costSummary.models.coordinator}</span>
              <span className="text-muted">Citizen</span>
              <span className="text-right text-muted">{costSummary.models.citizen}</span>
            </div>
          )}
          {costSummary.telemetry && (
            <div className="mt-2 pt-2 border-t border-border/60 grid grid-cols-2 gap-x-2 text-[10px] font-mono">
              <span className="text-muted">MCP prefetches</span>
              <span className="text-right text-foreground">
                {costSummary.telemetry.mcp_prefetch_count}
              </span>
              <span className="text-muted">Native tool_calls</span>
              <span className="text-right text-foreground">
                {costSummary.telemetry.tool_call_count}
              </span>
              <span className="text-muted">Grounding clean/warn</span>
              <span className="text-right text-foreground">
                {costSummary.telemetry.grounding_clean}/
                {costSummary.telemetry.grounding_warned}
              </span>
            </div>
          )}
        </div>
      )}

      {/* ── Accord Signature — multi-axis radar (present after session completes) */}
      {accordData && (
        <div className="border-t border-border pt-3 space-y-2">
          <h3 className="font-display text-[10px] font-semibold text-muted uppercase tracking-widest">
            Accord Signature
          </h3>
          <p className="text-[9px] text-muted leading-relaxed">
            8-axis negotiation profile. Axes 6-8 appear only on the multi-agent
            trace — they measure outcomes that single-agent runs structurally
            cannot produce.
          </p>
          <AccordSignature data={accordData} width={260} />
        </div>
      )}
    </div>
  );
}
