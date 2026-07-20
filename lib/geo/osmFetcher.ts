/**
 * Cityloom Overpass client.
 *
 * - Batches enabled layers into few POSTs (public mirrors rate-limit hard)
 * - Failover across mirrors with sticky preferred host
 * - Two-level cache: memory Map + IndexedDB (osmCache)
 * - Serial request queue + cooldown after HTTP 429
 */

import type {
  FeatureCollection,
  Feature,
  Polygon,
  Point,
  LineString,
} from "geojson";
import type { LayerConfig } from "./types";
import {
  getCachedResponse,
  setCachedResponse,
  clearPersistentCache,
} from "./osmCache";

// ── Rate-limit UI bridge ───────────────────────────────────────────────────

let rateLimitListener: ((active: boolean) => void) | null = null;

export function setRateLimitCallback(
  cb: ((active: boolean) => void) | null
): void {
  rateLimitListener = cb;
}

// ── Transport config ───────────────────────────────────────────────────────

const MIRRORS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
  "https://overpass.osm.ch/api/interpreter",
] as const;

const QL_TIMEOUT_S = 75;
const HTTP_TIMEOUT_MS = 100_000;
/** Layers per batched Overpass document. */
const LAYERS_PER_BATCH = 24;
/** Floor gap between any two Overpass POSTs from this tab. */
const MIN_GAP_MS = 1_800;
/** Pause after a 429 before the next attempt. */
const COOLDOWN_429_MS = 12_000;

const USER_AGENT = "Cityloom/1.0 (urban-planning; +https://github.com/cityloom)";

// ── Module transport state (per browser tab) ───────────────────────────────

let stickyMirror = 0;
let lastHttpEndedAt = 0;
let coolUntil = 0;
let queueTail: Promise<unknown> = Promise.resolve();

/** In-memory L1 cache; IndexedDB is L2 via osmCache. */
const memCache = new Map<string, FeatureCollection>();

// ── Overpass types ─────────────────────────────────────────────────────────

interface OverpassElement {
  type: "node" | "way" | "relation" | "count";
  id: number;
  lat?: number;
  lon?: number;
  nodes?: number[];
  members?: {
    type: string;
    ref: number;
    role: string;
    geometry?: { lat: number; lon: number }[];
  }[];
  tags?: Record<string, string>;
  geometry?: { lat: number; lon: number }[];
  bounds?: {
    minlat: number;
    minlon: number;
    maxlat: number;
    maxlon: number;
  };
}

interface OverpassPayload {
  version: number;
  generator: string;
  elements: OverpassElement[];
}

class MalformedQueryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MalformedQueryError";
  }
}

// ── Serial slot + HTTP helpers ─────────────────────────────────────────────

function enqueueOverpass<T>(job: () => Promise<T>): Promise<T> {
  const run = queueTail.then(async () => {
    const now = Date.now();
    const wait = Math.max(
      0,
      coolUntil - now,
      MIN_GAP_MS - (now - lastHttpEndedAt)
    );
    if (wait > 0) await sleep(wait);
    try {
      return await job();
    } finally {
      lastHttpEndedAt = Date.now();
    }
  }) as Promise<T>;

  queueTail = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function httpPost(
  url: string,
  body: string,
  signal?: AbortSignal
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HTTP_TIMEOUT_MS);

  const onExternalAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) {
      clearTimeout(timer);
      throw new Error("Cancelled");
    }
    signal.addEventListener("abort", onExternalAbort);
  }

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "User-Agent": USER_AGENT,
        Accept: "application/json",
      },
      body,
      signal: controller.signal,
    });
    return res;
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      if (signal?.aborted) throw new Error("Cancelled");
      throw new Error("Request timeout");
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener("abort", onExternalAbort);
  }
}

// ── Cache keys ─────────────────────────────────────────────────────────────

function bboxKey(bbox: [number, number, number, number]): string {
  return bbox.map((n) => n.toFixed(6)).join(",");
}

function layerKey(
  layer: LayerConfig,
  bbox: [number, number, number, number]
): string {
  return `${layer.id}|${layer.osmQuery}|${layer.geometryType}|${bboxKey(bbox)}`;
}

async function readCache(key: string): Promise<FeatureCollection | null> {
  const hit = memCache.get(key);
  if (hit) return hit;
  const persisted = await getCachedResponse(key);
  if (persisted) {
    memCache.set(key, persisted);
    return persisted;
  }
  return null;
}

function writeCache(key: string, data: FeatureCollection): void {
  memCache.set(key, data);
  void setCachedResponse(key, data);
}

function emptyFc(): FeatureCollection {
  return { type: "FeatureCollection", features: [] };
}

// ── Query construction ─────────────────────────────────────────────────────

/**
 * Split pipe-joined Overpass selectors without breaking regex `|` inside quotes.
 */
