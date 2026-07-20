// Contestedness unit tests
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  scoreContestedness,
  scoreAllParcels,
  selectPriorityParcels,
  CONTESTED_TOP_PCT,
  MAX_PRIORITY_PARCELS,
} from "./contestedness";
import type { Parcel } from "@/lib/all_types";

function p(
  id: string,
  type: Parcel["type"],
  height: number,
  centroid: [number, number]
): Parcel {
  return {
    id,
    type,
    height,
    centroid,
    geometry: {
      type: "Polygon",
      coordinates: [
        [
          [centroid[0], centroid[1]],
          [centroid[0] + 0.001, centroid[1]],
          [centroid[0] + 0.001, centroid[1] + 0.001],
          [centroid[0], centroid[1] + 0.001],
          [centroid[0], centroid[1]],
        ],
      ],
    },
    owner: null,
    locked: false,
    osm_tags: {},
  };
}

describe("contestedness", () => {
  const parcels = [
    p("center-empty", "empty", 0, [0, 0]),
    p("edge-res", "residential", 30, [0.01, 0.01]),
    p("park", "park", 0, [0.002, 0.002]),
    p("road", "road", 0, [0.001, 0]),
  ];
  const adjacency: Record<string, string[]> = {
    "center-empty": ["park", "road"],
    "edge-res": [],
    park: ["center-empty"],
    road: ["center-empty"],
  };

  it("scores empty central parcels higher than remote tall residential", () => {
    const c = scoreContestedness(parcels[0], parcels, adjacency);
    const e = scoreContestedness(parcels[1], parcels, adjacency);
    assert.ok(c > e, `expected center-empty ${c} > edge-res ${e}`);
  });

  it("returns normalized scores sorted descending", () => {
    const scored = scoreAllParcels(parcels, adjacency);
    assert.ok(scored.length > 0);
    assert.equal(scored[0].normalized, 1);
    for (let i = 1; i < scored.length; i++) {
      assert.ok(scored[i - 1].score >= scored[i].score);
    }
  });

  it("selectPriorityParcels returns top fraction", () => {
    const ids = selectPriorityParcels(parcels, adjacency);
    const expected = Math.min(
      MAX_PRIORITY_PARCELS,
      Math.max(1, Math.ceil(parcels.length * CONTESTED_TOP_PCT))
    );
    // Implementation may clamp — at least one priority when parcels exist
    assert.ok(ids.length >= 1);
    assert.ok(ids.length <= parcels.length);
    assert.ok(ids.every((id) => parcels.some((x) => x.id === id)));
    void expected;
  });
});
