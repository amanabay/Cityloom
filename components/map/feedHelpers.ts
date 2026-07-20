import type { FeedItem, NegotiationEvent } from "./streamTypes";
import { AGENT_COLORS } from "./constants";

/** Map a negotiation event to a human-readable feed item */
export function eventToFeedItem(event: NegotiationEvent): FeedItem {
  const typeLabels: Record<string, string> = {
    proposal: "proposed an action",
    conflict_raised: "raised a conflict",
    negotiation_round: "negotiation round",
    vote: "cast a vote",
    resolution: "resolved",
    commit: "plan committed",
    citizen_critique: "gave citizen feedback",
    human_vote: "human council vote",
  };

  const summary = `${event.agent} ${typeLabels[event.type] ?? event.type}`;

  return {
    id: `${event.timestamp}-${event.agent}-${event.type}`,
    type: event.type,
    agent: event.agent,
    summary,
    timestamp: event.timestamp,
    round: event.round,
    detail: JSON.stringify(event.payload, null, 2),
  };
}

/** Get the accent color for a given agent name */
export function agentColor(agent: string): string {
  const color = AGENT_COLORS[agent.toLowerCase()];
  // Fallback: --muted token (#8a97a8) for unknown agents
  if (!color) return "var(--muted)";
  return `rgb(${color[0]}, ${color[1]}, ${color[2]})`;
}

/** Format a timestamp for display */
export function formatTime(ts: string): string {
  try {
    const d = new Date(ts);
    return d.toLocaleTimeString("en-US", {
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return ts;
  }
}
