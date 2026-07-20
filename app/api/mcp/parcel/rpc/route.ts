// MCP JSON-RPC 2.0 endpoint for the Parcel/GIS Data server.
// See lib/mcp/parcel-data-server/index.ts + lib/mcp/protocol.ts.

import { handleMcpRequest, type JsonRpcRequest } from "@/lib/mcp/protocol";
import { parcelDataServer } from "@/lib/mcp/parcel-data-server";

export const runtime = "nodejs";

export async function POST(req: Request) {
  let body: JsonRpcRequest;
  try {
    body = (await req.json()) as JsonRpcRequest;
  } catch {
    return new Response(
      JSON.stringify({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "Parse error" },
      }),
      { status: 400, headers: { "Content-Type": "application/json" } }
    );
  }
  const response = await handleMcpRequest(parcelDataServer, body);
  return new Response(JSON.stringify(response), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}
