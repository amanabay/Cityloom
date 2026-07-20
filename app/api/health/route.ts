// Health-check endpoint used by the Docker healthcheck on Alibaba Cloud ECS.
// Also reports Redis connectivity so judges/ops can verify session persistence.
export const runtime = "nodejs";

import { redisHealth } from "@/lib/server/redisSessionStore";

export async function GET() {
  const redis = await redisHealth();
  return new Response(
    JSON.stringify({
      status: "ok",
      service: "cityloom",
      ts: new Date().toISOString(),
      redis: {
        ok: redis.ok,
        latencyMs: redis.latencyMs,
        url: redis.url,
        error: redis.error ?? null,
      },
    }),
    {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }
  );
}
