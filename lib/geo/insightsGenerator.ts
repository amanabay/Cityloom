/**
 * Cityloom decision-rationale insights from a BenchmarkScore.
 * Rule thresholds mirror the derived-metric bands used in site briefs.
 */

import type { BenchmarkScore } from "@/lib/all_types";

export interface Insight {
  title: string;
  description: string;
  confidence: "high" | "medium" | "low";
  type: "positive" | "neutral" | "caution";
}

type InsightRule = {
  id: string;
  test: (s: BenchmarkScore) => boolean;
  build: (s: BenchmarkScore) => Insight;
};

const RULES: InsightRule[] = [
  {
    id: "dense-fabric",
    test: (s) => s.building_density >= 40,
    build: (s) => ({
      title: "Dense urban fabric",
      description: `Built coverage at ${s.building_density.toFixed(1)}% reads as a compact city block pattern.`,
      confidence: "high",
      type: "positive",
    }),
  },
  {
    id: "open-fabric",
    test: (s) => s.building_density < 20,
    build: (s) => ({
      title: "Open / lower density",
      description: `Built coverage at ${s.building_density.toFixed(1)}% suggests more open or low-rise fabric.`,
      confidence: "high",
      type: "caution",
    }),
  },
  {
    id: "strong-green",
    test: (s) => s.green_pct >= 20,
    build: (s) => ({
      title: "Strong green share",
      description: `Park / greenery at ${s.green_pct.toFixed(1)}% meets a healthy open-space threshold.`,
      confidence: "high",
      type: "positive",
    }),
  },
  {
    id: "thin-green",
    test: (s) => s.green_pct < 10,
    build: (s) => ({
      title: "Thin green cover",
      description: `Only ${s.green_pct.toFixed(1)}% green — limited park access in this plan.`,
      confidence: "high",
      type: "caution",
    }),
  },
  {
    id: "varied-mix",
    test: (s) => s.diversity_index >= 1.5,
    build: () => ({
      title: "Varied land-use mix",
      description:
        "Land-use Shannon diversity is high — homes, work, and civic uses are not mono-dominant.",
      confidence: "medium",
      type: "positive",
    }),
  },
  {
    id: "narrow-mix",
    test: (s) => s.diversity_index < 0.8,
    build: () => ({
      title: "Narrow land-use mix",
      description:
        "Diversity is low; the plan may concentrate on one or two use types.",
      confidence: "medium",
      type: "caution",
    }),
  },
  {
    id: "connected-streets",
    test: (s) => s.street_connectivity >= 60,
    build: () => ({
      title: "Connected street pattern",
      description:
        "Connectivity score is strong, supporting walkability and short routes.",
      confidence: "medium",
      type: "positive",
    }),
  },
  {
    id: "weak-network",
    test: (s) => s.street_connectivity < 25,
    build: () => ({
      title: "Weaker network access",
      description:
        "Connectivity is low — some parcels may feel isolated from streets and destinations.",
      confidence: "medium",
      type: "caution",
    }),
  },
  {
    id: "clean-constraints",
    test: (s) => s.violations === 0,
    build: () => ({
      title: "Clean constraint set",
      description: "No open constraint violations remain on the committed plan.",
      confidence: "high",
      type: "positive",
    }),
  },
  {
    id: "open-flags",
    test: (s) => s.violations >= 3,
    build: (s) => ({
      title: "Open constraint flags",
      description: `${s.violations} unresolved flags — review height, green floor, or budget before adoption.`,
      confidence: "high",
      type: "caution",
    }),
  },
  {
    id: "decided-footprint",
    test: (s) => s.coverage_score >= 0.6,
    build: (s) => ({
      title: "Decided footprint",
      description: `${(s.coverage_score * 100).toFixed(0)}% of parcels were locked by the commission.`,
      confidence: "medium",
      type: "neutral",
    }),
  },
];

/**
 * Produce a short list of observations about a committed commission plan.
 */
export function generateInsights(score: BenchmarkScore): Insight[] {
  const out = RULES.filter((r) => r.test(score)).map((r) => r.build(score));

  if (out.length === 0) {
    out.push({
      title: "Balanced outcomes",
      description:
        "Metrics sit mid-range without strong highs or lows — inspect the map and pillars for detail.",
      confidence: "low",
      type: "neutral",
    });
  }

  return out;
}

const CONFIDENCE_COPY: Record<Insight["confidence"], string> = {
  high: "Based on direct plan metrics with clear thresholds.",
  medium: "Based on derived indices; interpret alongside the map.",
  low: "Weak signal — treat as a prompt for further review.",
};

export function getConfidenceExplanation(
  confidence: Insight["confidence"]
): string {
  return CONFIDENCE_COPY[confidence];
}
