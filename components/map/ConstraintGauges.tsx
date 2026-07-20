"use client";

import type { Constraints } from "@/lib/all_types";

interface ConstraintGaugesProps {
  constraints: Constraints;
  greenPct: number;
}

function Bar({
  label,
  used,
  cap,
  unit,
  higherIsSafer,
}: {
  label: string;
  used: number;
  cap: number;
  unit: string;
  /** When true, being at/above cap is good (green space min) */
  higherIsSafer?: boolean;
}) {
  const ratio = cap > 0 ? used / cap : 0;
  const pct = Math.min(150, Math.max(0, ratio * 100));
  const over = higherIsSafer ? used < cap : used > cap;
  const color = over
    ? "var(--redline)"
    : ratio > 0.85 && !higherIsSafer
      ? "var(--accent)"
      : "var(--survey-green)";

  return (
    <div className="min-w-0">
      <div className="flex justify-between text-[9px] font-display uppercase tracking-wider text-muted mb-0.5 gap-2">
        <span className="truncate">{label}</span>
        <span
          className="font-mono normal-case tracking-normal shrink-0"
          style={{ color: over ? "var(--redline)" : undefined }}
        >
          {used.toFixed(used >= 100 ? 0 : 1)}
          {unit}/{cap.toFixed(cap >= 100 ? 0 : 1)}
          {unit}
          {over ? (higherIsSafer ? " · low" : " · over") : ""}
        </span>
      </div>
      <div className="h-1.5 rounded-full bg-surface-3 overflow-hidden">
        <div
          className="h-full rounded-full transition-all duration-300"
          style={{ width: `${Math.min(100, pct)}%`, background: color }}
        />
      </div>
    </div>
  );
}

export default function ConstraintGauges({
  constraints,
  greenPct,
}: ConstraintGaugesProps) {
  return (
    <div className="rounded-lg border border-border bg-surface-1/90 px-3 py-2 shadow-lg space-y-2 w-full max-w-xs">
      <p className="font-display text-[9px] uppercase tracking-widest text-muted">
        Live constraints
      </p>
      <Bar
        label="Budget"
        used={constraints.budget_spent / 1e6}
        cap={constraints.budget_cap / 1e6}
        unit="M"
      />
      <Bar
        label="Green vs min"
        used={greenPct}
        cap={constraints.green_space_min_pct}
        unit="%"
        higherIsSafer
      />
      <div className="text-[9px] text-muted font-mono">
        Max height {constraints.max_height}m · target {constraints.target_density}
      </div>
    </div>
  );
}
