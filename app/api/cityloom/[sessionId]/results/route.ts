// Persist / load plan-story snapshots server-side (Redis).
// Browser localStorage is best-effort; production navigations need a durable copy.

import { NextRequest, NextResponse } from "next/server";
import {
  savePlanResultsRemote,
  loadPlanResultsRemote,
} from "@/lib/server/planResultsStore";

export const runtime = "nodejs";

export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ sessionId: string }> }
) {
  const { sessionId } = await ctx.params;
  if (!sessionId) {
    return NextResponse.json({ error: "missing sessionId" }, { status: 400 });
  }
  const snap = await loadPlanResultsRemote(sessionId);
  if (!snap) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  return NextResponse.json(snap);
}

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ sessionId: string }> }
) {
  const { sessionId } = await ctx.params;
  if (!sessionId) {
    return NextResponse.json({ error: "missing sessionId" }, { status: 400 });
  }
  try {
    const body = await req.json();
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "invalid body" }, { status: 400 });
    }
    // Force session id from path (client cannot spoof another id)
    const ok = await savePlanResultsRemote(sessionId, {
      ...body,
      sessionId,
    });
    if (!ok) {
      return NextResponse.json(
        { error: "redis_unavailable", saved: false },
        { status: 503 }
      );
    }
    return NextResponse.json({ saved: true, sessionId });
  } catch (err) {
    const message = err instanceof Error ? err.message : "save failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
