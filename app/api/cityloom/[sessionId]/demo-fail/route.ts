// Arm a one-shot simulated LLM failure for the next domain agent call.
// Makes the [FALLBACK] recovery path visible on stage without killing the session.

import { NextRequest, NextResponse } from "next/server";
import { armDemoFailure, getSession } from "@/lib/server/sessionManager";

export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ sessionId: string }> }
) {
  const { sessionId } = await params;

  const session = await getSession(sessionId);
  if (!session) {
    return NextResponse.json({ error: "Session not found" }, { status: 404 });
  }

  if (
    session.status === "completed" ||
    session.status === "interrupted" ||
    session.status === "error"
  ) {
    return NextResponse.json(
      {
        error: `Session already ${session.status}. Cannot arm demo failure.`,
      },
      { status: 409 }
    );
  }

  await armDemoFailure(sessionId);

  return NextResponse.json({
    sessionId,
    status: "demo_failure_armed",
    message:
      "Next domain agent LLM call will fail on purpose; negotiation continues with [FALLBACK] proposals.",
  });
}
