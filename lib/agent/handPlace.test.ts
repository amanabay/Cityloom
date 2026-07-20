import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { applyHandPlace } from "./handPlace";
import type { CityState, Parcel } from "@/lib/all_types";

function poly(): Parcel["geometry"] {
  return {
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
  };
}

function baseState(overrides?: Partial<Parcel>): CityState {
  const parcel: Parcel = {
    id: "p1",
    geometry: poly(),
    centroid: [0.0005, 0.0005],
    type: "empty",
    owner: null,
    height: 0,
    locked: false,
    osm_tags: {},
    ...overrides,
  };
  return {
    parcels: [parcel],
    original_parcels: [{ ...parcel }],
    adjacency: { p1: [] },
    constraints: {
      budget_cap: 1_000_000,
      budget_spent: 0,
      green_space_min_pct: 5,
      max_height: 40,
      target_density: "medium",
    },
    event_log: [],
    round: 3,
    conflicts: [],
    resolutions: [],
  };
}

describe("applyHandPlace", () => {
  it("applies park on unlocked empty parcel", () => {
    const result = applyHandPlace({
      state: baseState(),
      parcelId: "p1",
      proposed_type: "park",
      proposed_height: 0,
    });
    assert.equal(result.ok, true);
    assert.equal(result.nextState?.parcels[0].type, "park");
    assert.equal(result.nextState?.parcels[0].owner, "user");
    assert.equal(result.nextState?.parcels[0].locked, true);
    assert.equal(result.event?.agent, "user");
  });

  it("allows council override on locked parcels by default", () => {
    const result = applyHandPlace({
      state: baseState({ locked: true, type: "commercial", height: 20 }),
      parcelId: "p1",
      proposed_type: "park",
      proposed_height: 0,
    });
    assert.equal(result.ok, true);
    assert.equal(result.nextState?.parcels[0].type, "park");
    assert.equal(result.nextState?.parcels[0].owner, "user");
    assert.match(result.proposal?.rationale ?? "", /override/i);
  });

  it("rejects locked parcels when allowOverride is false", () => {
    const result = applyHandPlace({
      state: baseState({ locked: true }),
      parcelId: "p1",
      proposed_type: "residential",
      proposed_height: 12,
      allowOverride: false,
    });
    assert.equal(result.ok, false);
    assert.match(result.error ?? "", /locked/i);
  });

  it("rejects height over session max", () => {
    const result = applyHandPlace({
      state: baseState(),
      parcelId: "p1",
      proposed_type: "commercial",
      proposed_height: 99,
    });
    assert.equal(result.ok, false);
    assert.ok(result.conflicts?.includes("height_violation"));
  });
});
