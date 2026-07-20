"use client";

// Solo Agent vs Agent Society metric comparison.

import {
  METRIC_DEFINITIONS,
  calculateDelta,
  getDeltaIndicator,
  getDeltaColor,
  formatMetricValue,
} from "@/lib/benchmark/metricDefinitions";
import type { BenchmarkScore } from "@/lib/all_types";

interface ComparisonTableProps {
  baseline: BenchmarkScore;
  multiagent: BenchmarkScore;
  /** Label for the left column (default Solo Agent) */
  soloLabel?: string;
  /** Label for the right column (default Agent Society) */
  societyLabel?: string;
}

export default function ComparisonTable({
  baseline,
  multiagent,
  soloLabel = "Solo Agent",
  societyLabel = "Agent Society",
}: ComparisonTableProps) {
  const scoreDelta = multiagent.total_score - baseline.total_score;
  const violDelta = multiagent.violations - baseline.violations;

  return (
    <div className="space-y-3">
      {/* Headline comparison */}
      <div
        className="rounded-lg border px-3 py-2.5 space-y-1.5"
        style={{
          borderColor:
            scoreDelta >= 0
              ? "rgba(76,122,94,0.45)"
              : "rgba(193,67,43,0.4)",
          background:
            scoreDelta >= 0
              ? "rgba(76,122,94,0.08)"
              : "rgba(193,67,43,0.06)",
        }}
      >
        <div className="font-display text-[10px] uppercase tracking-widest text-muted">
          Commission score
        </div>
        <div className="flex items-end justify-between gap-2">
          <div>
            <div className="font-mono text-[11px] text-muted">{soloLabel}</div>
            <div className="font-display text-2xl font-bold tabular-nums">
              {Math.round(baseline.total_score)}
            </div>
          </div>
          <div className="text-muted font-display text-lg pb-1" aria-hidden>
            →
          </div>
          <div className="text-right">
            <div className="font-mono text-[11px] text-muted">{societyLabel}</div>
            <div
              className="font-display text-2xl font-bold tabular-nums"
              style={{ color: "var(--survey-green)" }}
            >
              {Math.round(multiagent.total_score)}
            </div>
          </div>
          <div className="text-right min-w-[3.5rem]">
            <div className="font-mono text-[10px] text-muted">Δ</div>
            <div
              className="font-mono text-sm font-semibold tabular-nums"
              style={{
                color:
                  scoreDelta >= 0 ? "var(--survey-green)" : "var(--redline)",
              }}
            >
              {scoreDelta >= 0 ? "+" : ""}
              {scoreDelta.toFixed(1)}
            </div>
          </div>
        </div>
        <p className="text-[10px] text-muted leading-snug">
          {scoreDelta > 1
            ? "Agent Society produced a higher plan-quality score after shared-jurisdiction negotiation."
            : scoreDelta < -1
              ? "Solo Agent scored higher on this brief — Society still logs conflict resolutions and grounding."
              : "Scores are close; Society still adds transparent conflict resolution and multi-domain rationales."}
          {violDelta !== 0 && (
            <>
              {" "}
              Open constraint flags: {baseline.violations} → {multiagent.violations}.
            </>
          )}
        </p>
      </div>

      {/* Metric table */}
      <div className="space-y-1.5">
        <div className="grid grid-cols-[1fr_auto_auto_auto] gap-x-2 pb-1 border-b border-border">
          <span className="font-display text-[9px] uppercase tracking-widest text-muted">
            Metric
          </span>
          <span
            className="font-mono text-[8px] text-muted text-right w-16 leading-tight"
            title={soloLabel}
          >
            Solo
          </span>
          <span
            className="font-mono text-[8px] text-muted text-right w-16 leading-tight"
            title={societyLabel}
          >
            Society
          </span>
          <span className="font-mono text-[9px] text-muted text-right w-10">Δ</span>
        </div>

        {METRIC_DEFINITIONS.map((def) => {
          const bVal = baseline[def.id];
          const mVal = multiagent[def.id];
          const delta = calculateDelta(bVal, mVal, def);
          const indicator = getDeltaIndicator(delta, def);
          const color = getDeltaColor(delta, def);
          const barPct = Math.min((mVal / def.displayMax) * 100, 100);
          const isGood = def.higherBetter
            ? mVal >= def.displayMax * 0.6
            : mVal <= def.displayMax * 0.4;

          return (
            <div key={def.id} className="space-y-0.5">
              <div className="grid grid-cols-[1fr_auto_auto_auto] gap-x-2 items-center">
                <span
                  className="font-display text-[9px] uppercase tracking-wider truncate"
                  style={{ color: "var(--foreground)" }}
                  title={def.description}
                >
                  {def.label}
                </span>
                <span className="font-mono text-[10px] text-muted text-right w-16 tabular-nums">
                  {formatMetricValue(bVal, def)}
                </span>
                <span
                  className="font-mono text-[10px] text-right w-16 tabular-nums"
                  style={{
                    color: isGood ? "var(--survey-green)" : "var(--accent)",
                  }}
                >
                  {formatMetricValue(mVal, def)}
                </span>
                <span
                  className="font-mono text-[10px] text-right w-10 tabular-nums font-semibold"
                  style={{ color }}
                  title={`${(delta.pct * 100).toFixed(1)}% change`}
                >
                  {indicator}
                </span>
              </div>
              <div className="h-1 bg-surface-2 rounded-full overflow-hidden">
                <div
                  className="h-full rounded-full transition-all duration-300"
                  style={{
                    width: `${barPct}%`,
                    background: isGood
                      ? "var(--survey-green)"
                      : "var(--accent)",
                    opacity: 0.7,
                  }}
                />
              </div>
            </div>
          );
        })}
      </div>

      <p className="text-[9px] text-muted leading-relaxed border-t border-border pt-2">
        <strong className="text-foreground">Solo Agent</strong> drafts the whole
        plan in one pass. <strong className="text-foreground">Agent Society</strong>{" "}
        runs four specialists over the same parcels; conflicts are detected
        geometrically and resolved by negotiation, vote, or weighted mediation.
      </p>
    </div>
  );
}
