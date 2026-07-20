// Type definitions for live/replay stream data

export type Status = "connected" | "ingesting" | "negotiating" | "committed" | "error";

export interface NegotiationEvent {
  type: "proposal" | "conflict_raised" | "negotiation_round" | "vote" | "resolution" | "commit" | "citizen_critique" | "human_vote";
  agent: string;
  payload: Record<string, unknown>;
  round: number;
  timestamp: string;
}

export interface ConflictItem {
  id: string;
  parcel_id: string;
  agents_involved: string[];
  conflict_type: string;
  round: number;
  proposals: Array<{
    agent: string;
    action: string;
    rationale: string;
  }>;
}

export interface FeedItem {
  id: string;
  type: NegotiationEvent["type"];
  agent: string;
  summary: string;
  timestamp: string;
  round: number;
  detail?: string;
  /** MCP tool calls the underlying proposal cited. Rendered inline as
   *  small tags by ChatPanel. */
  cited_mcp_calls?: Array<{
    tool: string;
    parameters: Record<string, unknown>;
    returned_value: string | number | boolean | null;
  }>;
  /** True if validate_grounding flagged the underlying proposal. */
  grounding_warning?: boolean;
}
