// Certificate helpers + baseline disagreement pure logic
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { condenseReportSummary } from "./CertificateOfApproval";

describe("condenseReportSummary", () => {
  it("uses fallback when report is empty", () => {
    const s = condenseReportSummary(null);
    assert.ok(s.includes("multi-agent") || s.includes("commission"));
  });

  it("prefers executive summary and keeps ~2-3 sentences", () => {
    const report = `# Title

## Executive Summary
First sentence is long enough. Second sentence follows. Third sentence ends here. Fourth should be cut.

## Other
Noise
`;
    const s = condenseReportSummary(report);
    assert.ok(s.includes("First sentence"));
    assert.ok(!s.includes("Fourth should"));
  });
});

describe("baseline disagreement logic", () => {
  function disagree(
    aType: string | undefined,
    aH: number | undefined,
    bType: string | undefined,
    bH: number | undefined,
    fbType: string,
    fbH: number
  ) {
    const at = aType ?? fbType;
    const bt = bType ?? fbType;
    const ah = aH ?? fbH;
    const bh = bH ?? fbH;
    if (at !== bt) return true;
    return Math.abs(ah - bh) > 0.5;
  }

  it("flags type mismatch", () => {
    assert.equal(disagree("park", 0, "commercial", 20, "empty", 0), true);
  });

  it("flags height mismatch", () => {
    assert.equal(disagree("residential", 12, "residential", 40, "residential", 10), true);
  });

  it("agrees when same outcome", () => {
    assert.equal(disagree("park", 0, "park", 0, "empty", 5), false);
  });
});
