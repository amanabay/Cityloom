// Redis session store — persistent session storage for Cityloom.
//
// Serializes CityState + event_log per session ID with a configurable TTL
// (default 4 hours). Used as a write-through cache in front of the
// in-memory session manager so a server restart can still *look up* a
// session and report its terminal status (completed/error/interrupted).
// Live EventEmitter / in-flight negotiation cannot resume after process
// death — that is intentional; reconnects to dead sessions get an honest
// "session ended" signal rather than a hanging SSE.
//
// Also stores quick-pick area cache for multi-browser demos.

import { createClient } from "redis";

let client: ReturnType<typeof createClient> | null = null;
/** True only while a working connection is open. */
let connected = false;
let connectAttempted = false;
let lastError: string | null = null;

const SESSION_TTL_SEC = 4 * 60 * 60; // 4 hours
const QUICK_PICK_TTL_SEC = 7 * 24 * 60 * 60; // 7 days

function redisUrl(): string {
  return process.env.REDIS_URL ?? "redis://localhost:6379";
}

function getClient(): ReturnType<typeof createClient> {
  if (!client) {
    client = createClient({ url: redisUrl() });
    client.on("error", (err) => {
      lastError = err.message;
      console.warn("[Redis] Connection error:", err.message);
    });
    client.on("connect", () => {
      connected = true;
      lastError = null;
    });
    client.on("ready", () => {
      connected = true;
      lastError = null;
      if (!connectAttempted) {
        console.info(`[Redis] Connected (${redisUrl().replace(/\/\/.*@/, "//***@")})`);
      }
    });
    client.on("end", () => {
      connected = false;
    });
  }
  return client;
}

async function ensureConnected(): Promise<void> {
  const c = getClient();
  // Prefer isOpen over the sticky `connected` flag — recovers after drop.
  if (c.isOpen) {
    connected = true;
    return;
  }
  connectAttempted = true;
  try {
    await c.connect();
    connected = c.isOpen;
    if (connected) {
      console.info(
        `[Redis] Connected to ${redisUrl().replace(/\/\/.*@/, "//***@")}`
      );
    }
  } catch (err) {
    lastError = err instanceof Error ? err.message : String(err);
    console.warn(
      "[Redis] Connection failed — sessions will use in-memory store only:",
      lastError
    );
    try {
      if (c.isOpen) await c.disconnect();
    } catch {
      /* ignore */
    }
    client = null;
    connected = false;
  }
}

// ── Session persistence ─────────────────────────────────────────────────

export interface RedisSessionData {
  brief: string;
  status: string;
  stateJson: string; // serialized CityState
  createdAt: number;
}

export async function saveSession(
  sessionId: string,
  data: RedisSessionData
): Promise<boolean> {
  await ensureConnected();
  if (!connected || !client?.isOpen) return false;
  try {
    await client.setEx(
      `session:${sessionId}`,
      SESSION_TTL_SEC,
      JSON.stringify(data)
    );
    return true;
  } catch (err) {
    lastError = err instanceof Error ? err.message : String(err);
    console.warn("[Redis] saveSession failed:", err);
    connected = false;
    return false;
  }
}

export async function loadSession(
  sessionId: string
): Promise<RedisSessionData | null> {
  await ensureConnected();
  if (!connected || !client?.isOpen) return null;
  try {
    const raw = await client.get(`session:${sessionId}`);
    if (!raw) return null;
    return JSON.parse(raw) as RedisSessionData;
  } catch (err) {
    lastError = err instanceof Error ? err.message : String(err);
    console.warn("[Redis] loadSession failed:", err);
    connected = false;
    return null;
  }
}

export async function deleteSession(sessionId: string): Promise<void> {
  await ensureConnected();
  if (!connected || !client?.isOpen) return;
  try {
    await client.del(`session:${sessionId}`);
  } catch (err) {
    console.warn("[Redis] deleteSession failed:", err);
  }
}

// ── Quick-pick area cache ───────────────────────────────────────────────

export interface CachedQuickPickArea {
  areaId: string;
  layerDataJson: string;
  cachedAt: number;
}

export async function saveQuickPickArea(
  areaKey: string,
  data: CachedQuickPickArea
): Promise<void> {
  await ensureConnected();
  if (!connected || !client?.isOpen) return;
  try {
    await client.setEx(
      `quickpick:${areaKey}`,
      QUICK_PICK_TTL_SEC,
      JSON.stringify(data)
    );
  } catch (err) {
    console.warn("[Redis] saveQuickPickArea failed:", err);
  }
}

export async function loadQuickPickArea(
  areaKey: string
): Promise<CachedQuickPickArea | null> {
  await ensureConnected();
  if (!connected || !client?.isOpen) return null;
  try {
    const raw = await client.get(`quickpick:${areaKey}`);
    if (!raw) return null;
    return JSON.parse(raw) as CachedQuickPickArea;
  } catch (err) {
    console.warn("[Redis] loadQuickPickArea failed:", err);
    return null;
  }
}

// ── Health ──────────────────────────────────────────────────────────────

export async function redisHealth(): Promise<{
  ok: boolean;
  latencyMs?: number;
  url?: string;
  error?: string | null;
}> {
  await ensureConnected();
  if (!connected || !client?.isOpen) {
    return {
      ok: false,
      url: redisUrl().replace(/\/\/.*@/, "//***@"),
      error: lastError ?? "not connected",
    };
  }
  try {
    const start = Date.now();
    await client.ping();
    return {
      ok: true,
      latencyMs: Date.now() - start,
      url: redisUrl().replace(/\/\/.*@/, "//***@"),
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
