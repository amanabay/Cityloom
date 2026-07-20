"use client";

import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { FeedItem } from "./streamTypes";
import { agentColor, formatTime } from "./feedHelpers";

interface ChatPanelProps {
  feed: FeedItem[];
  conflicts: Array<{
    id: string;
    parcel_id: string;
    conflict_type: string;
    agents_involved: string[];
  }>;
}

// Compact "Rev {n}" label, replacing the "R{n}" shorthand — reads more
// clearly as review/revision iterations without introducing a new UI
// element. Same 9-10px scale as before.
function roundLabel(n: number): string {
  return `Rev ${n}`;
}

export default function ChatPanel({ feed, conflicts }: ChatPanelProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [expandedItems, setExpandedItems] = useState<Set<string>>(new Set());
  const [collapsedRounds, setCollapsedRounds] = useState<Set<number>>(new Set());

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [feed]);

  // Group feed items by round
  const groups = feed.reduce<Map<string, FeedItem[]>>((acc, item) => {
    const key = `Rev${item.round} ${item.agent}`;
    if (!acc.has(key)) acc.set(key, []);
    acc.get(key)!.push(item);
    return acc;
  }, new Map());

  const displayGroups = feed.length > 0 ? [...groups.entries()].slice(-15) : [];

  const toggleDetail = (id: string) => {
    setExpandedItems((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleRound = (round: number) => {
    setCollapsedRounds((prev) => {
      const next = new Set(prev);
      if (next.has(round)) next.delete(round);
      else next.add(round);
      return next;
    });
  };

  const latestRound = feed.length > 0 ? feed[feed.length - 1].round : 0;

  return (
    <div className="flex flex-col h-full bg-surface-1/50 border-l border-border">
      {/* Header */}
      <div className="px-4 py-3 border-b border-border flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/cityloom-mark.svg"
            alt=""
            width={20}
            height={20}
            className="rounded-[5px] ring-1 ring-white/10 shrink-0"
            aria-hidden
          />
          <h2 className="font-display text-base font-semibold tracking-wider uppercase text-foreground">
            Transcript
          </h2>
        </div>
        <span className="font-mono text-[10px] text-muted shrink-0">{feed.length} events</span>
      </div>

      {/* Feed */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-2 space-y-2">
        {feed.length === 0 && (
          <p className="text-xs text-muted text-center pt-8">Waiting for events…</p>
        )}

        {/* Round collapse toggles */}
        {latestRound > 0 && (
          <div className="flex gap-1 flex-wrap pb-2 border-b border-border mb-2">
            {Array.from({ length: latestRound + 1 }, (_, i) => (
              <button
                key={i}
                onClick={() => toggleRound(i)}
                className={`font-mono text-[9px] px-1.5 py-0.5 rounded transition-colors ${
                  collapsedRounds.has(i)
                    ? "bg-surface-3 text-foreground"
                    : "bg-surface-2 text-muted hover:bg-surface-3"
                }`}
                title={collapsedRounds.has(i) ? "Show" : "Hide"}
              >
                {roundLabel(i)} {collapsedRounds.has(i) ? "▸" : "▾"}
              </button>
            ))}
          </div>
        )}

        {/* Grouped feed items */}
        {displayGroups.map(([key, items]) => {
          const isCollapsed = items.some((i) => collapsedRounds.has(i.round));
          if (isCollapsed) return null;

          return (
            <div key={key} className="space-y-1">
              {items.length > 1 && (
                <div className="font-display flex items-center gap-2 text-[10px] text-muted uppercase tracking-widest pl-1">
                  <span>{items[0].agent}</span>
                  <span>·</span>
                  <span>{items.length} events</span>
                </div>
              )}
              {items.map((item, idx) => {
                const isExpanded = expandedItems.has(item.id);
                const isDetail = item.detail !== undefined;
                const isCommitEvent = item.type === "commit";
                const isCitizen = item.type === "citizen_critique";
                const shouldShow = idx === 0 || idx === items.length - 1 || isExpanded || isCitizen;
                if (items.length > 2 && !isExpanded && idx > 0 && idx < items.length - 1 && !isCitizen) return null;

                return (
                  <div
                    key={`${item.id}-${idx}-${item.round}`}
                    className={`text-xs space-y-0.5 ${!shouldShow ? "hidden" : ""}`}
                    style={
                      isCommitEvent
                        ? {
                            background: "rgba(76, 122, 94, 0.14)",
                            border: "1px solid rgba(76, 122, 94, 0.45)",
                            borderRadius: "0.5rem",
                            padding: "0.375rem 0.5rem",
                            marginLeft: "-0.5rem",
                            marginRight: "-0.5rem",
                          }
                        : isCitizen
                          ? {
                              background: "rgba(214, 162, 76, 0.12)",
                              border: "1px solid rgba(214, 162, 76, 0.45)",
                              borderRadius: "0.5rem",
                              padding: "0.375rem 0.5rem",
                              marginLeft: "-0.5rem",
                              marginRight: "-0.5rem",
                            }
                        : undefined
                    }
                  >
                    {isCommitEvent && (
                      <div
                        className="font-display text-[10px] font-semibold uppercase tracking-widest mb-0.5"
                        style={{ color: "var(--survey-green)" }}
                      >
                        ✓ Decision
                      </div>
                    )}
                    {isCitizen && (
                      <div
                        className="font-display text-[10px] font-semibold uppercase tracking-widest mb-0.5"
                        style={{ color: "var(--accent)" }}
                      >
                        ◎ Citizen living phase
                      </div>
                    )}
                    <div className="flex items-center gap-2">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{
                          backgroundColor: isCommitEvent
                            ? "var(--survey-green)"
                            : isCitizen
                              ? "var(--accent)"
                              : agentColor(item.agent),
                        }}
                      />
                      <span
                        className="font-display text-[12px] font-semibold tracking-wide"
                        style={{
                          color: isCommitEvent
                            ? "var(--survey-green)"
                            : isCitizen
                              ? "var(--accent)"
                              : agentColor(item.agent),
                        }}
                      >
                        {item.agent}
                      </span>
                      {item.grounding_warning && (
                        <span
                          className="text-[10px]"
                          style={{ color: "var(--redline)" }}
                          title="Grounding warning — one or more citations could not be matched against a real MCP call this round"
                        >
                          ⚠
                        </span>
                      )}
                      <span className="text-muted">·</span>
                      <span className="font-mono text-muted text-[9px]">
                        {formatTime(item.timestamp)}
                      </span>
                      <span className="font-mono text-muted text-[9px]">
                        · {roundLabel(item.round)}
                      </span>
                    </div>
                    <p
                      className={`pl-4 text-[11px] ${
                        isCommitEvent ? "font-medium" : ""
                      }`}
                      style={{
                        color: isCommitEvent ? "var(--survey-green)" : "var(--text-secondary)",
                      }}
                    >
                      {item.summary}
                    </p>
                    {item.cited_mcp_calls && item.cited_mcp_calls.length > 0 && (
                      <div className="pl-4 flex flex-wrap gap-1 mt-0.5">
                        {item.cited_mcp_calls.slice(0, 4).map((c, i) => (
                          <span
                            key={i}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] font-mono border"
                            style={
                              item.grounding_warning
                                ? {
                                    background: "rgba(193, 67, 43, 0.14)",
                                    color: "var(--redline)",
                                    borderColor: "rgba(193, 67, 43, 0.55)",
                                  }
                                : {
                                    // Grounded citations use the amber
                                    // accent — reserved specifically for
                                    // verified MCP citation tags.
                                    background: "rgba(214, 162, 76, 0.14)",
                                    color: "var(--accent)",
                                    borderColor: "rgba(214, 162, 76, 0.55)",
                                  }
                            }
                            title={`${c.tool}(${JSON.stringify(c.parameters)}) → ${String(c.returned_value ?? "")}`}
                          >
                            {String(c.returned_value ?? "").slice(0, 24)}
                            <span className="text-muted">← {c.tool}</span>
                          </span>
                        ))}
                        {item.cited_mcp_calls.length > 4 && (
                          <span className="text-[9px] text-muted">
                            +{item.cited_mcp_calls.length - 4} more
                          </span>
                        )}
                      </div>
                    )}
                    {isDetail && (
                      <button
                        onClick={() => toggleDetail(item.id)}
                        className="pl-4 text-[9px] hover:underline"
                        style={{ color: "var(--accent)" }}
                      >
                        {isExpanded ? "▲ Hide details" : "▼ Show details"}
                      </button>
                    )}
                    {isDetail && isExpanded && item.detail && (
                      <div className="pl-4 text-muted text-[10px] mt-1 max-h-32 overflow-y-auto">
                        <ReactMarkdown remarkPlugins={[remarkGfm]}>
                          {item.detail}
                        </ReactMarkdown>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>

      {/* Active conflicts — collapsed by default */}
      {conflicts.length > 0 && (
        <div className="px-4 py-2 border-t border-border bg-surface-1">
          <details>
            <summary
              className="font-display text-xs font-semibold cursor-pointer tracking-wider uppercase"
              style={{ color: "var(--redline)" }}
            >
              Active Conflicts ({conflicts.length})
            </summary>
            <div className="space-y-1 mt-2">
              {conflicts.slice(0, 5).map((c, i) => (
                <div key={`${c.id}-${i}`} className="text-[10px] text-foreground">
                  <span style={{ color: "var(--redline)" }}>{c.conflict_type}</span>
                  {" — "}
                  {c.agents_involved.join(", ")}
                </div>
              ))}
              {conflicts.length > 5 && (
                <div className="text-[9px] text-muted">
                  +{conflicts.length - 5} more conflicts
                </div>
              )}
            </div>
          </details>
        </div>
      )}
    </div>
  );
}
