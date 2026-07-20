// Out-of-band session-init endpoint for the Zoning Code MCP server.
//
// Mirror of the parcel-data server's session-init endpoint. The browser-side
// agent runner (components/MapRenderer.tsx) holds the ingested parcels in
// memory, but the MCP server module state lives in the Next.js server
// process. This endpoint hands the parcel data across that process boundary
// once per session so get_zoning_rules / get_height_limits etc. can produce
// parcel-type-specific constraints instead of uniform defaults.

import { setZoningData } from "@/lib/mcp/zoning-code-server";
import type { Parcel } from "@/lib/all_types";

export const runtime = "nodejs";

interface SessionInitBody {
  parcels: Parcel[];
  sessionId?: string;
}

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as SessionInitBody;
    if (!Array.isArray(body.parcels)) {
      return new Response(
        JSON.stringify({ error: "invalid body — parcels array required" }),
        { status: 400, headers: { "Content-Type": "application/json" } }
      );
    }
    // sessionId is required by the per-session MCP store; fall back to a
    // stable default only for legacy client paths that don't yet supply it.
    const sessionId = body.sessionId ?? "default";
    setZoningData(body.parcels, sessionId);
    return new Response(
      JSON.stringify({
        ok: true,
        sessionId,
        parcelCount: body.parcels.length,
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
