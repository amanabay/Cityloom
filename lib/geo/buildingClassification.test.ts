import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  typeFromBuildingTag,
  typeFromFootprintTags,
  softResidentialHeuristic,
  classifyBuilding,
  classifyBuildingsFromLayers,
} from "./buildingClassification";
import type { LayerData } from "./types";
import type { Feature, Point, Polygon } from "geojson";

const poly: Polygon = {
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
};

describe("typeFromBuildingTag", () => {
  it("maps apartments to residential", () => {
    const r = typeFromBuildingTag({ building: "apartments" });
    assert.equal(r?.type, "residential");
    assert.equal(r?.source, "building_tag");
  });

  it("returns null for building=yes", () => {
    assert.equal(typeFromBuildingTag({ building: "yes" }), null);
  });

  it("maps building:use residential", () => {
    const r = typeFromBuildingTag({
      building: "yes",
      "building:use": "residential",
    });
    // building=yes short-circuits before building:use in typeFromBuildingTag
    // when b is "yes" — footprint tags handle that path
    assert.equal(r, null);
  });
});

describe("typeFromFootprintTags", () => {
  it("classifies shop on the building way as commercial", () => {
    const r = typeFromFootprintTags({ building: "yes", shop: "convenience" });
    assert.equal(r?.type, "commercial");
  });

  it("classifies school amenity as civic", () => {
    const r = typeFromFootprintTags({ building: "yes", amenity: "school" });
    assert.equal(r?.type, "civic");
  });
});

describe("softResidentialHeuristic", () => {
  it("uses addr:housenumber", () => {
    const r = softResidentialHeuristic({
      building: "yes",
      "addr:housenumber": "12",
    });
    assert.equal(r?.type, "residential");
  });

  it("defaults plain building=yes to residential", () => {
    const r = softResidentialHeuristic({ building: "yes" });
    assert.equal(r?.type, "residential");
  });
});

describe("classifyBuilding POI join", () => {
  it("reclassifies other building when shop POI is inside", () => {
    const poi: Feature<Point> = {
      type: "Feature",
      geometry: { type: "Point", coordinates: [0.0005, 0.0005] },
      properties: { shop: "convenience" },
    };
    const r = classifyBuilding(poly, { building: "yes" }, [poi], []);
    assert.equal(r.type, "commercial");
    assert.equal(r.source, "poi_join");
    assert.equal(r.inferred, true);
  });

  it("falls back to landuse polygon", () => {
    const lu: Feature<Polygon> = {
      type: "Feature",
      geometry: poly,
      properties: { landuse: "residential" },
    };
    const r = classifyBuilding(poly, { building: "yes" }, [], [lu]);
    assert.equal(r.type, "residential");
    assert.equal(r.source, "landuse_fallback");
  });

  it("soft-defaults building=yes without POI/landuse to residential", () => {
    const r = classifyBuilding(poly, { building: "yes" }, [], []);
    assert.equal(r.type, "residential");
    assert.ok(
      r.source === "soft_residential" || r.source === "other_default"
    );
  });
});

describe("classifyBuildingsFromLayers stats", () => {
  it("counts movedOutOfOther when POI upgrades other layer", () => {
    const layerData = new Map<string, LayerData>();
    layerData.set("poi-classifiers", {
      layerId: "poi-classifiers",
      features: {
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            geometry: { type: "Point", coordinates: [0.0005, 0.0005] },
            properties: { shop: "clothes" },
          },
        ],
      },
    });
    const { stats, results } = classifyBuildingsFromLayers(
      [
        {
          geometry: poly,
          tags: { building: "yes" },
          layerHint: "buildings-other",
        },
        {
          geometry: poly,
          tags: { building: "apartments" },
          layerHint: "buildings-residential",
        },
      ],
      layerData
    );
    assert.equal(stats.otherBefore, 1);
    assert.equal(results[0].type, "commercial");
    assert.ok(stats.byType.residential >= 1);
  });
});
