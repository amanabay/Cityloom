import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { flagsRoadGeometryRationale } from "./transportRationale";

describe("flagsRoadGeometryRationale", () => {
  it("flags classic road-geometry language", () => {
    assert.equal(flagsRoadGeometryRationale("widen this road for buses"), true);
    assert.equal(flagsRoadGeometryRationale("Add a bike lane on Main St"), true);
    assert.equal(
      flagsRoadGeometryRationale("build a new road through the block"),
      true
    );
    assert.equal(flagsRoadGeometryRationale("add a stop near the school"), true);
  });

  it("allows building-level transport rationales", () => {
    assert.equal(
      flagsRoadGeometryRationale(
        "Rezone ground floor to commercial for transit-oriented use near bus stop"
      ),
      false
    );
    assert.equal(
      flagsRoadGeometryRationale(
        "Reduce setback / lower podium height for sidewalk clearance next to primary road"
      ),
      false
    );
  });
});
