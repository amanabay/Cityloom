// POST /api/cityloom/:sessionId/council-vote
// Body: { conflict_id: string, winner: string }
// Stretch B — human tie-break during final negotiation round.

import { NextRequest, NextResponse } from "next/server";
import { getSession, submitCouncilVote } from "@/lib/server/sessionManager";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ sessionId: string }> }
) {
  try {
    const { sessionId } = await params;
    const session = await getSession(sessionId);
    if (!session) {
      return NextResponse.json({ error: "Session not found" }, { status: 404 });
    }

    const body = await request.json();
    const conflictId = body.conflict_id ?? body.conflictId;
    const winner = body.winner ?? body.agent;

    if (!conflictId || typeof conflictId !== "string") {
      return NextResponse.json(
        { error: "Missing conflict_id" },
        { status: 400 }
      );
    }
    if (!winner || typeof winner !== "string") {
      return NextResponse.json({ error: "Missing winner agent" }, { status: 400 });
    }

    const ok = submitCouncilVote(sessionId, conflictId, winner);
    if (!ok) {
      return NextResponse.json(
        {
          error:
            "No pending council vote for this conflict, or winner is not a candidate",
        },
        { status: 409 }
      );
    }

    return NextResponse.json({
      ok: true,
      conflict_id: conflictId,
      winner,
      message: "Council vote recorded",
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
