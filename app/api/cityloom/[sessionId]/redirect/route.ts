// Redirect (revise brief) mid-session.
//
// Updates the session's brief without losing negotiation history.
// The runner picks up the redirected brief at the next decompose step
// (it checks session.redirectBrief before running agents).
//
// Only effective while the session is running — after completion or
// interruption, returns 409 Conflict.

import { NextRequest, NextResponse } from "next/server";
import { getSession, redirectSession } from "@/lib/server/sessionManager";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ sessionId: string }> }
) {
  const { sessionId } = await params;

  const session = await getSession(sessionId);
  if (!session) {
    return NextResponse.json(
      { error: "Session not found" },
      { status: 404 }
    );
  }

  if (session.status === "completed" || session.status === "interrupted") {
    return NextResponse.json(
      { error: `Session already ${session.status}. Cannot redirect.` },
      { status: 409 }
    );
  }

  try {
    const body = await request.json();
    const { brief } = body;

    if (!brief || typeof brief !== "string") {
      return NextResponse.json(
        { error: "Missing or invalid 'brief' field" },
        { status: 400 }
      );
    }

    await redirectSession(sessionId, brief);

    return NextResponse.json({
      sessionId,
      status: "redirected",
      brief,
      message: "Brief revised. The runner will pick up the new brief at the next decompose step.",
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Invalid request body" },
      { status: 400 }
    );
  }
}
