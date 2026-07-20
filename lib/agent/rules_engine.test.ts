// Unit tests for the deterministic rules engine.
// Run: npx tsx --test lib/agent/rules_engine.test.ts

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { detectConflicts, validateProposal } from "./rules_engine";
import type { Parcel, Constraints, ProposalAction } from "@/lib/all_types";

function makeParcel(
  id: string,
  type: Parcel["type"] = "residential",
  height = 10
): Parcel {
  return {
    id,
    geometry: {
      type: "Polygon",
      coordinates: [
        [
          [0, 0],
          [0.001, 0],
          [0.001, 0.001],
          [0, 0.001],
          [0, 0],
        ],
      ],
    },
    centroid: [0.0005, 0.0005],
    type,
    owner: null,
    height,
    locked: false,
    osm_tags: {},
  };
}

const baseConstraints: Constraints = {
  budget_cap: 1_000_000,
  budget_spent: 0,
  green_space_min_pct: 15,
  max_height: 40,
  target_density: "medium",
};

function prop(
  agent: string,
  parcel_id: string,
  overrides: Partial<ProposalAction> = {}
): { agent: string; action: ProposalAction } {
  return {
    agent,
    action: {
      parcel_id,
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

describe("detectConflicts", () => {
  it("emits same_parcel when two agents propose different uses", () => {
    const parcels = [makeParcel("p1")];
    const conflicts = detectConflicts({
      proposals: [
        prop("zoning", "p1", { proposed_type: "residential" }),
        prop("economic", "p1", { proposed_type: "commercial" }),
      ],
      parcels,
      adjacency: { p1: [] },
      constraints: baseConstraints,
      currentRound: 1,
    });
    assert.ok(conflicts.some((c) => c.conflict_type === "same_parcel"));
    assert.deepEqual(
      conflicts.find((c) => c.conflict_type === "same_parcel")?.agents_involved.sort(),
      ["economic", "zoning"]
    );
  });

  it("does not emit same_parcel when agents agree on use", () => {
    const parcels = [makeParcel("p1")];
    const conflicts = detectConflicts({
      proposals: [
        prop("zoning", "p1", { proposed_type: "residential" }),
        prop("economic", "p1", { proposed_type: "residential" }),
      ],
      parcels,
      adjacency: { p1: [] },
      constraints: baseConstraints,
      currentRound: 1,
    });
    assert.equal(
      conflicts.filter((c) => c.conflict_type === "same_parcel").length,
      0
    );
  });

  it("emits height_violation when proposed_height exceeds max", () => {
    const parcels = [makeParcel("p1")];
    const conflicts = detectConflicts({
      proposals: [prop("zoning", "p1", { proposed_height: 99 })],
      parcels,
      adjacency: { p1: [] },
      constraints: baseConstraints,
      currentRound: 1,
    });
    assert.ok(conflicts.some((c) => c.conflict_type === "height_violation"));
  });

  it("uses MCP height limit when stricter than session max", () => {
    const parcels = [makeParcel("p1")];
    const conflicts = detectConflicts({
      proposals: [prop("zoning", "p1", { proposed_height: 30 })],
      parcels,
      adjacency: { p1: [] },
      constraints: baseConstraints, // session max 40
      currentRound: 1,
      heightLimitsByParcel: { p1: 25 }, // MCP zone max 25
    });
    assert.ok(conflicts.some((c) => c.conflict_type === "height_violation"));
  });

  it("allows height under MCP limit even if near session max", () => {
    const parcels = [makeParcel("p1")];
    const conflicts = detectConflicts({
      proposals: [prop("zoning", "p1", { proposed_height: 24 })],
      parcels,
      adjacency: { p1: [] },
      constraints: baseConstraints,
      currentRound: 1,
      heightLimitsByParcel: { p1: 25 },
    });
    assert.equal(
      conflicts.filter((c) => c.conflict_type === "height_violation").length,
      0
    );
  });

  it("emits green_space_violation when converting park", () => {
    const parcels = [makeParcel("park1", "park")];
    const conflicts = detectConflicts({
      proposals: [
        prop("economic", "park1", {
          proposed_type: "commercial",
          action: "develop",
        }),
      ],
      parcels,
      adjacency: { park1: [] },
      constraints: baseConstraints,
      currentRound: 1,
    });
    assert.ok(
      conflicts.some((c) => c.conflict_type === "green_space_violation")
    );
  });

  it("emits budget_overrun when batch spend exceeds cap", () => {
    const parcels = [makeParcel("p1"), makeParcel("p2")];
    const conflicts = detectConflicts({
      proposals: [
        prop("zoning", "p1", { budget_impact: 600_000 }),
        prop("economic", "p2", { budget_impact: 600_000 }),
      ],
      parcels,
      adjacency: { p1: [], p2: [] },
      constraints: baseConstraints, // cap 1e6
      currentRound: 1,
    });
    assert.ok(conflicts.some((c) => c.conflict_type === "budget_overrun"));
  });

  it("emits broken_connectivity when develop has no road neighbor", () => {
    const parcels = [makeParcel("p1", "residential"), makeParcel("p2", "residential")];
    const conflicts = detectConflicts({
      proposals: [prop("zoning", "p1", { action: "develop" })],
      parcels,
      adjacency: { p1: ["p2"], p2: ["p1"] },
      constraints: baseConstraints,
      currentRound: 1,
    });
    assert.ok(
      conflicts.some((c) => c.conflict_type === "broken_connectivity")
    );
  });

  it("skips unknown parcel ids silently", () => {
    const conflicts = detectConflicts({
      proposals: [prop("zoning", "missing")],
      parcels: [makeParcel("p1")],
      adjacency: {},
      constraints: baseConstraints,
      currentRound: 1,
    });
    assert.equal(conflicts.length, 0);
  });
});

describe("validateProposal", () => {
  it("flags height and park conversion", () => {
    const park = makeParcel("park1", "park");
    const v = validateProposal(
      {
        parcel_id: "park1",
        action: "develop",
        proposed_type: "commercial",
        proposed_height: 100,
        budget_impact: 50,
        rationale: "x",
        cited_mcp_calls: [],
      },
      park,
      baseConstraints
    );
    assert.ok(v.some((s) => /height/i.test(s)));
    assert.ok(v.some((s) => /green/i.test(s)));
  });
});
