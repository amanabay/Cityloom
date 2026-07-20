/**
 * Cityloom browser cache for Overpass GeoJSON responses.
 *
 * IndexedDB store with a 7-day TTL so re-selecting the same study area
 * skips public Overpass mirrors. Safe no-ops when IndexedDB is unavailable
 * (SSR, private mode, etc.).
 */

import type { FeatureCollection } from "geojson";

const DB_NAME = "cityloom-osm-cache";
const STORE = "responses";
const DB_VERSION = 1;

/** Drop entries older than this on open / read. */
export const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

interface CacheRow {
  key: string;
  timestamp: number;
  data: FeatureCollection;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    if (typeof indexedDB === "undefined") {
      resolve(null);
      return;
    }
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) {
          db.createObjectStore(STORE, { keyPath: "key" });
        }
      };
      req.onsuccess = () => {
        purgeExpired(req.result);
        resolve(req.result);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

  return dbPromise;
}

function purgeExpired(db: IDBDatabase): void {
  try {
    const cutoff = Date.now() - CACHE_TTL_MS;
    const store = db.transaction(STORE, "readwrite").objectStore(STORE);
    const cursorReq = store.openCursor();
    cursorReq.onsuccess = () => {
      const cursor = cursorReq.result;
      if (!cursor) return;
      const row = cursor.value as CacheRow;
      if (row.timestamp < cutoff) cursor.delete();
      cursor.continue();
    };
  } catch {
    /* best-effort */
  }
}

/** Read a cached FeatureCollection, or null on miss / expiry / no IDB. */
export async function getCachedResponse(
  key: string
): Promise<FeatureCollection | null> {
  const db = await openDb();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const req = db.transaction(STORE, "readonly").objectStore(STORE).get(key);
      req.onsuccess = () => {
        const row = req.result as CacheRow | undefined;
        if (!row || Date.now() - row.timestamp > CACHE_TTL_MS) {
          resolve(null);
          return;
        }
        resolve(row.data);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/** Persist a FeatureCollection under key. */
export async function setCachedResponse(
  key: string,
  data: FeatureCollection
): Promise<void> {
  const db = await openDb();
  if (!db) return;

  return new Promise((resolve) => {
    try {
      const row: CacheRow = { key, timestamp: Date.now(), data };
      const req = db
        .transaction(STORE, "readwrite")
        .objectStore(STORE)
        .put(row);
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

/** Wipe the entire Overpass response store. */
export async function clearPersistentCache(): Promise<void> {
  const db = await openDb();
  if (!db) return;

  return new Promise((resolve) => {
    try {
      const req = db
        .transaction(STORE, "readwrite")
        .objectStore(STORE)
        .clear();
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}
