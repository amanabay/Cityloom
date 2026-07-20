"use client";

import type { SiteBrief } from "@/lib/geo/siteBrief";
import { Z } from "./constants";

interface SiteBriefHudProps {
  brief: SiteBrief;
  onDismiss?: () => void;
}

const confColor = {
  high: "var(--survey-green)",
  medium: "var(--accent)",
  low: "var(--redline)",
} as const;

export default function SiteBriefHud({ brief, onDismiss }: SiteBriefHudProps) {
  return (
    <div
      className="absolute bottom-24 left-1/2 -translate-x-1/2 w-full max-w-xl px-3 pointer-events-auto"
      style={{ zIndex: Z.OVERLAY_TOAST }}
    >
      <div className="rounded-xl border border-border bg-surface-1/95 shadow-xl px-3 py-2.5">
        <div className="flex items-start justify-between gap-2 mb-2">
          <div className="min-w-0">
            <p className="font-display text-[10px] uppercase tracking-widest text-muted">
              Site brief · grounded OSM metrics
            </p>
            <p className="text-[11px] text-foreground leading-snug mt-0.5 line-clamp-3">
              {brief.plainSummary}
            </p>
            {brief.baselineScore && (
              <p className="font-mono text-[10px] text-muted mt-1">
                Pre-commission score{" "}
                <span className="text-foreground">
                  {Math.round(brief.baselineScore.total_score)}
                </span>{" "}
                (same formulas as final plan score)
              </p>
            )}
          </div>
          {onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              className="text-muted hover:text-foreground text-xs px-1 shrink-0"
              aria-label="Dismiss site brief"
            >
              ✕
            </button>
          )}
        </div>
        {brief.weakCoverage && (
          <p
            className="text-[10px] mb-2 px-2 py-1 rounded border"
            style={{
              borderColor: "rgba(214,162,76,0.5)",
              color: "var(--accent)",
              background: "rgba(214,162,76,0.1)",
            }}
          >
            Sparse map coverage — commission can still run; treat metrics as
            indicative.
          </p>
        )}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
          {brief.chips.map((c) => (
            <div
              key={c.id}
              className="rounded-lg border border-border bg-surface-2/50 px-2 py-1.5"
              title={`${c.hint}\nSource: ${c.source}`}
            >
              <div className="flex items-center gap-1">
                <span
                  className="w-1.5 h-1.5 rounded-full shrink-0"
                  style={{ background: confColor[c.confidence] }}
                />
                <span className="text-[9px] uppercase tracking-wider text-muted font-display truncate">
                  {c.label}
                </span>
              </div>
              <div className="font-mono text-sm text-foreground">{c.value}</div>
              <div className="text-[8px] text-muted truncate">{c.source}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
