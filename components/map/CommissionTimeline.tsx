"use client";

import type { CommissionEventSnap } from "@/lib/results/sessionSnapshot";

interface CommissionTimelineProps {
  events: CommissionEventSnap[];
  livePhase?: string;
  conflictCount?: number;
  round?: number;
}

const KIND_COLOR: Record<string, string> = {
  start: "var(--muted)",
  conflict: "var(--redline)",
  resolution: "var(--survey-green)",
  commit: "var(--accent)",
  note: "var(--muted)",
};

export default function CommissionTimeline({
  events,
  livePhase,
  conflictCount = 0,
  round = 0,
}: CommissionTimelineProps) {
  const shown = events.slice(-8);

  return (
    <div className="rounded-lg border border-border bg-surface-1/90 px-3 py-2 shadow-lg max-w-md w-full">
      <div className="flex items-center justify-between gap-2 mb-1.5">
        <p className="font-display text-[9px] uppercase tracking-widest text-muted">
          Commission timeline
        </p>
        <p className="font-mono text-[9px] text-muted">
          {livePhase ?? (round > 0 ? `Round ${round}` : "…")}
          {conflictCount > 0 ? ` · ${conflictCount} open` : ""}
        </p>
      </div>
      {shown.length === 0 ? (
        <p className="text-[10px] text-muted">
          Waiting for proposals… Use “Simulate agent failure” to demo recovery.
        </p>
      ) : (
        <ol className="flex flex-col gap-1 max-h-28 overflow-y-auto">
          {shown.map((e) => (
            <li key={e.id} className="flex gap-2 text-[10px] leading-snug">
              <span
                className="mt-1 w-1.5 h-1.5 rounded-full shrink-0"
                style={{ background: KIND_COLOR[e.kind] ?? "var(--muted)" }}
              />
              <div className="min-w-0">
                <span className="font-display uppercase tracking-wide text-foreground">
                  {e.title}
                </span>
                {e.detail && (
                  <span className="text-muted"> — {e.detail}</span>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