function parseSelectors(osmQuery: string): string[] {
  const parts: string[] = [];
  let buf = "";
  let quoted = false;

  for (let i = 0; i < osmQuery.length; i++) {
    const ch = osmQuery[i];
    if (ch === '"') {
      quoted = !quoted;
      buf += ch;
    } else if (ch === "|" && !quoted) {
      if (buf.trim()) parts.push(buf.trim());
      buf = "";
    } else {
      buf += ch;
    }
  }
  if (buf.trim()) parts.push(buf.trim());
  return parts;
}

function isElementSelector(s: string): boolean {
  return (
    s.startsWith("node") || s.startsWith("way") || s.startsWith("relation")
  );
}

function validSelectors(layer: LayerConfig): boolean {
  return parseSelectors(layer.osmQuery).some((p) =>
    isElementSelector(p.trim())
  );
}

function toOverpassBbox(
  bbox: [number, number, number, number]
): string {
  const [minLon, minLat, maxLon, maxLat] = bbox;
  return `${minLat},${minLon},${maxLat},${maxLon}`;
}

function outClause(geometryType: LayerConfig["geometryType"]): string {
  return geometryType === "polygon" || geometryType === "line"
    ? "out body geom;\n"
    : "out body;\n";
}

function buildSingleQuery(layer: LayerConfig, bboxStr: string): string {
  let ql = `[out:json][timeout:${QL_TIMEOUT_S}][maxsize:67108864];\n(\n`;
  for (const part of parseSelectors(layer.osmQuery)) {
    const t = part.trim();
    if (isElementSelector(t)) ql += `  ${t}(${bboxStr});\n`;
  }
  ql += ");\n";
  ql += outClause(layer.geometryType);
  return ql;
}

/**
 * Multi-layer document: each layer is a union + out, then `out count;`
 * as a segment delimiter so we can split the response without re-matching tags.
 */
function buildBatchQuery(layers: LayerConfig[], bboxStr: string): string {
  let ql = `[out:json][timeout:${QL_TIMEOUT_S}][maxsize:134217728];\n`;
  for (const layer of layers) {
    ql += "(\n";
    for (const part of parseSelectors(layer.osmQuery)) {
      const t = part.trim();
      if (isElementSelector(t)) ql += `  ${t}(${bboxStr});\n`;
    }
    ql += ");\n";
    ql += outClause(layer.geometryType);
    ql += "out count;\n";
  }
  return ql;
}

function splitByCountMarkers(elements: OverpassElement[]): OverpassElement[][] {
  const segments: OverpassElement[][] = [];
  let cur: OverpassElement[] = [];
  for (const el of elements) {
    if (el.type === "count") {
      segments.push(cur);
      cur = [];
    } else {
      cur.push(el);
    }
  }
  return segments;
}

// ── Execute with failover ──────────────────────────────────────────────────

async function runOverpass(
  query: string,
  maxRetries: number,
  signal: AbortSignal | undefined,
  label: string
): Promise<OverpassPayload> {
  let lastError: Error | null = null;
  let mirror = stickyMirror;
  const attempts = Math.max(maxRetries, MIRRORS.length + 1);

  for (let attempt = 0; attempt < attempts; attempt++) {
    if (signal?.aborted) throw new Error("Cancelled");

    try {
      const data = await enqueueOverpass(async () => {
        if (signal?.aborted) throw new Error("Cancelled");
        const endpoint = MIRRORS[mirror];
        console.log(
          `[overpass] ${label} → ${endpoint} (try ${attempt + 1})`
        );

        const response = await httpPost(
          endpoint,
          `data=${encodeURIComponent(query)}`,
          signal
        );

        if (response.status === 429) {
          const retryAfter = Number(response.headers.get("Retry-After"));
          const waitMs =
            Number.isFinite(retryAfter) && retryAfter > 0
              ? Math.min(Math.max(retryAfter * 1000, COOLDOWN_429_MS), 45_000)
              : COOLDOWN_429_MS;
          console.warn(
            `[overpass] 429 on ${endpoint} for ${label}; cool ${waitMs}ms`
          );
          rateLimitListener?.(true);
          coolUntil = Date.now() + waitMs;
          stickyMirror = (mirror + 1) % MIRRORS.length;
          const e = new Error("RATE_LIMITED");
          (e as Error & { code?: string }).code = "RATE_LIMITED";
          throw e;
        }

        if (
          response.status === 504 ||
          response.status === 503 ||
          response.status === 406
        ) {
          console.warn(
            `[overpass] ${response.status} on ${endpoint} for ${label}; rotate`
          );
          stickyMirror = (mirror + 1) % MIRRORS.length;
          const e = new Error(`SERVER_${response.status}`);
          (e as Error & { code?: string }).code = "SERVER_ROTATE";
          throw e;
        }

        if (response.status === 400) {
          const text = await response.text();
          throw new MalformedQueryError(
            `Bad request for ${label}: ${text.slice(0, 200)}`
          );
        }

        if (!response.ok) {
          stickyMirror = (mirror + 1) % MIRRORS.length;
          throw new Error(`Overpass API error: ${response.status}`);
        }

        rateLimitListener?.(false);
        stickyMirror = mirror;
        return (await response.json()) as OverpassPayload;
      });

      return data;
    } catch (error) {
      if (
        error instanceof Error &&
        (error.message === "Cancelled" || error instanceof MalformedQueryError)
      ) {
        throw error;
      }

      const code = (error as Error & { code?: string })?.code;
      if (code === "RATE_LIMITED" || code === "SERVER_ROTATE") {
        mirror = stickyMirror;
        if (code === "SERVER_ROTATE") await sleep(1500);
        continue;
      }

      lastError = error as Error;
      console.error(`[overpass] try ${attempt + 1} failed for ${label}:`, error);
      stickyMirror = (mirror + 1) % MIRRORS.length;
      mirror = stickyMirror;
      await sleep(Math.min(2 ** attempt * 800 + 400, 10_000));
    }
  }

  throw lastError ?? new Error(`Overpass query failed for ${label}`);
}

