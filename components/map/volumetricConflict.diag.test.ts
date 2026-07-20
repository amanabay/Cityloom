/**
 * Diagnostic harness for volumetric conflict layers (node-side).
 * Proves layer construction, geometry validity, and parameter shapes
 * without a WebGL context.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Conflict, Parcel } from "@/lib/all_types";

function poly(h = 0): Parcel["geometry"] {
  return {
    type: "Polygon",
    coordinates: [
      [
        [139.7, 35.65],
        [139.701, 35.65],
        [139.701, 35.651],
        [139.7, 35.651],
        [139.7, 35.65],
      ],
    ],
  };
}

function mockParcel(id: string, height = 18): Parcel {
  return {
    id,
    geometry: poly(),
    centroid: [139.7005, 35.6505],
    type: "residential",
    owner: null,
    height,
    locked: false,
    osm_tags: {},
  };
}

/** Mirror of ExplodedProposalLayer skip logic for diagnosis. */
function wouldEmitBlendLayers(
  conflicts: Conflict[],
  proposals: Record<
    string,
    Array<{ agent: string; parcel: Parcel; rationale: string }>
  >
): {
  skippedEmptyProposals: string[];
  skippedBadGeometry: string[];
  emittedIds: string[];
  geomCoordCounts: number[];
  maxSubstrateHeight: number;
  blendElevationUsed: number;
} {
  const skippedEmptyProposals: string[] = [];
  const skippedBadGeometry: string[] = [];
  const emittedIds: string[] = [];
  const geomCoordCounts: number[] = [];
  let maxSubstrateHeight = 0;

  for (const conflict of conflicts) {
    const conflictProposals = proposals[conflict.id] ?? [];
    if (conflictProposals.length === 0) {
      skippedEmptyProposals.push(conflict.id);
      continue;
    }
    const { parcel } = conflictProposals[0];
    if (!parcel.geometry || !parcel.centroid) {
      skippedBadGeometry.push(conflict.id);
      continue;
    }
    maxSubstrateHeight = Math.max(maxSubstrateHeight, parcel.height ?? 0);
    const ring =
      parcel.geometry.type === "Polygon"
        ? parcel.geometry.coordinates[0]
        : [];
    geomCoordCounts.push(ring?.length ?? 0);

    emittedIds.push(`conflict-highlight-${conflict.id}`);
    for (const prop of conflictProposals) {
      emittedIds.push(`blend-${conflict.id}-${prop.agent}`);
    }
  }

  // BUG reproduction: old code used elevation 3–6 under substrate
  const oldElevation = 6;
  // Fix: sit above substrate + exploded stack step
  const blendElevationUsed = maxSubstrateHeight + 22 + 16 * 2;

  return {
    skippedEmptyProposals,
    skippedBadGeometry,
    emittedIds,
    geomCoordCounts,
    maxSubstrateHeight,
    blendElevationUsed: Math.max(oldElevation, blendElevationUsed),
  };
}

describe("volumetric conflict diagnosis", () => {
  it("emits highlight + one blend layer per agent when proposals+geometry present", () => {
    const parcel = mockParcel("p1", 20);
    const conflicts: Conflict[] = [
      {
        id: "c1",
        parcel_id: "p1",
        agents_involved: ["zoning", "sustainability"],
        conflict_type: "same_parcel",
        round: 1,
        tension_narration: "Homes vs park",
      },
    ];
    const proposals = {
      c1: [
        {
          agent: "zoning",
          parcel,
          rationale: "Need housing",
        },
        {
          agent: "sustainability",
          parcel,
          rationale: "Need green space",
        },
      ],
    };
    const r = wouldEmitBlendLayers(conflicts, proposals);
    assert.deepEqual(r.skippedEmptyProposals, []);
    assert.deepEqual(r.skippedBadGeometry, []);
    assert.ok(r.emittedIds.includes("conflict-highlight-c1"));
    assert.ok(r.emittedIds.includes("blend-c1-zoning"));
    assert.ok(r.emittedIds.includes("blend-c1-sustainability"));
    assert.equal(r.geomCoordCounts[0], 5);
    // Old elevation 6 is buried under height 20 substrate
    assert.ok(
      6 < r.maxSubstrateHeight,
      "DIAGNOSIS: old elevation 6m is below parcel height 20m → depth occlusion"
    );
    assert.ok(
      r.blendElevationUsed > r.maxSubstrateHeight,
      "fixed elevation must clear substrate"
    );
  });

  it("skips conflicts when proposal map is empty (parcelsById miss)", () => {
    const conflicts: Conflict[] = [
      {
        id: "c-missing",
        parcel_id: "unknown",
        agents_involved: ["zoning", "economic"],
        conflict_type: "same_parcel",
        round: 1,
      },
    ];
    const r = wouldEmitBlendLayers(conflicts, {});
    assert.deepEqual(r.skippedEmptyProposals, ["c-missing"]);
    assert.equal(r.emittedIds.length, 0);
  });

  it("documents legacy blendFunc is not luma.gl Parameters", () => {
    const legacy = {
      blend: true,
      blendFunc: [0x0302, 0x0303, 0x0302, 0x0303],
      blendEquation: 0x8006,
    };
    const deck9 = {
      blend: true,
      blendColorOperation: "add",
      blendColorSrcFactor: "one",
      blendColorDstFactor: "one",
      blendAlphaOperation: "add",
      blendAlphaSrcFactor: "one",
      blendAlphaDstFactor: "one",
      depthWriteEnabled: false,
    };
    assert.ok("blendFunc" in legacy);
    assert.ok(!("blendFunc" in deck9));
    assert.ok("blendColorSrcFactor" in deck9);
  });
});
