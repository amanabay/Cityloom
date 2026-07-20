// Redis-backed plan story snapshots for /plan/[sessionId].
// Complements browser localStorage so hosted navigations still find results.

import { createClient } from "redis";

const TTL_SEC = 7 * 24 * 60 * 60; // 7 days
const KEY = (id: string) => `planresults:${id}`;

let client: ReturnType<typeof createClient> | null = null;
let connected = false;

function redisUrl(): string {
  return process.env.REDIS_URL ?? "redis://localhost:6379";
}

async function ensure(): Promise<boolean> {
  if (client?.isOpen) {
    connected = true;
    return true;
  }
  try {
    client = createClient({ url: redisUrl() });
    client.on("error", () => {
      connected = false;
    });
    await client.connect();
    connected = client.isOpen;
    return connected;
  } catch (err) {
    console.warn("[planResultsStore] redis connect failed", err);
    client = null;
    connected = false;
    return false;
  }
}

export async function savePlanResultsRemote(
  sessionId: string,
  snap: unknown
): Promise<boolean> {
  if (!(await ensure()) || !client) return false;
  try {
    // Cap payload size roughly — Redis is fine with ~1MB; keep stories lean
    const raw = JSON.stringify(snap);
    if (raw.length > 1_500_000) {
      console.warn("[planResultsStore] snapshot too large, skipping redis");
      return false;
    }
    await client.setEx(KEY(sessionId), TTL_SEC, raw);
    return true;
  } catch (err) {
    console.warn("[planResultsStore] save failed", err);
    return false;
  }
}

export async function loadPlanResultsRemote(
  sessionId: string
): Promise<unknown | null> {
  if (!(await ensure()) || !client) return null;
  try {
    const raw = await client.get(KEY(sessionId));
    if (!raw) return null;
    return JSON.parse(raw);
  } catch (err) {
    console.warn("[planResultsStore] load failed", err);
    return null;
  }
}
