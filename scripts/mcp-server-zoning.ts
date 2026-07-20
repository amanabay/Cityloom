#!/usr/bin/env tsx
/**
 * Standalone Zoning Code MCP Server.
 *
 * Runs as a separate process from the Next.js app, listening on
 * MCP_ZONING_PORT (default 3101) for JSON-RPC 2.0 requests over HTTP.
 *
 * In dev:    npx tsx scripts/mcp-server-zoning.ts
 * In prod:   node scripts/mcp-server-zoning.js  (compiled)
 *
 * Keeps session state in-process (per-session Map) — state is
 * ephemeral and scoped to this process's lifetime, matching the
 * original in-process behaviour of session-init calls.
 */

import http from "node:http";
import { handleMcpRequest, type JsonRpcRequest } from "../lib/mcp/protocol";
import { zoningCodeServer } from "../lib/mcp/zoning-code-server";

const PORT = parseInt(process.env.MCP_ZONING_PORT ?? "3101", 10);
const HOST = process.env.MCP_HOST ?? "127.0.0.1";

const server = http.createServer(async (req, res) => {
  // CORS headers (permissive for local dev; tighten for production)
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  if (req.method !== "POST") {
    res.writeHead(405, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Method not allowed" } }));
    return;
  }

  let body = "";
  for await (const chunk of req) body += chunk;

  let jsonRpcReq: JsonRpcRequest;
  try {
    jsonRpcReq = JSON.parse(body) as JsonRpcRequest;
  } catch {
    res.writeHead(400, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }));
    return;
  }

  const response = await handleMcpRequest(zoningCodeServer, jsonRpcReq);
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify(response));
});

server.listen(PORT, HOST, () => {
  console.log(`[MCP Zoning] Server listening on http://${HOST}:${PORT}`);
});
