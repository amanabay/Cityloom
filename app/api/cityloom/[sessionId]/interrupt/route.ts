// Interrupt a running negotiation session.
// Sets the session's abort signal, causing the runner to stop at the next
// yield point.

import { NextRequest, NextResponse } from "next/server";
import { getSession, interruptSession } from "@/lib/server/sessionManager";

export async function POST(
  _request: NextRequest,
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

  if (session.status === "completed" || session.status === "interrupted" || session.status === "error") {
    return NextResponse.json({
      sessionId,
      status: session.status,
      message: `Session already ${session.status}.`,
    });
  }

  await interruptSession(sessionId);

  return NextResponse.json({
    sessionId,
    status: "interrupted",
    message: "Session interrupted. The negotiation runner will stop at the next yield point.",
  });
}
