"use client";

// Persistent HUD: "{n} of {total} parcels transformed" after commit.
// Uses server `changed` flags only — no new geometry math.

import { Z } from "./constants";

interface TransformedParcelsHudProps {
  changed: number;
  total: number;
}

export default function TransformedParcelsHud({
  changed,
  total,
}: TransformedParcelsHudProps) {
  if (total <= 0) return null;
  const pct = Math.round((changed / total) * 100);

  return (
    <div className="pointer-events-none" style={{ zIndex: Z.OVERLAY_LEGEND }}>
      <div
        className="rounded-md border bg-surface-1/90 px-3 py-1.5 shadow-lg backdrop-blur-sm flex items-center gap-2"
        style={{ borderColor: "rgba(76, 122, 94, 0.55)" }}
      >
        <span
          className="inline-block w-2 h-2 rounded-sm shrink-0"
          style={{ background: "var(--survey-green)" }}
        />
        <span className="font-mono text-[11px] text-foreground tabular-nums">
          <span style={{ color: "var(--survey-green)" }}>{changed}</span>
          <span className="text-muted"> of </span>
          <span>{total}</span>
          <span className="text-muted"> parcels transformed</span>
          <span className="text-muted ml-1.5">({pct}%)</span>
        </span>
      </div>
    </div>
  );
}
