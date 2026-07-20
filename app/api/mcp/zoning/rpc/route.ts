// MCP JSON-RPC 2.0 endpoint for the Zoning Code server.
// See lib/mcp/zoning-code-server/index.ts + lib/mcp/protocol.ts.

import { handleMcpRequest, type JsonRpcRequest } from "@/lib/mcp/protocol";
import { zoningCodeServer } from "@/lib/mcp/zoning-code-server";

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
  const response = await handleMcpRequest(zoningCodeServer, body);
  return new Response(JSON.stringify(response), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}
