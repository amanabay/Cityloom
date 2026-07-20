import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  applyChangeCap,
  MAX_CHANGED_PARCEL_RATIO,
  rankChangeProposal,
} from "./changeCap";
import type { Parcel, ProposalAction } from "@/lib/all_types";

function parcel(id: string, type = "residential", height = 10): Parcel {
  return {
    id,
    geometry: {
      type: "Polygon",
      coordinates: [
        [
          [0, 0],
          [0.001, 0],
          [0.001, 0.001],
          [0, 0],
        ],
      ],
    },
    centroid: [0.0005, 0.0005],
    type: type as Parcel["type"],
    owner: null,
    height,
    locked: false,
    osm_tags: {},
  };
}

function change(
  id: string,
  agent: string,
  opts: Partial<ProposalAction> = {}
): { agent: string; action: ProposalAction } {
  return {
    agent,
    action: {
      parcel_id: id,
      action: "develop",
      proposed_type: "commercial",
      proposed_height: 20,
      budget_impact: 100_000,
      rationale: "test change",
      cited_mcp_calls: [],
      ...opts,
    },
  };
}

describe("applyChangeCap", () => {
  it("caps changed parcels to ~65% of total site", () => {
    const parcels = Array.from({ length: 20 }, (_, i) => parcel(`p${i}`));
    const proposals = parcels.map((p, i) =>
      change(p.id, "zoning", {
        grounding_warning: i >= 10,
        budget_impact: 200_000 - i * 1000,
      })
    );

    const result = applyChangeCap(proposals, parcels);
    const maxAllowed = Math.floor(20 * MAX_CHANGED_PARCEL_RATIO);
    assert.equal(result.stats.changedBefore, 20);
    assert.equal(result.stats.changedAfter, maxAllowed);
    assert.equal(result.stats.revertedCount, 20 - maxAllowed);
    assert.equal(result.stats.maxAllowedChanges, maxAllowed);

    const realChanges = result.proposals.filter(
      (p) => p.action.action !== "no_change"
    );
    assert.equal(realChanges.length, maxAllowed);

    const keptIds = new Set(realChanges.map((p) => p.action.parcel_id));
    for (let i = 0; i < 10; i++) {
      assert.equal(keptIds.has(`p${i}`), true);
    }
  });

  it("does not exempt forced/priority parcels from the cap", () => {
    const parcels = Array.from({ length: 10 }, (_, i) => parcel(`p${i}`));
    const proposals = parcels.map((p, i) =>
      change(p.id, i < 8 ? "transportation" : "zoning", {
        grounding_warning: i % 2 === 1,
        budget_impact: 50_000 + i,
      })
    );
    const result = applyChangeCap(proposals, parcels);
    assert.ok(result.stats.changedAfter <= result.stats.maxAllowedChanges);
    assert.equal(result.stats.changedAfter, 6);
  });

  it("leaves no_change proposals uncounted as changes", () => {
    const parcels = [parcel("a"), parcel("b"), parcel("c")];
    const proposals = [
      change("a", "zoning"),
      {
        agent: "economic",
        action: {
          parcel_id: "b",
          action: "no_change" as const,
          proposed_type: "residential" as const,
          proposed_height: 10,
          budget_impact: 0,
          rationale: "fine as-is",
          cited_mcp_calls: [],
        },
      },
    ];
    const result = applyChangeCap(proposals, parcels);
    assert.equal(result.stats.changedBefore, 1);
    assert.equal(result.stats.changedAfter, 1);
    assert.equal(result.stats.revertedCount, 0);
  });
});

describe("rankChangeProposal", () => {
  it("ranks clean citations above warnings", () => {
    const orig = parcel("x");
    const clean = rankChangeProposal(
      {
        parcel_id: "x",
        action: "develop",
        proposed_type: "commercial",
        proposed_height: 20,
        budget_impact: 100,
        rationale: "ok",
        cited_mcp_calls: [],
      },
      orig
    );
    const warned = rankChangeProposal(
      {
        parcel_id: "x",
        action: "develop",
        proposed_type: "commercial",
        proposed_height: 20,
        budget_impact: 100,
        rationale: "ok",
        cited_mcp_calls: [],
        grounding_warning: true,
      },
      orig
    );
    assert.ok(clean > warned);
  });
});
