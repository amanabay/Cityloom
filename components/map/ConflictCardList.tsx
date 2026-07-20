"use client";

import type { Conflict } from "@/lib/all_types";
import { AGENT_COLORS } from "./constants";

interface ConflictCardListProps {
  conflicts: Conflict[];
}

function agentColor(name: string): string {
  const c = AGENT_COLORS[name.toLowerCase()] ?? [160, 160, 160, 220];
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

export default function ConflictCardList({ conflicts }: ConflictCardListProps) {
  if (conflicts.length === 0) return null;

  return (
    <div className="rounded-lg border border-border bg-surface-1/90 px-3 py-2 shadow-lg max-w-md w-full space-y-2">
      <p className="font-display text-[9px] uppercase tracking-widest text-muted">
        Open disagreements · {conflicts.length}
      </p>
      {conflicts.slice(0, 4).map((c) => (
        <div
          key={c.id}
          className="rounded-md border border-border/80 bg-surface-2/40 px-2 py-1.5"
        >
          <div className="flex flex-wrap items-center gap-1.5 mb-0.5">
            {c.agents_involved.map((a) => (
              <span
                key={a}
                className="font-display text-[9px] uppercase tracking-wider"
                style={{ color: agentColor(a) }}
              >
                {a}
              </span>
            ))}
            <span className="text-[9px] text-muted font-mono">
              · {c.conflict_type.replace(/_/g, " ")}
            </span>
          </div>
          <p className="text-[11px] text-foreground leading-snug line-clamp-2">
            {c.tension_narration?.trim() ||
              `Competing proposals on parcel ${c.parcel_id.slice(0, 16)}…`}
          </p>
        </div>
      ))}
      {conflicts.length > 4 && (
        <p className="text-[9px] text-muted">
          +{conflicts.length - 4} more on the map
        </p>
      )}
    </div>
  );
}
