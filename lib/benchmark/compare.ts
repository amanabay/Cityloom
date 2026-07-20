// Lightweight multi-run comparison harness.
// Aggregates live-session style scores into mean ± min/max for pitch tables.
// Does not re-run the full LLM pipeline — pair with recorded runs or inject
// BenchmarkRun rows from live cost_summary + score events.

import type { BenchmarkRun, BenchmarkScore } from "@/lib/all_types";
import { generateMetricsCSV } from "./exportMetrics";

export interface AggregateMetric {
  mean: number;
  min: number;
  max: number;
  n: number;
}

export interface CompareSummary {
  brief_id: string;
  n_runs: number;
  multiagent_score: AggregateMetric;
  baseline_score: AggregateMetric;
  multiagent_tokens: AggregateMetric;
  baseline_tokens: AggregateMetric;
  multiagent_api_calls: AggregateMetric;
  baseline_api_calls: AggregateMetric;
  revision_cycles: AggregateMetric;
  violations_diff: AggregateMetric;
}

function agg(values: number[]): AggregateMetric {
  if (values.length === 0) {
    return { mean: 0, min: 0, max: 0, n: 0 };
  }
  const sum = values.reduce((a, b) => a + b, 0);
  return {
    mean: sum / values.length,
    min: Math.min(...values),
    max: Math.max(...values),
    n: values.length,
  };
}

/**
 * Collapse n BenchmarkRun rows for the same brief into mean ± min/max.
 * Call once per brief after collecting n independent session results.
 */
export function summarizeRuns(briefId: string, runs: BenchmarkRun[]): CompareSummary {
  const forBrief = runs.filter((r) => r.brief_id === briefId);
  return {
    brief_id: briefId,
    n_runs: forBrief.length,
    multiagent_score: agg(forBrief.map((r) => r.multiagent.total_score)),
    baseline_score: agg(forBrief.map((r) => r.baseline.total_score)),
    multiagent_tokens: agg(forBrief.map((r) => r.multiagent_cost.tokens)),
    baseline_tokens: agg(forBrief.map((r) => r.baseline_cost.tokens)),
    multiagent_api_calls: agg(forBrief.map((r) => r.multiagent_cost.api_calls)),
    baseline_api_calls: agg(forBrief.map((r) => r.baseline_cost.api_calls)),
    revision_cycles: agg(forBrief.map((r) => r.revision_cycles)),
    violations_diff: agg(forBrief.map((r) => r.violations_diff)),
  };
}

/**
 * Build a BenchmarkRun from a single live session's score + cost payloads.
 * Used to accumulate n=3 rows without re-invoking the LLM offline.
 */
export function runFromSession(args: {
  brief_id: string;
  multiagent: BenchmarkScore;
  baseline: BenchmarkScore;
  revision_cycles: number;
  multiagent_cost: { tokens: number; api_calls: number };
  baseline_cost: { tokens: number; api_calls: number };
}): BenchmarkRun {
  return {
    brief_id: args.brief_id,
    baseline: args.baseline,
    multiagent: args.multiagent,
    revision_cycles: args.revision_cycles,
    violations_diff: args.baseline.violations - args.multiagent.violations,
    baseline_cost: args.baseline_cost,
    multiagent_cost: args.multiagent_cost,
  };
}

/** Markdown table for pitch slides (mean ± min–max). */
export function formatSummaryMarkdown(summaries: CompareSummary[]): string {
  const lines = [
    "| Brief | n | Multi-agent score | Baseline score | MA tokens | BL tokens |",
    "|-------|---|-------------------|----------------|-----------|-----------|",
  ];
  for (const s of summaries) {
    const fmt = (m: AggregateMetric) =>
      m.n === 0
        ? "—"
        : `${m.mean.toFixed(1)} (${m.min.toFixed(1)}–${m.max.toFixed(1)})`;
    lines.push(
      `| ${s.brief_id} | ${s.n_runs} | ${fmt(s.multiagent_score)} | ${fmt(s.baseline_score)} | ${fmt(s.multiagent_tokens)} | ${fmt(s.baseline_tokens)} |`
    );
  }
  return lines.join("\n");
}

/** CSV for all raw runs + optional aggregate rows. */
export function exportCompareCSV(runs: BenchmarkRun[]): string {
  return generateMetricsCSV(runs);
}
