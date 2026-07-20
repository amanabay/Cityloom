"use client";

// Persistent legend for Difference Map lens — land-use colors, unchanged
// treatment, and transformed-parcel counter in one place.

import { PARCEL_COLORS_VIVID, Z } from "./constants";

const TYPE_LABELS: Record<string, string> = {
  residential: "Homes",
  commercial: "Shops / work",
  park: "Parks",
  road: "Streets",
  civic: "Civic",
  empty: "Open",
};

interface DiffMapLegendProps {
  changed: number;
  total: number;
}

export default function DiffMapLegend({ changed, total }: DiffMapLegendProps) {
  const pct = total > 0 ? Math.round((changed / total) * 100) : 0;
  const types = Object.keys(TYPE_LABELS);

  return (
    <div
      className="pointer-events-auto glass-panel rounded-xl border border-border shadow-xl max-w-[200px] overflow-hidden"
      style={{ zIndex: Z.OVERLAY_LEGEND }}
    >
      <div className="px-3 py-2 border-b border-border">
        <p className="font-display text-[9px] uppercase tracking-widest text-muted">
          Difference map
        </p>
        <p className="font-mono text-[11px] text-foreground mt-0.5 tabular-nums">
          <span style={{ color: "var(--survey-green)" }}>{changed}</span>
          <span className="text-muted"> of </span>
          {total}
          <span className="text-muted"> transformed</span>
          <span className="text-muted ml-1">({pct}%)</span>
        </p>
      </div>

      <ul className="px-2.5 py-2 space-y-1">
        {types.map((t) => {
          const c = PARCEL_COLORS_VIVID[t] ?? [120, 120, 120, 200];
          return (
            <li key={t} className="flex items-center gap-2 text-[10px]">
              <span
                className="w-3 h-3 rounded-sm shrink-0 border border-white/15"
                style={{
                  background: `rgba(${c[0]},${c[1]},${c[2]},0.95)`,
                }}
              />
              <span className="text-foreground">{TYPE_LABELS[t]}</span>
            </li>
          );
        })}
        <li className="flex items-center gap-2 text-[10px] pt-1 border-t border-border/60 mt-1">
          <span
            className="w-3 h-3 rounded-sm shrink-0 border border-white/20"
            style={{
              background: "rgba(120,140,160,0.55)",
            }}
          />
          <span className="text-muted">Unchanged (still shown)</span>
        </li>
        <li className="flex items-center gap-2 text-[10px]">
          <span
            className="w-3 h-3 rounded-sm shrink-0 border-2"
            style={{
              borderColor: "var(--survey-green)",
              background: "rgba(50,200,120,0.5)",
            }}
          />
          <span className="text-muted">Changed (lift + green edge)</span>
        </li>
      </ul>
    </div>
  );
}
