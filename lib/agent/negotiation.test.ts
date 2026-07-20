// Negotiation + vote unit tests
// Run: npx tsx --test lib/agent/negotiation.test.ts

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { weightedMediation } from "./negotiation";
import { heuristicBallot } from "./negotiation_vote";
import type { ProposalAction } from "@/lib/all_types";

function cand(
  agent: string,
  overrides: Partial<ProposalAction> = {}
): { agent: string; action: ProposalAction } {
  return {
    agent,
    action: {
      parcel_id: "p1",
      action: "develop",
      proposed_type: "residential",
      proposed_height: 20,
      budget_impact: 100_000,
      rationale: "test",
      cited_mcp_calls: [],
      ...overrides,
    },
  };
}

describe("weightedMediation", () => {
  it("returns empty string when no candidates", () => {
    assert.equal(weightedMediation([], []), "");
  });

  it("picks highest weighted score from real ballots", () => {
    const candidates = [cand("zoning"), cand("economic")];
    const votes = [
      {
        voter: "zoning",
        scores: { zoning: 5, economic: 2 },
      },
      {
        voter: "economic",
        scores: { zoning: 2, economic: 5 },
      },
      {
        voter: "sustainability",
        scores: { zoning: 4, economic: 2 },
      },
      {
        voter: "transportation",
        scores: { zoning: 4, economic: 3 },
      },
      {
        voter: "coordinator",
        scores: { zoning: 4, economic: 3 },
      },
    ];
    const winner = weightedMediation(candidates, votes);
    assert.equal(winner, "zoning");
  });
});

describe("heuristicBallot", () => {
  it("prefers own agent at score 5", () => {
    const scores = heuristicBallot("sustainability", [
      cand("sustainability", { proposed_type: "park", action: "reserve" }),
      cand("economic", { proposed_type: "commercial" }),
    ]);
    assert.equal(scores.sustainability, 5);
    assert.ok(scores.economic <= 3);
  });

  it("penalizes grounding_warning", () => {
    const clean = heuristicBallot("zoning", [cand("economic")]);
    const warned = heuristicBallot("zoning", [
      cand("economic", { grounding_warning: true }),
    ]);
    assert.ok(warned.economic <= clean.economic);
  });
});
