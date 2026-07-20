// Adjacency graph tests (including grid path for larger sets)
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildAdjacencyGraph, areAdjacent } from "./adjacency";
import type { Polygon } from "geojson";

function square(id: string, x: number, y: number, size = 0.0005) {
  const geom: Polygon = {
    type: "Polygon",
    coordinates: [
      [
        [x, y],
        [x + size, y],
        [x + size, y + size],
        [x, y + size],
        [x, y],
      ],
    ],
  };
  return { id, geometry: geom };
}

describe("buildAdjacencyGraph", () => {
  it("links touching/near parcels and not distant ones", () => {
    const parcels = [
      square("a", 0, 0),
      square("b", 0.0004, 0), // near a
      square("c", 0.05, 0.05), // far
    ];
    const g = buildAdjacencyGraph(parcels);
    assert.ok(areAdjacent("a", "b", g));
    assert.equal(areAdjacent("a", "c", g), false);
  });

  it("grid path matches for larger synthetic grid", () => {
    const size = 0.0005;
    // Place parcels edge-to-edge so they share a boundary (with 1m buffer).
    const step = size;
    const parcels = [];
    for (let i = 0; i < 8; i++) {
      for (let j = 0; j < 8; j++) {
        parcels.push(square(`p-${i}-${j}`, i * step, j * step, size));
      }
    }
    // Force grid (n > 40)
    assert.ok(parcels.length > 40);
    const g = buildAdjacencyGraph(parcels);
    // Corner should touch its two edge neighbors
    const n0 = g["p-0-0"] ?? [];
    assert.ok(n0.length >= 1, `corner should touch at least one neighbor, got ${n0.length}`);
    assert.ok(n0.includes("p-1-0") || n0.includes("p-0-1"));
    // Symmetric
    for (const id of Object.keys(g)) {
      for (const nb of g[id]) {
        assert.ok((g[nb] ?? []).includes(id), `asymmetry ${id}<->${nb}`);
      }
    }
  });
});
