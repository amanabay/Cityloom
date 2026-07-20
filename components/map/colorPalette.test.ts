// Palette architecture: agents must not collide with negotiation-state tokens.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  AGENT_COLORS,
  MIN_AGENT_STATE_RGB_DISTANCE,
  STATE_COLORS,
  rgbDistance,
} from "./constants";

describe("AGENT_COLORS vs STATE_COLORS separation", () => {
  const stateTargets: Array<[string, [number, number, number]]> = [
    ["redline", STATE_COLORS.redline],
    ["amber", STATE_COLORS.amber],
    ["surveyGreen", STATE_COLORS.surveyGreen],
  ];

  const agents = [
    "zoning",
    "transportation",
    "sustainability",
    "economic",
    "coordinator",
  ];

  for (const agent of agents) {
    for (const [stateName, rgb] of stateTargets) {
      it(`${agent} is ≥${MIN_AGENT_STATE_RGB_DISTANCE} RGB units from ${stateName}`, () => {
        const c = AGENT_COLORS[agent];
        assert.ok(c, `missing AGENT_COLORS.${agent}`);
        const d = rgbDistance([c[0], c[1], c[2]], rgb);
        assert.ok(
          d >= MIN_AGENT_STATE_RGB_DISTANCE,
          `${agent} rgb(${c[0]},${c[1]},${c[2]}) too close to ${stateName} rgb(${rgb.join(",")}) dist=${d.toFixed(1)}`
        );
      });
    }
  }

  it("sustainability is not survey-green [76,122,94]", () => {
    const c = AGENT_COLORS.sustainability;
    assert.notEqual(c[0], 76);
    assert.notEqual(c[1], 122);
  });

  it("agents are pairwise distinct (min dist 40)", () => {
    for (let i = 0; i < agents.length; i++) {
      for (let j = i + 1; j < agents.length; j++) {
        const a = AGENT_COLORS[agents[i]];
        const b = AGENT_COLORS[agents[j]];
        const d = rgbDistance(
          [a[0], a[1], a[2]],
          [b[0], b[1], b[2]]
        );
        assert.ok(
          d >= 40,
          `${agents[i]} vs ${agents[j]} dist=${d.toFixed(1)}`
        );
      }
    }
  });
});
