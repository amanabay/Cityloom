"use client";

import { Z, AGENT_COLORS } from "./constants";

// ── Agent color legend — shown when proposals are active ─────────────────
const AGENTS_FOR_LEGEND = [
  "zoning",
  "transportation",
  "sustainability",
  "economic",
  "coordinator",
] as const;

// Cityloom agent labels — civic-permit language instead of generic titles.
const LEGEND_LABELS: Record<string, string> = {
  zoning: "Codes",
  transportation: "Transit",
  // Color is Okabe-Ito blue (not survey-green — green reserved for "resolved")
  sustainability: "Ecology",
  economic: "Markets",
  coordinator: "Chair",
};

export default function AgentColorLegend() {
  return (
    <div
      className="absolute top-20 right-4 pointer-events-none"
      style={{ zIndex: Z.OVERLAY_MODAL }}
    >
      <div className="bg-surface-1/85 border border-border rounded-lg px-3 py-2 text-[10px] max-w-[11rem]">
        <div className="font-display text-muted uppercase tracking-widest mb-1.5 text-[9px]">
          Commission roles
        </div>
        <div className="flex flex-col gap-1.5">
          {AGENTS_FOR_LEGEND.map((agent) => {
            const color = AGENT_COLORS[agent];
            if (!color) return null;
            return (
              <div key={agent} className="flex items-start gap-2">
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0 mt-0.5"
                  style={{
                    backgroundColor: `rgb(${color[0]}, ${color[1]}, ${color[2]})`,
                  }}
                />
                <div className="min-w-0">
                  <div className="font-display text-foreground tracking-wide leading-none uppercase text-[10px]">
                    {LEGEND_LABELS[agent] ?? agent}
                  </div>
                  <div className="font-mono text-[8px] text-muted mt-0.5 capitalize">
                    {agent}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
        <p className="text-[8px] text-muted mt-2 leading-snug pointer-events-none">
          Hover a colored parcel in Agents lens for the winning agent name and rationale.
        </p>
      </div>
    </div>
  );
}
