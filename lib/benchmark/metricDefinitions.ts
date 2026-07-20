// metricDefinitions.ts — delta helpers for the BenchmarkPanel ComparisonTable.
//
// Provides getDeltaIndicator, getDeltaColor, formatMetricValue, calculateDelta
// to compare baseline vs. multi-agent negotiated plan scores.

import type { BenchmarkScore } from "@/lib/all_types";

// ── Token colours (matches globals.css design tokens) ────────────────────
export const DELTA_COLORS = {
  positive: "var(--survey-green)",  // multi-agent beat baseline
  negative: "var(--redline)",       // multi-agent lost to baseline
  neutral:  "var(--muted)",         // within noise threshold
  accent:   "var(--accent)",        // amber — emphasis
} as const;

// ── Metric definitions ───────────────────────────────────────────────────

export type MetricId = keyof BenchmarkScore;

export interface MetricDefinition {
  id: MetricId;
  label: string;
  unit: string;
  /** true = higher value is better (green delta); false = lower is better */
  higherBetter: boolean;
  /** Fractional change below which the delta is considered noise */
  noiseThreshold: number;
  description: string;
  /** Max reference value for a 0-100 bar display */
  displayMax: number;
}

export const METRIC_DEFINITIONS: MetricDefinition[] = [
  {
    id: "total_score",
    label: "Overall plan quality",
    unit: "pts",
    higherBetter: true,
    noiseThreshold: 0.02,
    description:
      "How well the plan balances greenery, walkability, mix of uses, and coverage (0–100)",
    displayMax: 100,
  },
  {
    id: "diversity_index",
    label: "Neighborhood mix",
    unit: "",
    higherBetter: true,
    noiseThreshold: 0.05,
    description:
      "Variety of homes, shops, parks, and civic space — higher means a more mixed place",
    displayMax: 2.1,
  },
  {
    id: "coverage_score",
    label: "How much of the area is planned",
    unit: "%",
    higherBetter: true,
    noiseThreshold: 0.03,
    description: "Share of parcels the commission actually decided on",
    displayMax: 1,
  },
  {
    id: "green_pct",
    label: "Parks & greenery",
    unit: "%",
    higherBetter: true,
    noiseThreshold: 0.02,
    description: "Share of the study area that is park or green space (target often ≥15%)",
    displayMax: 30,
  },
  {
    id: "street_connectivity",
    label: "Walkability",
    unit: "",
    higherBetter: true,
    noiseThreshold: 0.04,
    description: "How well streets link the area — higher supports walking and transit access",
    displayMax: 150,
  },
  {
    id: "building_density",
    label: "Built intensity",
    unit: "",
    higherBetter: true,
    noiseThreshold: 0.04,
    description: "How tightly buildings pack the area",
    displayMax: 60,
  },
  {
    id: "violations",
    label: "Open issues",
    unit: "",
    higherBetter: false,
    noiseThreshold: 0.0,
    description: "Rule conflicts still flagged after negotiation (lower is better)",
    displayMax: 20,
  },
  {
    id: "budget_used",
    label: "Investment used",
    unit: "$M",
    higherBetter: false,
    noiseThreshold: 0.02,
    description: "How much of the planning budget this round spends",
    displayMax: 1_000_000_000,
  },
];

// ── Utility functions ────────────────────────────────────────────────────

/** Format a raw metric value for compact display. */
export function formatMetricValue(
  value: number,
  def: MetricDefinition
): string {
  switch (def.id) {
    case "budget_used":
      return `$${(value / 1_000_000).toFixed(1)}M`;
    case "coverage_score":
      return `${(value * 100).toFixed(0)}%`;
    case "diversity_index":
      return value.toFixed(2);
    case "violations":
      return String(Math.round(value));
    default:
      return `${value.toFixed(1)}${def.unit !== "pts" && def.unit !== "n" ? "" : ""}`;
  }
}

/** Absolute and relative delta between baseline and multi-agent values. */
export function calculateDelta(
  baseline: number,
  multiagent: number,
  def: MetricDefinition
): { abs: number; pct: number; significant: boolean } {
  const abs = multiagent - baseline;
  const pct = baseline !== 0 ? abs / Math.abs(baseline) : 0;
  const significant = Math.abs(pct) > def.noiseThreshold;
  return { abs, pct, significant };
}

/** Arrow or dash indicator for a delta. */
export function getDeltaIndicator(
  delta: ReturnType<typeof calculateDelta>,
  def: MetricDefinition
): string {
  if (!delta.significant) return "–";
  const improved = def.higherBetter ? delta.abs > 0 : delta.abs < 0;
  return improved ? "▲" : "▼";
}

/** CSS color token for a delta. */
export function getDeltaColor(
  delta: ReturnType<typeof calculateDelta>,
  def: MetricDefinition
): string {
  if (!delta.significant) return DELTA_COLORS.neutral;
  const improved = def.higherBetter ? delta.abs > 0 : delta.abs < 0;
  return improved ? DELTA_COLORS.positive : DELTA_COLORS.negative;
}
