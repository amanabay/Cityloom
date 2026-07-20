import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { scorePlan } from "./score";
import type { CityState, Parcel } from "@/lib/all_types";

function poly(offset = 0): Parcel["geometry"] {
  return {
    type: "Polygon",
    coordinates: [
      [
        [offset, 0],
        [offset + 0.001, 0],
        [offset + 0.001, 0.001],
        [offset, 0.001],
        [offset, 0],
      ],
    ],
  };
}

function parcel(
  id: string,
  type: Parcel["type"],
  height: number,
  locked: boolean,
  offset: number
): Parcel {
  return {
    id,
    geometry: poly(offset),
    centroid: [offset + 0.0005, 0.0005],
    type,
    owner: locked ? "zoning" : null,
    height,
    locked,
    osm_tags: {},
  };
}

function state(parcels: Parcel[], originals?: Parcel[]): CityState {
  return {
    parcels,
    original_parcels: originals ?? parcels.map((p) => ({ ...p })),
    adjacency: Object.fromEntries(parcels.map((p) => [p.id, []])),
    constraints: {
      budget_cap: 1e9,
      budget_spent: 200_000,
      green_space_min_pct: 15,
      max_height: 100,
      target_density: "medium",
    },
    event_log: [],
    round: 1,
    conflicts: [],
    resolutions: [],
  };
}

describe("scorePlan (parcel-first)", () => {
  it("returns non-zero total for a mixed locked plan with real changes", () => {
    const original = [
      parcel("a", "residential", 10, false, 0),
      parcel("b", "residential", 10, false, 0.002),
      parcel("c", "commercial", 15, false, 0.004),
      parcel("d", "empty", 0, false, 0.006),
    ];
    const committed = [
      parcel("a", "park", 0, true, 0),
      parcel("b", "residential", 18, true, 0.002),
      parcel("c", "commercial", 24, true, 0.004),
      parcel("d", "civic", 14, true, 0.006),
    ];
    const score = scorePlan(state(committed, original));
    assert.ok(
      score.total_score > 5,
      `expected total_score > 5, got ${score.total_score}`
    );
    assert.ok(score.green_pct > 0, "green_pct should be > 0 with a park");
    assert.ok(score.coverage_score > 0.5, "most parcels locked");
    assert.ok(score.diversity_index > 0, "mixed types → diversity");
  });

  it("raw OSM before scores clearly below committed after plan", () => {
    const original = [
      parcel("a", "residential", 10, false, 0),
      parcel("b", "residential", 10, false, 0.002),
      parcel("c", "commercial", 15, false, 0.004),
      parcel("d", "empty", 0, false, 0.006),
    ];
    const committed = [
      parcel("a", "park", 0, true, 0),
      parcel("b", "residential", 18, true, 0.002),
      parcel("c", "commercial", 24, true, 0.004),
      parcel("d", "civic", 14, true, 0.006),
    ];
    const before = scorePlan(state(original.map((p) => ({ ...p })), original));
    const after = scorePlan(state(committed, original));
    assert.ok(
      after.total_score > before.total_score + 3,
      `after (${after.total_score}) should exceed before (${before.total_score}) by >3`
    );
  });

  it("scores original OSM-only state without crashing at zero coverage", () => {
    const original = [
      parcel("a", "residential", 12, false, 0),
      parcel("b", "residential", 12, false, 0.002),
    ];
    const score = scorePlan(state(original, original));
    assert.ok(Number.isFinite(score.total_score));
    assert.equal(score.violations, 0);
    // No locks / no changes → lower score but not NaN
    assert.ok(score.total_score >= 0);
  });

  it("raw OSM before scores clearly below committed after plan", () => {
    const original = [
      parcel("a", "residential", 10, false, 0),
      parcel("b", "residential", 10, false, 0.002),
      parcel("c", "commercial", 15, false, 0.004),
      parcel("d", "empty", 0, false, 0.006),
    ];
    const committed = [
      parcel("a", "park", 0, true, 0),
      parcel("b", "residential", 18, true, 0.002),
      parcel("c", "commercial", 24, true, 0.004),
      parcel("d", "civic", 14, true, 0.006),
    ];
    const before = scorePlan(
      state(
        original.map((p) => ({ ...p })),
        original
      )
    );
    const after = scorePlan(state(committed, original));
    assert.ok(
      after.total_score > before.total_score + 3,
      `after (${after.total_score}) should exceed before (${before.total_score}) by >3`
    );
  });
});
