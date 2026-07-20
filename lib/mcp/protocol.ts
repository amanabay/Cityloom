// Minimal Model Context Protocol (MCP) types + JSON-RPC 2.0 helpers.
//
// This is a targeted subset of the MCP spec sufficient for Cityloom's two
// custom servers (zoning-code, parcel-data). It covers:
//   - initialize
//   - tools/list
//   - tools/call
// over JSON-RPC 2.0, transported via HTTP POST to a route handler per server.
//
// The transport is deliberately HTTP rather than stdio so the same Next.js
// process on Alibaba Cloud ECS serves both the app and its MCP endpoints —
// no separate long-running subprocess to babysit in the deployment.
//
// Domain agents (lib/agent/domain_agent.ts) speak to these endpoints via
// lib/mcp/client.ts, not by importing the underlying data modules directly.

export const MCP_PROTOCOL_VERSION = "2025-03-26";

// ── JSON-RPC 2.0 ───────────────────────────────────────────────────────────

export interface JsonRpcRequest {
  jsonrpc: "2.0";
  id: number | string;
  method: string;
  params?: unknown;
}

export interface JsonRpcSuccess<T = unknown> {
  jsonrpc: "2.0";
  id: number | string;
  result: T;
}

export interface JsonRpcError {
  jsonrpc: "2.0";
  id: number | string | null;
  error: {
    code: number;
    message: string;
    data?: unknown;
  };
}

export type JsonRpcResponse<T = unknown> = JsonRpcSuccess<T> | JsonRpcError;

// ── MCP tool descriptor ────────────────────────────────────────────────────

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: {
    type: "object";
    properties: Record<string, { type: string; description?: string }>;
    required?: string[];
  };
}

// ── Server contract ────────────────────────────────────────────────────────
//
// An MCP server implementation exposes: (a) a name/version, (b) a list of
// tools, (c) a callTool(name, args) dispatcher. The HTTP handler
// (`mountMcpServer`) wraps this into an MCP-compliant endpoint.

export interface McpServer {
  name: string;
  version: string;
  tools: McpToolDefinition[];
  callTool(name: string, args: Record<string, unknown>): Promise<unknown>;
}

// ── HTTP handler factory ───────────────────────────────────────────────────

export async function handleMcpRequest(
  server: McpServer,
  req: JsonRpcRequest
): Promise<JsonRpcResponse> {
  try {
    switch (req.method) {
      case "initialize":
        return {
          jsonrpc: "2.0",
          id: req.id,
          result: {
            protocolVersion: MCP_PROTOCOL_VERSION,
            capabilities: { tools: {} },
            serverInfo: { name: server.name, version: server.version },
          },
        };

      case "tools/list":
        return {
          jsonrpc: "2.0",
          id: req.id,
          result: { tools: server.tools },
        };

      case "tools/call": {
        const params = req.params as
          | { name: string; arguments?: Record<string, unknown> }
          | undefined;
        if (!params?.name) {
          return {
            jsonrpc: "2.0",
            id: req.id,
            error: { code: -32602, message: "tools/call: missing 'name'" },
          };
        }
        const result = await server.callTool(params.name, params.arguments ?? {});
        return {
          jsonrpc: "2.0",
          id: req.id,
          result: {
            content: [
              { type: "text", text: JSON.stringify(result) },
            ],
            structuredContent: result,
            isError: false,
          },
        };
      }

      default:
        return {
          jsonrpc: "2.0",
          id: req.id,
          error: { code: -32601, message: `Method not found: ${req.method}` },
        };
    }
  } catch (err) {
    return {
      jsonrpc: "2.0",
      id: req.id,
      error: {
        code: -32603,
        message: err instanceof Error ? err.message : String(err),
      },
    };
  }
}
