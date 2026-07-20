// MCP client — connects to standalone MCP server processes.
//
// Speaks JSON-RPC 2.0 over HTTP to the external Cityloom MCP servers:
//   - zoning  → MCP_ZONING_HOST:MCP_ZONING_PORT  (default 127.0.0.1:3101)
//   - parcel  → MCP_PARCEL_HOST:MCP_PARCEL_PORT  (default 127.0.0.1:3102)
//
// Both servers are standalone processes, NOT Next.js API routes.  The
// host/port for each is set via environment variables, defaulting to
// localhost ports that match scripts/mcp-server-*.ts.
//
// Domain agents (lib/agent/domain_agent.ts) speak to these endpoints via
// this client, not by importing the underlying data modules directly.

import type { JsonRpcRequest, JsonRpcResponse, McpToolDefinition } from "./protocol";

interface McpConnectionConfig {
  host: string;
  port: number;
}

function getZoningConfig(): McpConnectionConfig {
  return {
    host: process.env.MCP_ZONING_HOST ?? "127.0.0.1",
    port: parseInt(process.env.MCP_ZONING_PORT ?? "3101", 10),
  };
}

function getParcelConfig(): McpConnectionConfig {
  return {
    host: process.env.MCP_PARCEL_HOST ?? "127.0.0.1",
    port: parseInt(process.env.MCP_PARCEL_PORT ?? "3102", 10),
  };
}

function urlFor(config: McpConnectionConfig): string {
  return `http://${config.host}:${config.port}`;
}

let requestCounter = 0;

export class McpClient {
  private config: McpConnectionConfig;
  private initialized = false;

  constructor(config: McpConnectionConfig) {
    this.config = config;
  }

  private async send<T>(method: string, params?: unknown, timeoutMs = 15_000): Promise<T> {
    const req: JsonRpcRequest = {
      jsonrpc: "2.0",
      id: ++requestCounter,
      method,
      params,
    };
    const url = urlFor(this.config);

    // Abort fetch after timeoutMs — prevents 75s+ hangs when MCP servers are down.
    const abortController = new AbortController();
    const timeoutId = setTimeout(
      () => abortController.abort(new Error(`MCP request timed out after ${timeoutMs}ms: ${url}`)),
      timeoutMs
    );

    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(req),
        signal: abortController.signal,
      });
      if (!res.ok) {
        throw new Error(`MCP transport error ${res.status} at ${url}`);
      }
      const body = (await res.json()) as JsonRpcResponse<T>;
      if ("error" in body) {
        throw new Error(`MCP error ${body.error.code}: ${body.error.message}`);
      }
      return body.result;
    } finally {
      clearTimeout(timeoutId);
    }
  }

  async initialize(): Promise<void> {
    if (this.initialized) return;
    const result = await this.send<{ protocolVersion: string }>("initialize", {
      protocolVersion: "2025-03-26",
      clientInfo: { name: "cityloom-agent-client", version: "0.1.0" },
      capabilities: {},
    });
    if (result.protocolVersion && result.protocolVersion !== "2025-03-26") {
      console.warn(
        `[MCP] Server at ${urlFor(this.config)} returned protocolVersion "${result.protocolVersion}" — expected "2025-03-26". Some features may not be available.`
      );
    }
    this.initialized = true;
  }

  async listTools(): Promise<McpToolDefinition[]> {
    await this.initialize();
    const result = await this.send<{ tools: McpToolDefinition[] }>("tools/list");
    return result.tools;
  }

  async callTool<T = unknown>(
    name: string,
    args: Record<string, unknown> = {}
  ): Promise<T> {
    await this.initialize();
    const result = await this.send<{
      structuredContent?: T;
      content?: Array<{ type: string; text: string }>;
      isError?: boolean;
    }>("tools/call", { name, arguments: args });
    if (result.isError) {
      throw new Error(`MCP tool ${name} returned isError=true`);
    }
    if (result.structuredContent !== undefined) return result.structuredContent;
    const text = result.content?.[0]?.text;
    if (!text) throw new Error(`MCP tool ${name}: empty response`);
    return JSON.parse(text) as T;
  }
}

// Cached singletons — one per server.
let zoningClient: McpClient | null = null;
let parcelClient: McpClient | null = null;

export function getZoningMcpClient(): McpClient {
  if (!zoningClient) zoningClient = new McpClient(getZoningConfig());
  return zoningClient;
}

export function getParcelMcpClient(): McpClient {
  if (!parcelClient) parcelClient = new McpClient(getParcelConfig());
  return parcelClient;
}

// Session-init helpers — these call the 'session/init' tool on each MCP
// server, which mirrors what the old Next.js API routes did.
export async function initZoningSession(
  parcels: Array<{ id: string; type: string; height: number; centroid: [number, number] }>,
  sessionId?: string
): Promise<void> {
  const client = getZoningMcpClient();
  await client.callTool("session/init", { parcels, session_id: sessionId ?? "default" });
}

export async function initParcelSession(
  parcels: Array<{ id: string; type: string; height: number; centroid: [number, number] }>,
  adjacency: Record<string, string[]>,
  sessionId?: string
): Promise<void> {
  const client = getParcelMcpClient();
  await client.callTool("session/init", { parcels, adjacency, session_id: sessionId ?? "default" });
}
