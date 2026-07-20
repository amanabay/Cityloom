// Per-round MCP call ledger.
//
// Every real MCP request/response made by a domain agent this round is
// appended here. validate_grounding.ts checks agent-supplied
// cited_mcp_calls[] against this ledger before accepting a proposal.
//
// The ledger is passed by reference into runDomainAgent(); callers create
// a fresh McpCallLedger per negotiation round so citations must be to
// calls that actually happened in the same round (matching the rule in
// SKILL.md: "call again for this round rather than reusing a stale value").

import type { McpCallRecord } from "@/lib/all_types";
import { McpClient } from "@/lib/mcp/client";

export class McpCallLedger {
  readonly records: McpCallRecord[] = [];

  constructor(public readonly round: number) {}

  append(record: Omit<McpCallRecord, "timestamp">) {
    this.records.push({ ...record, timestamp: new Date().toISOString() });
  }
}

/**
 * Wraps an MCP client so every tool call it makes on behalf of `agent`
 * during `round` is appended to the ledger.
 */
export class LoggingMcpClient {
  constructor(
    private readonly client: McpClient,
    private readonly agent: string,
    private readonly ledger: McpCallLedger
  ) {}

  async callTool<T = unknown>(
    tool: string,
    parameters: Record<string, unknown> = {}
  ): Promise<T> {
    const response = await this.client.callTool<T>(tool, parameters);
    this.ledger.append({
      agent: this.agent,
      tool,
      parameters,
      response,
      round: this.ledger.round,
    });
    return response;
  }
}