// ── Element → GeoJSON ──────────────────────────────────────────────────────

function closeRing(coords: number[][]): void {
  if (coords.length === 0) return;
  const first = coords[0];
  const last = coords[coords.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    coords.push([...first]);
  }
}

function propsOf(element: OverpassElement): Record<string, unknown> {
  return {
    id: element.id,
    type: element.type,
    ...element.tags,
  };
}

function elementToFeature(
  element: OverpassElement,
  layer: LayerConfig
): Feature | null {
  const { geometryType } = layer;

  if (element.type === "node" && geometryType === "point") {
    if (element.lat === undefined || element.lon === undefined) return null;
    return {
      type: "Feature",
      id: element.id,
      properties: propsOf(element),
      geometry: {
        type: "Point",
        coordinates: [element.lon, element.lat],
      } as Point,
    };
  }

  if (element.type === "way" && element.geometry) {
    const coordinates = element.geometry.map((g) => [g.lon, g.lat]);

    if (geometryType === "line") {
      return {
        type: "Feature",
        id: element.id,
        properties: propsOf(element),
        geometry: { type: "LineString", coordinates } as LineString,
      };
    }

    if (geometryType === "polygon") {
      closeRing(coordinates);
      if (coordinates.length < 4) return null;
      return {
        type: "Feature",
        id: element.id,
        properties: propsOf(element),
        geometry: {
          type: "Polygon",
          coordinates: [coordinates],
        } as Polygon,
      };
    }
  }

  if (
    element.type === "relation" &&
    geometryType === "polygon" &&
    element.members
  ) {
    const outer: number[][][] = [];
    const inner: number[][][] = [];

    for (const member of element.members) {
      if (member.type !== "way" || !member.geometry) continue;
      const ring = member.geometry.map((g) => [g.lon, g.lat]);
      if (ring.length >= 3) closeRing(ring);
      if (ring.length < 4) continue;
      if (member.role === "outer") outer.push(ring);
      else if (member.role === "inner") inner.push(ring);
    }

    if (outer.length === 0) return null;

    if (outer.length === 1) {
      return {
        type: "Feature",
        id: element.id,
        properties: propsOf(element),
        geometry: {
          type: "Polygon",
          coordinates: [outer[0], ...inner],
        } as Polygon,
      };
    }

    return {
      type: "Feature",
      id: element.id,
      properties: propsOf(element),
      geometry: {
        type: "MultiPolygon",
        coordinates: outer.map((ring) => [ring]),
      },
    };
  }

  return null;
}

function toFeatureCollection(
  data: OverpassPayload,
  layer: LayerConfig
): FeatureCollection {
  const features: Feature[] = [];
  for (const el of data.elements) {
    const f = elementToFeature(el, layer);
    if (f) features.push(f);
  }
  return { type: "FeatureCollection", features };
}

// ── Public API ─────────────────────────────────────────────────────────────

/** Fetch one layer (cache-first). On total failure returns empty FC. */
export async function fetchLayerData(
  layer: LayerConfig,
  bbox: [number, number, number, number],
  maxRetries: number = 3,
  signal?: AbortSignal
): Promise<FeatureCollection> {
  if (signal?.aborted) throw new Error("Cancelled");

  const key = layerKey(layer, bbox);
  const cached = await readCache(key);
  if (cached) {
    console.log(`[overpass] cache hit ${layer.id}`);
    return cached;
  }

  try {
    const data = await runOverpass(
      buildSingleQuery(layer, toOverpassBbox(bbox)),
      maxRetries,
      signal,
      layer.id
    );
    const result = toFeatureCollection(data, layer);
    writeCache(key, result);
    console.log(
      `[overpass] ${layer.id}: ${result.features.length} features`
    );
    return result;
  } catch (error) {
    if (error instanceof Error && error.message === "Cancelled") throw error;
    console.error(`[overpass] ${layer.id} failed:`, error);
    return emptyFc();
  }
}

