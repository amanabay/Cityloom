// Create a new SSE-streamed negotiation session.
//
// Accepts:
//   { brief: string, parcels: Parcel[], adjacency: Record<string, string[]> }
//
// Returns:
//   { sessionId: string, status: "created" }
//
// The client then connects to GET /api/cityloom/:sessionId/stream for SSE
// events, and can interrupt or redirect via POST endpoints.

import { NextRequest, NextResponse } from "next/server";
import { createSession } from "@/lib/server/sessionManager";
import { runNegotiationSession } from "@/lib/server/negotiationRunner";
import type { Parcel } from "@/lib/all_types";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { brief, parcels, adjacency } = body;

    if (!brief || typeof brief !== "string") {
      return NextResponse.json(
        { error: "Missing or invalid 'brief' field" },
        { status: 400 }
      );
    }

    if (!Array.isArray(parcels) || parcels.length === 0) {
      return NextResponse.json(
        { error: "Missing or empty 'parcels' array" },
        { status: 400 }
      );
    }

    if (!adjacency || typeof adjacency !== "object") {
      return NextResponse.json(
        { error: "Missing or invalid 'adjacency' object" },
        { status: 400 }
      );
    }

    // Create the session
    const session = createSession(brief, parcels as Parcel[], adjacency as Record<string, string[]>);

    // Start the negotiation runner in the background (don't await — SSE stream picks up events)
    runNegotiationSession(session).catch((err) => {
      console.error(`[cityloom] Session ${session.id} runner error:`, err);
    });

    return NextResponse.json({
      sessionId: session.id,
      status: "created",
      message: "Negotiation session created. Connect to the SSE stream for events.",
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    console.error("[cityloom] POST error:", err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
