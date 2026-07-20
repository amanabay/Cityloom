import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildImpactSummary, buildScoreStory } from "./impactSummary";
import type { BenchmarkScore, Parcel } from "@/lib/all_types";

const score = (o: Partial<BenchmarkScore>): BenchmarkScore => ({
  total_score: 50,
  violations: 2,
  green_pct: 10,
  budget_used: 1e6,
  diversity_index: 1.0,
  coverage_score: 0.5,
  street_connectivity: 40,
  building_density: 20,
  ...o,
});

const parcel = (
  id: string,
  type: Parcel["type"],
  height = 10
): Parcel => ({
  id,
  type,
  height,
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
  owner: null,
  locked: false,
  osm_tags: {},
});

describe("buildImpactSummary", () => {
  it("ecology moves when park share changes even if scores are identical objects", () => {
    const s = score({ green_pct: 10, total_score: 50 });
    const impact = buildImpactSummary({
      // Same score object for both — old bug made all pillars flat
      original: s,
      multiagent: s,
      originalParcels: [
        parcel("a", "residential"),
        parcel("b", "residential"),
        parcel("c", "commercial"),
      ],
      committed: [
        { parcel_id: "a", proposed_type: "park", proposed_height: 0, changed: true },
        { parcel_id: "b", proposed_type: "residential", changed: false },
        { parcel_id: "c", proposed_type: "commercial", changed: false },
      ],
      areaName: "Demo district",
    });
    const eco = impact.pillars.find((p) => p.id === "ecology")!;
    assert.ok(eco.after > eco.before, `green ${eco.before} → ${eco.after}`);
    assert.equal(eco.direction, "up");
    assert.ok(impact.plainOpening.includes("Demo district"));
    assert.equal(impact.transformedCount, 1);
  });

  it("livability and mobility respond to rezone residential→commercial", () => {
    const impact = buildImpactSummary({
      original: score({ total_score: 40 }),
      multiagent: score({ total_score: 55, budget_used: 2e6 }),
      originalParcels: [
        parcel("a", "residential"),
        parcel("b", "residential"),
        parcel("c", "residential"),
        parcel("d", "residential"),
      ],
      committed: [
        {
          parcel_id: "a",
          proposed_type: "commercial",
          proposed_height: 20,
          changed: true,
          budget_impact: 500_000,
        },
        {
          parcel_id: "b",
          proposed_type: "civic",
          proposed_height: 14,
          changed: true,
        },
        { parcel_id: "c", proposed_type: "residential", changed: false },
        { parcel_id: "d", proposed_type: "residential", changed: false },
      ],
    });
    const live = impact.pillars.find((p) => p.id === "livability")!;
    const mob = impact.pillars.find((p) => p.id === "mobility")!;
    const eco = impact.pillars.find((p) => p.id === "economy")!;
    assert.ok(live.after > live.before, "diversity should rise with new types");
    assert.ok(mob.after > mob.before, "access score should rise with destinations");
    assert.ok(eco.after > eco.before, "investment should be > 0 after");
    assert.ok(impact.scoreAfter !== impact.scoreBefore);
  });

  it("buildScoreStory includes score delta and pillar moves", () => {
    const impact = buildImpactSummary({
      original: score({ green_pct: 8, total_score: 40 }),
      multiagent: score({ green_pct: 18, total_score: 55, budget_used: 1e6 }),
      originalParcels: [parcel("a", "residential")],
      committed: [
        { parcel_id: "a", proposed_type: "park", proposed_height: 0, changed: true },
      ],
    });
    const story = buildScoreStory(impact);
    assert.match(story, /\d+.*\d+/);
    assert.match(story, /1 of 1|changed/i);
  });
});