/**
 * Fetch many layers with batching. Cached layers skip the network.
 * On batch failure: split half, then single-layer last resort.
 */
export async function fetchMultipleLayers(
  layers: LayerConfig[],
  bbox: [number, number, number, number],
  onProgress?: (layerId: string, progress: number, total: number) => void,
  signal?: AbortSignal
): Promise<Map<string, FeatureCollection>> {
  if (signal?.aborted) throw new Error("Cancelled");

  const results = new Map<string, FeatureCollection>();
  const total = layers.length;
  let done = 0;

  const mark = (id: string) => {
    done++;
    onProgress?.(id, done, total);
  };

  const needNet: LayerConfig[] = [];
  for (const layer of layers) {
    if (!validSelectors(layer)) {
      results.set(layer.id, emptyFc());
      mark(layer.id);
      continue;
    }
    const cached = await readCache(layerKey(layer, bbox));
    if (cached) {
      console.log(`[overpass] cache hit ${layer.id}`);
      results.set(layer.id, cached);
      mark(layer.id);
    } else {
      needNet.push(layer);
    }
  }

  const bboxStr = toOverpassBbox(bbox);

  const absorbBatch = (
    batch: LayerConfig[],
    data: OverpassPayload
  ): void => {
    const segments = splitByCountMarkers(data.elements);
    if (segments.length !== batch.length) {
      throw new Error(
        `Batch segment mismatch: got ${segments.length}, want ${batch.length}`
      );
    }
    batch.forEach((layer, i) => {
      const fc = toFeatureCollection(
        { ...data, elements: segments[i] },
        layer
      );
      writeCache(layerKey(layer, bbox), fc);
      results.set(layer.id, fc);
      console.log(
        `[overpass] ${layer.id}: ${fc.features.length} features`
      );
      mark(layer.id);
    });
  };

  for (let i = 0; i < needNet.length; i += LAYERS_PER_BATCH) {
    if (signal?.aborted) throw new Error("Cancelled");
    const batch = needNet.slice(i, i + LAYERS_PER_BATCH);

    try {
      const label = `batch[${batch.map((l) => l.id).join(",")}]`;
      const data = await runOverpass(
        buildBatchQuery(batch, bboxStr),
        3,
        signal,
        label
      );
      absorbBatch(batch, data);
    } catch (error) {
      if (error instanceof Error && error.message === "Cancelled") throw error;
      console.warn("[overpass] batch failed, splitting:", error);

      if (batch.length <= 1) {
        for (const layer of batch) {
          results.set(layer.id, await fetchLayerData(layer, bbox, 2, signal));
          mark(layer.id);
        }
        continue;
      }

      const mid = Math.ceil(batch.length / 2);
      for (const half of [batch.slice(0, mid), batch.slice(mid)]) {
        if (signal?.aborted) throw new Error("Cancelled");
        try {
          const label = `half[${half.map((l) => l.id).join(",")}]`;
          const data = await runOverpass(
            buildBatchQuery(half, bboxStr),
            2,
            signal,
            label
          );
          absorbBatch(half, data);
        } catch (halfErr) {
          console.warn("[overpass] half-batch failed, per-layer:", halfErr);
          for (const layer of half) {
            results.set(
              layer.id,
              await fetchLayerData(layer, bbox, 2, signal)
            );
            mark(layer.id);
          }
        }
      }
    }
  }

  return results;
}

/** Bounding box of a polygon ring set, expanded by bufferDegrees. */
export function getBboxFromPolygon(
  polygon: Polygon,
  bufferDegrees: number = 0.001
): [number, number, number, number] {
  let minLon = Infinity;
  let minLat = Infinity;
  let maxLon = -Infinity;
  let maxLat = -Infinity;

  for (const ring of polygon.coordinates) {
    for (const [lon, lat] of ring) {
      if (lon < minLon) minLon = lon;
      if (lat < minLat) minLat = lat;
      if (lon > maxLon) maxLon = lon;
      if (lat > maxLat) maxLat = lat;
    }
  }

  return [
    minLon - bufferDegrees,
    minLat - bufferDegrees,
    maxLon + bufferDegrees,
    maxLat + bufferDegrees,
  ];
}

/** Drop memory + IndexedDB Overpass caches. */
export function clearCache(): void {
  memCache.clear();
  void clearPersistentCache();
}
