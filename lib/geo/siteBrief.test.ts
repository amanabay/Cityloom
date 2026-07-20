import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildSiteBrief } from "./siteBrief";
import type { LayerData } from "./types";
import type { Polygon } from "geojson";

function poly(): Polygon {
  return {
    type: "Polygon",
    coordinates: [
      [
        [139.7, 35.65],
        [139.702, 35.65],
        [139.702, 35.652],
        [139.7, 35.652],
        [139.7, 35.65],
      ],
    ],
  };
}

describe("buildSiteBrief", () => {
  it("returns source-tracked chips and plain summary", () => {
    const layerData = new Map<string, LayerData>();
    layerData.set("parks", {
      layerId: "parks",
      features: {
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            properties: {},
            geometry: {
              type: "Polygon",
              coordinates: [
                [
                  [139.7005, 35.6505],
                  [139.701, 35.6505],
                  [139.701, 35.651],
                  [139.7005, 35.651],
                  [139.7005, 35.6505],
                ],
              ],
            },
          },
        ],
      },
    });
    layerData.set("roads-residential", {
      layerId: "roads-residential",
      features: {
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            properties: {},
            geometry: {
              type: "LineString",
              coordinates: [
                [139.7, 35.65],
                [139.702, 35.652],
              ],
            },
          },
        ],
      },
    });

    const brief = buildSiteBrief(layerData, poly(), "Test Block");
    assert.ok(brief.featureCount >= 2);
    assert.equal(brief.chips.length, 4);
    assert.ok(brief.chips.every((c) => c.source.length > 0));
    assert.match(brief.plainSummary, /Test Block/);
  });
});
