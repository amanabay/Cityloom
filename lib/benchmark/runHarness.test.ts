// Offline harness tests
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { runOfflineHarness } from "./runHarness";

describe("runOfflineHarness", () => {
  it("produces n runs per brief with mean summaries and CSV", () => {
    const result = runOfflineHarness({
      n: 3,
      briefIds: ["mixed-use-neighborhood"],
      seed: 7,
    });
    assert.equal(result.runs.length, 3);
    assert.equal(result.summaries.length, 1);
    assert.equal(result.summaries[0].n_runs, 3);
    assert.ok(result.summaries[0].multiagent_score.mean > 0);
    assert.ok(result.csv.includes("Total Score") || result.csv.includes("brief_id"));
    assert.ok(result.markdown.includes("mixed-use-neighborhood"));
  });
});
