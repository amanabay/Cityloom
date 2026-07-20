"use client";

// Completion overlay shown when the negotiation pipeline finishes.
// Displays the final score, proposals committed, citizen support breakdown,
// and a clear "done" visual state so the user knows the agents reached a
// decision.
//
// Grade bands were previously green / emerald / amber / red — three of
// those four are indistinguishable shades of green. Now three bands mapped
// to the semantic tokens: survey-green → amber accent → redline.

import { useState, useCallback } from "react";

interface CompletionOverlayProps {
  score: {
    total_score: number;
    violations: number;
    green_pct: number;
    budget_used: number;
    diversity_index: number;
    coverage_score: number;
    street_connectivity: number;
    building_density: number;
  } | null;
  proposals: number;
  citizenSupport: number;
  citizenTotal: number;
  citizenOppose: number;
  report: string | null;
  onClose: () => void;
  onViewReport: () => void;
  onNewAnalysis: () => void;
}

interface GradeStyle {
  label: string;
  /** foreground / accent color for score + label */
  color: string;
  /** small tinted background for the badge pill */
  badgeBg: string;
  /** border color for the badge and the outer card */
  border: string;
}

// Three bands, not four. Excellent / Good collapse into "Excellent" on
// survey-green; "Fair" stays on amber; "Needs Work" moves to redline.
function scoreGrade(score: number): GradeStyle {
  if (score >= 65) {
    return {
      label: "Excellent",
      color: "var(--survey-green)",
      badgeBg: "rgba(76, 122, 94, 0.18)",
      border: "rgba(76, 122, 94, 0.65)",
    };
  }
  if (score >= 40) {
    return {
      label: "Fair",
      color: "var(--accent)",
      badgeBg: "rgba(214, 162, 76, 0.16)",
      border: "rgba(214, 162, 76, 0.6)",
    };
  }
  return {
    label: "Needs Work",
    color: "var(--redline)",
    badgeBg: "rgba(193, 67, 43, 0.16)",
    border: "rgba(193, 67, 43, 0.6)",
  };
}

export default function CompletionOverlay({
  score,
  proposals,
  citizenSupport,
  citizenTotal,
  citizenOppose,
  report,
  onClose,
  onViewReport,
  onNewAnalysis,
}: CompletionOverlayProps) {
  const [exiting, setExiting] = useState(false);

  const grade = score ? scoreGrade(score.total_score) : null;
  const cardBorder = grade?.border ?? "var(--border)";

  const handleExit = useCallback(
    (action: () => void) => {
      if (exiting) return;
      setExiting(true);
      setTimeout(() => {
        action();
      }, 200);
    },
    [exiting]
  );

  return (
    <div
      className={`absolute inset-0 z-30 flex items-center justify-center transition-all duration-200 ${
        exiting ? "bg-black/0 backdrop-blur-0" : "bg-black/60 backdrop-blur-sm"
      }`}
    >
      <div
        className={`w-full max-w-lg mx-4 bg-surface-1 border rounded-xl shadow-2xl overflow-hidden transition-all duration-200 ${
          exiting ? "scale-95 opacity-0" : "scale-100 opacity-100"
        }`}
        style={{ borderColor: cardBorder }}
      >
        {/* Header — always survey-green (the process finished successfully,
            regardless of the plan's grade) */}
        <div
          className="px-6 py-5 border-b"
          style={{
            borderColor: "rgba(76, 122, 94, 0.5)",
            background: "rgba(76, 122, 94, 0.14)",
          }}
        >
          <div className="flex items-center gap-3">
            <div
              className="h-10 w-10 rounded-full flex items-center justify-center text-foreground text-lg font-semibold"
              style={{ background: "var(--survey-green)" }}
            >
              ✓
            </div>
            <div>
              <h2
                className="font-display text-xl font-bold tracking-wider uppercase"
                style={{ color: "var(--survey-green)" }}
              >
                Analysis Complete
              </h2>
              <p className="text-xs text-muted mt-0.5">
                The agents have reached a decision on the urban plan
              </p>
            </div>
          </div>
        </div>

        {/* Score hero */}
        {score && grade && (
          <div className="px-6 py-4 border-b border-border">
            <div className="flex items-end gap-4">
              <div className="flex flex-col">
                <span className="font-display text-[10px] text-muted uppercase tracking-widest">
                  Plan Score
                </span>
                <span
                  className="font-display text-5xl font-bold leading-none"
                  style={{ color: grade.color }}
                >
                  {score.total_score.toFixed(0)}
                </span>
              </div>
              <div className="pb-1">
                <span
                  className="font-display text-sm font-semibold px-2 py-0.5 rounded border tracking-wider uppercase"
                  style={{
                    color: grade.color,
                    background: grade.badgeBg,
                    borderColor: grade.border,
                  }}
                >
                  {grade.label}
                </span>
              </div>
            </div>
          </div>
        )}

        {/* Metrics grid */}
        <div className="px-6 py-4 border-b border-border">
          <div className="grid grid-cols-2 gap-3">
            <MetricTile label="Proposals" value={proposals.toString()} sub="committed" />
            <MetricTile
              label="Citizen Support"
              value={`${citizenTotal > 0 ? Math.round((citizenSupport / citizenTotal) * 100) : 0}%`}
              sub={`${citizenSupport} support · ${citizenOppose} oppose`}
              highlight={citizenSupport > citizenOppose}
            />
            {score && (
              <>
                <MetricTile label="Green Space" value={`${score.green_pct.toFixed(0)}%`} sub="coverage" />
                <MetricTile label="Budget Used" value={`$${(score.budget_used / 1_000_000).toFixed(0)}M`} sub="of $1,000M" />
                <MetricTile label="Connectivity" value={score.street_connectivity.toFixed(1)} sub="street score" />
                <MetricTile label="Diversity" value={score.diversity_index.toFixed(2)} sub="land use mix" />
              </>
            )}
          </div>
        </div>

        {/* Actions */}
        <div className="px-6 py-4 flex items-center gap-3">
          {report && (
            <button
              onClick={() => handleExit(onViewReport)}
              className="flex-1 px-4 py-2.5 text-sm font-medium rounded-lg transition-colors text-foreground"
              style={{ background: "var(--survey-green)" }}
            >
              View Full Report
            </button>
          )}
          <button
            onClick={() => handleExit(onNewAnalysis)}
            className="flex-1 px-4 py-2.5 text-sm font-medium bg-surface-2 hover:bg-surface-3 text-foreground rounded-lg border border-border transition-colors"
          >
            New Analysis
          </button>
          <button
            onClick={() => handleExit(onClose)}
            className="px-3 py-2.5 text-sm text-muted hover:text-foreground transition-colors rounded"
          >
            Dismiss
          </button>
        </div>
      </div>
    </div>
  );
}

function MetricTile({
  label,
  value,
  sub,
  highlight,
}: {
  label: string;
  value: string;
  sub: string;
  highlight?: boolean;
}) {
  return (
    <div className="bg-surface-2/60 rounded-lg px-3 py-2 border border-border">
      <div className="font-display text-[10px] text-muted uppercase tracking-widest">{label}</div>
      <div
        className="font-mono text-lg font-semibold"
        style={{ color: highlight ? "var(--survey-green)" : "var(--foreground)" }}
      >
        {value}
      </div>
      <div className="text-[10px] text-muted">{sub}</div>
    </div>
  );
}
