// Out-of-band session-init endpoint for the Parcel/GIS Data MCP server.
//
// Reason: the browser-side agent runner (components/MapRenderer.tsx) holds
// the ingested parcels + adjacency in memory, but the MCP server module state
// lives in the Next.js server process. This endpoint hands the parcels
// across that process boundary once per session, before any tools/call
// requests come in.

import { setParcelData } from "@/lib/mcp/parcel-data-server";
import type { Parcel } from "@/lib/all_types";

export const runtime = "nodejs";

interface SessionInitBody {
  parcels: Parcel[];
  adjacency: Record<string, string[]>;
  sessionId?: string;
}

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as SessionInitBody;
    if (!Array.isArray(body.parcels) || typeof body.adjacency !== "object") {
      return new Response(
        JSON.stringify({ error: "invalid body" }),
        { status: 400, headers: { "Content-Type": "application/json" } }
      );
    }
    // sessionId is required by the per-session MCP store; fall back to a
    // stable default for legacy client paths that only hand over parcels.
    const sessionId = body.sessionId ?? "default";
    setParcelData(body.parcels, body.adjacency, sessionId);
    return new Response(
      JSON.stringify({
        ok: true,
        sessionId,
        parcelCount: body.parcels.length,
        adjacencyKeys: Object.keys(body.adjacency).length,
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({
        error: err instanceof Error ? err.message : String(err),
      }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }
}
