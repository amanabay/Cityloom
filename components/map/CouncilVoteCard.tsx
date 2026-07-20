"use client";

// Stretch B — Council Vote card. Shown when the server pauses final-round
// multi-candidate conflicts for a human pick.

import { useMemo, useState } from "react";
import { AGENT_COLORS, Z } from "./constants";

export interface CouncilCandidate {
  agent: string;
  action: string;
  proposed_type?: string;
  proposed_height?: number;
  budget_impact: number;
  rationale: string;
  grounding_warning?: boolean;
}

export interface CouncilVoteRequest {
  conflict_id: string;
  parcel_id: string;
  conflict_type: string;
  round: number;
  tension_narration?: string;
  candidates: CouncilCandidate[];
  timeout_sec: number;
}

interface CouncilVoteCardProps {
  vote: CouncilVoteRequest;
  sessionId: string;
  onResolved: () => void;
}

function agentRgb(agent: string): string {
  const c = AGENT_COLORS[agent.toLowerCase()] ?? [160, 160, 160, 220];
  return `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
}

export default function CouncilVoteCard({
  vote,
  sessionId,
  onResolved,
}: CouncilVoteCardProps) {
  const [submitting, setSubmitting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // One card per agent (last proposal wins if an agent appears twice).
  // React keys must stay unique even if the SSE payload still has duplicates.
  const uniqueCandidates = useMemo(() => {
    const byAgent = new Map<string, CouncilCandidate>();
    for (const c of vote.candidates) {
      byAgent.set(c.agent, c);
    }
    return [...byAgent.values()];
  }, [vote.candidates]);

  const submit = async (winner: string) => {
    setSubmitting(winner);
    setError(null);
    try {
      const res = await fetch(`/api/cityloom/${sessionId}/council-vote`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          conflict_id: vote.conflict_id,
          winner,
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || `HTTP ${res.status}`);
      }
      onResolved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Vote failed");
      setSubmitting(null);
    }
  };

  return (
    <div
      className="absolute left-1/2 -translate-x-1/2 top-20 w-full max-w-lg px-4 pointer-events-auto"
      style={{ zIndex: Z.OVERLAY_DIALOG }}
    >
      <div
        className="glass-panel-strong rounded-xl border-2 shadow-2xl p-4"
        style={{ borderColor: "var(--accent)" }}
      >
        <div className="flex items-start justify-between gap-2 mb-2">
          <div>
            <h3 className="font-display text-sm uppercase tracking-widest text-foreground">
              Your vote decides this parcel
            </h3>
            <p className="text-[10px] text-muted mt-0.5">
              Council tie-break · Round {vote.round} ·{" "}
              {vote.conflict_type.replace(/_/g, " ")} ·{" "}
              <span className="font-mono">{vote.parcel_id.slice(0, 24)}</span>
            </p>
          </div>
          <span
            className="text-[9px] font-display uppercase tracking-wider px-2 py-1 rounded"
            style={{ background: "rgba(214,162,76,0.2)", color: "var(--accent)" }}
          >
            {vote.timeout_sec}s
          </span>
        </div>

        {vote.tension_narration && (
          <p className="text-[11px] text-foreground leading-snug mb-3 border-l-2 pl-2"
            style={{ borderColor: "var(--accent)" }}
          >
            {vote.tension_narration}
          </p>
        )}

        <div className="space-y-2 max-h-64 overflow-y-auto">
          {uniqueCandidates.map((c, i) => (
            <button
              key={`${c.agent}-${c.action}-${i}`}
              disabled={!!submitting}
              onClick={() => submit(c.agent)}
              className="w-full text-left rounded-md border border-border bg-surface-2 hover:bg-surface-3 p-3 transition-colors disabled:opacity-50"
            >
              <div className="flex items-center gap-2 mb-1">
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ background: agentRgb(c.agent) }}
                />
                <span className="font-display text-[11px] uppercase tracking-wider"
                  style={{ color: agentRgb(c.agent) }}
                >
                  {c.agent}
                </span>
                {c.grounding_warning && (
                  <span className="text-[9px] text-muted">⚠ grounding</span>
                )}
                {submitting === c.agent && (
                  <span className="text-[9px] text-muted ml-auto">Submitting…</span>
                )}
              </div>
              <div className="text-[10px] text-muted">
                {c.action}
                {c.proposed_type ? ` → ${c.proposed_type}` : ""}
                {c.proposed_height != null ? ` · ${c.proposed_height}m` : ""}
                {` · $${(c.budget_impact / 1000).toFixed(0)}K`}
              </div>
              <p className="text-[10px] text-foreground mt-1 line-clamp-2 leading-snug">
                {c.rationale}
              </p>
            </button>
          ))}
        </div>

        {error && (
          <p className="text-[10px] mt-2" style={{ color: "var(--redline)" }}>
            {error}
          </p>
        )}

        <p className="text-[9px] text-muted mt-3">
          Pick the proposal that should win on the map. Logged as a human
          council vote. If time expires, the Coordinator auto-mediates.
        </p>
      </div>
    </div>
  );
}
