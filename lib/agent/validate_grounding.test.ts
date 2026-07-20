// Unit tests for validate_grounding
// Run: npx tsx --test lib/agent/validate_grounding.test.ts

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  matchCitation,
  validateGrounding,
  applyGroundingToProposals,
} from "./validate_grounding";
import type { McpCallRecord, ProposalAction } from "@/lib/all_types";

function rec(
  tool: string,
  params: Record<string, unknown>,
  response: unknown
): McpCallRecord {
  return {
    agent: "zoning",
    tool,
    parameters: params,
    response,
    round: 0,
    timestamp: new Date().toISOString(),
  };
}

describe("matchCitation", () => {
  it("matches tool + returned value in response", () => {
    const ledger = [
      rec("get_height_limits", { parcel_id: "p1" }, { max_height: 35 }),
    ];
    assert.equal(
      matchCitation(
        {
          tool: "get_height_limits",
          parameters: { parcel_id: "p1" },
          returned_value: "35",
        },
        ledger,
        "p1"
      ),
      true
    );
  });

  it("rejects wrong tool", () => {
    const ledger = [
      rec("get_height_limits", { parcel_id: "p1" }, { max_height: 35 }),
    ];
    assert.equal(
      matchCitation(
        {
          tool: "get_zoning_rules",
          parameters: { parcel_id: "p1" },
          returned_value: "35",
        },
        ledger
      ),
      false
    );
  });

  it("rejects value not in response", () => {
    const ledger = [
      rec("get_height_limits", { parcel_id: "p1" }, { max_height: 35 }),
    ];
    assert.equal(
      matchCitation(
        {
          tool: "get_height_limits",
          parameters: { parcel_id: "p1" },
          returned_value: "99",
        },
        ledger
      ),
      false
    );
  });

  it("accepts numeric returned_value without throwing", () => {
    const ledger = [
      rec("get_height_limits", { parcel_id: "p1" }, { max_height: 40 }),
    ];
    assert.equal(
      matchCitation(
        {
          tool: "get_height_limits",
          parameters: { parcel_id: "p1" },
          // LLM often emits a number, not a string
          returned_value: 40 as unknown as string,
        },
        ledger,
        "p1"
      ),
      true
    );
  });
});

describe("validateGrounding", () => {
  it("warns when rationale has no citations", () => {
    const r = validateGrounding(
      {
        parcel_id: "p1",
        rationale: "This is a long enough rationale without cites",
        cited_mcp_calls: [],
      },
      []
    );
    assert.equal(r.ok, false);
  });

  it("passes short rationale with no cites", () => {
    const r = validateGrounding(
      { parcel_id: "p1", rationale: "ok", cited_mcp_calls: [] },
      []
    );
    assert.equal(r.ok, true);
  });

  it("passes when citations match ledger", () => {
    const ledger = [
      rec("get_height_limits", { parcel_id: "p1" }, { max_height: 40 }),
    ];
    const r = validateGrounding(
      {
        parcel_id: "p1",
        rationale: "Within 40m limit",
        cited_mcp_calls: [
          {
            tool: "get_height_limits",
            parameters: { parcel_id: "p1" },
            returned_value: "40",
          },
        ],
      },
      ledger
    );
    assert.equal(r.ok, true);
  });
});

describe("applyGroundingToProposals", () => {
  it("flags ungrounded proposals", () => {
    const proposals: ProposalAction[] = [
      {
        parcel_id: "p1",
        action: "develop",
        budget_impact: 1,
        rationale: "A non-trivial rationale without any citations at all",
        cited_mcp_calls: [],
      },
    ];
    const { clean, warned, proposals: out } = applyGroundingToProposals(
      proposals,
      []
    );
    assert.equal(clean, 0);
    assert.equal(warned, 1);
    assert.equal(out[0].grounding_warning, true);
  });
});
