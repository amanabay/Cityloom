// Truncated JSON repair tests
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { repairTruncatedJson } from "./serverClient";

describe("repairTruncatedJson", () => {
  it("returns null for non-json", () => {
    assert.equal(repairTruncatedJson("hello"), null);
  });

  it("salvages truncated proposals array", () => {
    const raw = `{"proposals":[{"parcel_id":"p1","action":"develop","budget_impact":1,"rationale":"ok","cited_mcp_calls":[]},{"parcel_id":"p2","actio`;
    const repaired = repairTruncatedJson(raw);
    assert.ok(repaired);
    const parsed = JSON.parse(repaired!);
    assert.ok(Array.isArray(parsed.proposals));
    assert.ok(parsed.proposals.length >= 1);
    assert.equal(parsed.proposals[0].parcel_id, "p1");
  });

  it("closes open string and object", () => {
    const raw = `{"strategy":"partial text`;
    const repaired = repairTruncatedJson(raw);
    assert.ok(repaired);
    const parsed = JSON.parse(repaired!);
    assert.ok(typeof parsed.strategy === "string");
  });
});
