/**
 * Cityloom benchmark CSV exporters.
 * Solo-agent baseline vs multi-agent society scores, process, and cost.
 */

import type { BenchmarkRun, BenchmarkScore } from "@/lib/all_types";

// ── Row helpers ────────────────────────────────────────────────────────────

function absoluteDelta(solo: number, society: number): number {
  return society - solo;
}

function percentChange(solo: number, society: number): string {
  if (!Number.isFinite(solo) || solo === 0) return "";
  return ((100 * (society - solo)) / Math.abs(solo)).toFixed(1);
}

function advantage(
  solo: number,
  society: number,
  higherIsBetter: boolean
): "tie" | "agent_society" | "solo_agent" {
  const d = society - solo;
  if (Math.abs(d) < 1e-6) return "tie";
  if (higherIsBetter) return d > 0 ? "agent_society" : "solo_agent";
  return d < 0 ? "agent_society" : "solo_agent";
}

function metricCsvLine(
  label: string,
  solo: number,
  society: number,
  unit: string,
  higherIsBetter: boolean
): string {
  return [
    label,
    solo.toFixed(4),
    society.toFixed(4),
    absoluteDelta(solo, society).toFixed(4),
    percentChange(solo, society),
    unit,
    higherIsBetter ? "higher" : "lower",
    advantage(solo, society, higherIsBetter),
  ].join(",");
}

const PLAN_QUALITY_METRICS: Array<{
  key: keyof BenchmarkScore;
  label: string;
  unit: string;
  higherIsBetter: boolean;
}> = [
  { key: "total_score", label: "total_score", unit: "points", higherIsBetter: true },
  { key: "violations", label: "violations", unit: "count", higherIsBetter: false },
  { key: "green_pct", label: "green_space_pct", unit: "percent", higherIsBetter: true },
  { key: "diversity_index", label: "diversity_index", unit: "shannon", higherIsBetter: true },
  { key: "coverage_score", label: "coverage_score", unit: "ratio", higherIsBetter: true },
  {
    key: "street_connectivity",
    label: "street_connectivity",
    unit: "index",
    higherIsBetter: true,
  },
  {
    key: "building_density",
    label: "building_density",
    unit: "percent",
    higherIsBetter: true,
  },
  { key: "budget_used", label: "budget_used", unit: "currency", higherIsBetter: false },
];

function headerBlock(generatedAt: string): string[] {
  return [
    "# Cityloom — Solo Agent vs Agent Society Benchmark",
    `# Generated: ${generatedAt}`,
    "#",
    "# Columns:",
    "#   metric — plan quality or process measure",
    "#   solo_agent — single LLM full-plan pass (or pre-plan OSM when baseline skipped)",
    "#   agent_society — multi-agent Parcel Arbitration Protocol",
    "#   delta — agent_society − solo_agent",
    "#   pct_change — percent change relative to solo_agent",
    "#   unit — measurement unit",
    "#   better_when — whether higher or lower is preferred",
    "#   advantage — which approach wins on this metric",
    "#",
  ];
}

function singleRunBody(run: BenchmarkRun): string[] {
  const s = run.baseline;
  const m = run.multiagent;
  const lines: string[] = [];

  lines.push(
    "section,metric,solo_agent,agent_society,delta,pct_change,unit,better_when,advantage"
  );

  for (const def of PLAN_QUALITY_METRICS) {
    const soloVal = Number(s[def.key]);
    const socVal = Number(m[def.key]);
    lines.push(
      `plan_quality,${metricCsvLine(def.label, soloVal, socVal, def.unit, def.higherIsBetter)}`
    );
  }

  lines.push("");
  lines.push(
    "section,metric,solo_agent,agent_society,delta,pct_change,unit,better_when,advantage"
  );
  lines.push(
    `process,revision_cycles,,${run.revision_cycles},,,rounds,,agent_society`
  );
  lines.push(
    `process,violations_diff,,${run.violations_diff.toFixed(4)},,,count,lower,`
  );
  lines.push(
    `cost,tokens,${run.baseline_cost.tokens},${run.multiagent_cost.tokens},${run.multiagent_cost.tokens - run.baseline_cost.tokens},${percentChange(run.baseline_cost.tokens, run.multiagent_cost.tokens)},tokens,lower,`
  );
  lines.push(
    `cost,api_calls,${run.baseline_cost.api_calls},${run.multiagent_cost.api_calls},${run.multiagent_cost.api_calls - run.baseline_cost.api_calls},,calls,lower,`
  );

  const soloEff =
    run.baseline_cost.tokens > 0
      ? (s.total_score / run.baseline_cost.tokens) * 1000
      : 0;
  const socEff =
    run.multiagent_cost.tokens > 0
      ? (m.total_score / run.multiagent_cost.tokens) * 1000
      : 0;
  lines.push(
    `efficiency,${metricCsvLine("score_per_1k_tokens", soloEff, socEff, "pts/1k_tok", true)}`
  );

  lines.push("");
  lines.push("# Methodology");
  lines.push(
    "# Solo Agent: one model receives the full brief + parcel set and proposes a complete plan in a single pass."
  );
  lines.push(
    "# Agent Society: Coordinator + Zoning/Transportation/Sustainability/Economic specialists negotiate (propose → detect conflicts → up to 3 rounds → vote/formula) over shared real parcels."
  );
  lines.push(
    "# Scores: parcel-first quality via calculatePOIMetrics + calculateDerivedMetrics (diversity, green ratio, connectivity, density, violations)."
  );

  return lines;
}

