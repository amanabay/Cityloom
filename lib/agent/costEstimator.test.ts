import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { estimateConstructionCost, sumProposalCosts } from "./costEstimator";
import type { Parcel } from "@/lib/all_types";

function parcel(id: string, type: Parcel["type"] = "residential"): Parcel {
  return {
    id,
    type,
    height: 14,
    geometry: {
      type: "Polygon",
      coordinates: [
        [
          [139.7, 35.65],
          [139.7005, 35.65],
          [139.7005, 35.6505],
          [139.7, 35.6505],
          [139.7, 35.65],
        ],
      ],
    },
    centroid: [139.70025, 35.65025],
    owner: null,
    locked: false,
    osm_tags: {},
  };
}

describe("estimateConstructionCost", () => {
  it("returns higher cost for commercial than residential at same height", () => {
    const p = parcel("a");
    const res = estimateConstructionCost(p, "residential", 14);
    const com = estimateConstructionCost(p, "commercial", 14);
    assert.ok(com.totalCost > res.totalCost);
    assert.ok(res.totalCost > 0);
    assert.match(res.formula, /m²/);
    assert.match(res.formula, /\$/);
  });

  it("scales with height (more floors)", () => {
    const p = parcel("b");
    const low = estimateConstructionCost(p, "residential", 7);
    const high = estimateConstructionCost(p, "residential", 28);
    assert.ok(high.totalCost > low.totalCost);
    assert.ok(high.floors > low.floors);
  });

  it("sumProposalCosts aggregates parcel estimates", () => {
    const parcels = [parcel("a"), parcel("b")];
    const sum = sumProposalCosts(
      [
        { parcel_id: "a", proposed_type: "commercial", proposed_height: 14 },
        { parcel_id: "b", proposed_type: "park", proposed_height: 0 },
      ],
      parcels
    );
    assert.ok(sum > 0);
  });
});
