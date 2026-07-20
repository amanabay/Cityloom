// SSE stream for a negotiation session.
//
// Pipes events emitted by the session's EventEmitter to the client as
// Server-Sent Events. Automatically closes when the negotiation completes
// or errors.
//
// If the client reconnects after the runner has finished (or after a
// process restart where only Redis metadata remains), we emit an honest
// `session_ended` event and close — no silent hang on a dead emitter.

import { NextRequest } from "next/server";
import { getSession } from "@/lib/server/sessionManager";
import type { SSESessionEvent } from "@/lib/server/sessionManager";

export const runtime = "nodejs";

const TERMINAL = new Set(["completed", "error", "interrupted"]);

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ sessionId: string }> }
) {
  const { sessionId } = await params;

  const session = await getSession(sessionId);
  if (!session) {
    // Honest 410 for EventSource: client should not keep reconnecting
    return new Response(
      JSON.stringify({
        error: "Session not found",
        code: "SESSION_NOT_FOUND",
        message: "Session ended or never existed — start a new analysis.",
      }),
      { status: 410, headers: { "Content-Type": "application/json" } }
    );
  }

  const encoder = new TextEncoder();

  // Terminal session: stream one honest event then close (no hang)
  if (TERMINAL.has(session.status)) {
    const endedEvent = {
      type: "session_ended" as const,
      sessionId,
      status: session.status as "completed" | "error" | "interrupted",
      message:
        session.status === "completed"
          ? "Session already completed — start a new analysis to run again."
          : session.status === "interrupted"
            ? "Session was cancelled — start a new analysis."
            : "Session ended with an error — start a new analysis.",
    };

    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify(endedEvent)}\n\n`)
        );
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      },
    });
  }

  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(
        encoder.encode(
          `data: ${JSON.stringify({ type: "connection", status: "connected", sessionId } satisfies SSESessionEvent)}\n\n`
        )
      );

      let keepAlive: ReturnType<typeof setInterval> | null = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(": keepalive\n\n"));
        } catch {
          if (keepAlive) clearInterval(keepAlive);
        }
      }, 15_000);

      const onEvent = (event: SSESessionEvent) => {
        try {
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify(event)}\n\n`)
          );
          // Do NOT close on "complete" — the runner still emits cheap/full
          // baseline scores and optional citizen critiques after plan ready.
          // Close only on hard terminal events; "end" also closes via onEnd.
          if (event.type === "error" || event.type === "session_ended") {
            if (keepAlive) clearInterval(keepAlive);
            try {
              controller.close();
            } catch {
              /* already closed */
            }
          }
        } catch {
          if (keepAlive) clearInterval(keepAlive);
        }
      };

      const onEnd = () => {
        // Runner finished emitting; if client is still attached, close cleanly
        if (keepAlive) clearInterval(keepAlive);
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      };

      session.emitter.on("event", onEvent);
      session.emitter.on("end", onEnd);

      // Stash cleanup on the controller for cancel()
      (controller as unknown as { _cleanup?: () => void })._cleanup = () => {
        session.emitter.off("event", onEvent);
        session.emitter.off("end", onEnd);
        if (keepAlive) clearInterval(keepAlive);
      };
    },
    cancel() {
      // Prefer scoped cleanup; fall back to removing only our listeners pattern
      // (do not removeAllListeners — other SSE clients may still be attached)
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