function multiRunBody(runs: BenchmarkRun[]): string[] {
  const lines: string[] = [];
  lines.push(
    [
      "brief_id",
      "solo_total_score",
      "society_total_score",
      "score_delta",
      "solo_violations",
      "society_violations",
      "solo_green_pct",
      "society_green_pct",
      "solo_diversity",
      "society_diversity",
      "solo_connectivity",
      "society_connectivity",
      "solo_coverage",
      "society_coverage",
      "solo_density",
      "society_density",
      "solo_budget",
      "society_budget",
      "revision_cycles",
      "violations_diff",
      "solo_tokens",
      "society_tokens",
      "solo_api_calls",
      "society_api_calls",
      "score_advantage",
    ].join(",")
  );

  for (const run of runs) {
    const s = run.baseline;
    const m = run.multiagent;
    lines.push(
      [
        run.brief_id,
        s.total_score.toFixed(4),
        m.total_score.toFixed(4),
        (m.total_score - s.total_score).toFixed(4),
        s.violations,
        m.violations,
        s.green_pct.toFixed(2),
        m.green_pct.toFixed(2),
        s.diversity_index.toFixed(4),
        m.diversity_index.toFixed(4),
        s.street_connectivity.toFixed(4),
        m.street_connectivity.toFixed(4),
        s.coverage_score.toFixed(4),
        m.coverage_score.toFixed(4),
        s.building_density.toFixed(4),
        m.building_density.toFixed(4),
        s.budget_used,
        m.budget_used,
        run.revision_cycles,
        run.violations_diff.toFixed(2),
        run.baseline_cost.tokens,
        run.multiagent_cost.tokens,
        run.baseline_cost.api_calls,
        run.multiagent_cost.api_calls,
        advantage(s.total_score, m.total_score, true),
      ].join(",")
    );
  }

  lines.push("");
  lines.push("# Methodology");
  lines.push(
    "# Each row is one brief. Solo = single-agent baseline; Society = multi-agent negotiation."
  );
  return lines;
}

/** Detailed CSV comparing Solo Agent vs Agent Society. */
export function generateMetricsCSV(runs: BenchmarkRun[]): string {
  const lines = headerBlock(new Date().toISOString());
  if (runs.length === 1) {
    lines.push(...singleRunBody(runs[0]));
  } else {
    lines.push(...multiRunBody(runs));
  }
  return lines.join("\n");
}

/**
 * Session-level export when scores + cost exist but not a formal BenchmarkRun suite.
 */
export function generateSessionBenchmarkCSV(args: {
  brief?: string;
  sessionId?: string;
  solo: BenchmarkScore;
  society: BenchmarkScore;
  soloLabel?: string;
  revisionCycles?: number;
  soloTokens?: number;
  societyTokens?: number;
  soloApiCalls?: number;
  societyApiCalls?: number;
  transformedParcels?: number;
  totalProposals?: number;
}): string {
  const run: BenchmarkRun = {
    brief_id: args.sessionId ?? args.brief?.slice(0, 40) ?? "session",
    baseline: args.solo,
    multiagent: args.society,
    revision_cycles: args.revisionCycles ?? 0,
    violations_diff: args.solo.violations - args.society.violations,
    baseline_cost: {
      tokens: args.soloTokens ?? 0,
      api_calls: args.soloApiCalls ?? 0,
    },
    multiagent_cost: {
      tokens: args.societyTokens ?? 0,
      api_calls: args.societyApiCalls ?? 0,
    },
  };

  const footer = [
    "",
    "# Session context",
    `session_id,${JSON.stringify(args.sessionId ?? "")}`,
    `brief,${JSON.stringify(args.brief ?? "")}`,
    `solo_label,${JSON.stringify(args.soloLabel ?? "solo_agent")}`,
    `transformed_parcels,${args.transformedParcels ?? ""}`,
    `total_committed_proposals,${args.totalProposals ?? ""}`,
  ].join("\n");

  return generateMetricsCSV([run]) + "\n" + footer;
}

export function downloadCSV(content: string, filename: string): void {
  const blob = new Blob([content], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function exportBenchmarkCSV(runs: BenchmarkRun[]): void {
  const day = new Date().toISOString().split("T")[0];
  downloadCSV(generateMetricsCSV(runs), `cityloom-solo-vs-society-${day}.csv`);
}

export function exportSessionBenchmarkCSV(
  args: Parameters<typeof generateSessionBenchmarkCSV>[0]
): void {
  const day = new Date().toISOString().split("T")[0];
  const id = (args.sessionId ?? "session").slice(0, 8);
  downloadCSV(
    generateSessionBenchmarkCSV(args),
    `cityloom-benchmark-${id}-${day}.csv`
  );
}
