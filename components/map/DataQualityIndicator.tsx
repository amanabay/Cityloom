/**
 * Cityloom OSM coverage badge after area ingestion.
 * Levels: limited (&lt;10 features), moderate (&lt;50), good (≥50).
 */

"use client";

type CoverageLevel = "low" | "medium" | "high";

interface DataQualityIndicatorProps {
  visible: boolean;
  featureCount?: number;
  message?: string;
  compact?: boolean;
}

const LEVEL_COPY: Record<CoverageLevel, string> = {
  low: "Limited coverage",
  medium: "Moderate coverage",
  high: "Good coverage",
};

const LEVEL_CLASS: Record<CoverageLevel, string> = {
  low: "text-[color:var(--redline)] border-[color:var(--redline)]/50 bg-[color:var(--redline)]/10",
  medium: "text-foreground border-border bg-surface-2/40",
  high: "text-[color:var(--survey-green)] border-[color:var(--survey-green)]/50 bg-[color:var(--survey-green)]/10",
};

function levelFor(count: number): CoverageLevel {
  if (count < 10) return "low";
  if (count < 50) return "medium";
  return "high";
}

function dotColor(level: CoverageLevel): string {
  if (level === "high") return "var(--survey-green)";
  if (level === "medium") return "var(--foreground)";
  return "var(--redline)";
}

export default function DataQualityIndicator({
  visible,
  featureCount = 0,
  message,
  compact = false,
}: DataQualityIndicatorProps) {
  if (!visible) return null;

  const level = levelFor(featureCount);
  const label = LEVEL_COPY[level];
  const shell = LEVEL_CLASS[level];

  if (compact) {
    return (
      <div
        className={`flex items-center gap-1.5 px-2 py-1 rounded text-[10px] ${shell}`}
      >
        <span
          className="w-1.5 h-1.5 rounded-full"
          style={{ background: dotColor(level) }}
          aria-hidden
        />
        <span>{label}</span>
        {featureCount > 0 && (
          <span className="opacity-60">({featureCount} features)</span>
        )}
      </div>
    );
  }

  return (
    <div className={`px-3 py-2 text-xs rounded-md border ${shell}`}>
      <div className="flex items-center gap-2">
        <span
          className="w-2 h-2 rounded-full"
          style={{ background: dotColor(level) }}
          aria-hidden
        />
        <span className="font-medium">{label}</span>
      </div>
      {message && <p className="mt-1 opacity-70">{message}</p>}
      <p className="mt-0.5 opacity-50 text-[10px]">
        {featureCount} OSM features
      </p>
    </div>
  );
}
