"use client";

// Hover cards for Difference Map — rich for changed, minimal for unchanged.

import type { Parcel } from "@/lib/all_types";
import { estimateConstructionCost } from "@/lib/agent/costEstimator";
import { AGENT_COLORS, Z } from "./constants";

export interface DiffHoverState {
  x: number;
  y: number;
  parcelId: string;
  changed: boolean;
}

interface CommittedRow {
  agent: string;
  parcel_id: string;
  action: string;
  rationale: string;
  proposed_type?: string;
  proposed_height?: number;
  changed: boolean;
  grounding_warning?: boolean;
}

interface DiffHoverCardProps {
  hover: DiffHoverState;
  original: Parcel | undefined;
  committed: CommittedRow | undefined;
  containerWidth?: number;
}

function typeLabel(t: string | undefined): string {
  if (!t) return "?";
  return t.charAt(0).toUpperCase() + t.slice(1);
}

function floors(h: number | undefined): number {
  if (h == null || h <= 0) return 0;
  return Math.max(1, Math.round(h / 3.5));
}

function agentCss(agent: string): string {
  const c = AGENT_COLORS[agent.toLowerCase()];
  if (!c) return "var(--muted)";
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

export default function DiffHoverCard({
  hover,
  original,
  committed,
  containerWidth = 800,
}: DiffHoverCardProps) {
  const left = Math.min(hover.x + 14, containerWidth - 300);
  const top = Math.max(8, hover.y - 12);

  if (!hover.changed || !committed?.changed) {
    return (
      <div
        className="absolute pointer-events-none glass-panel-strong rounded-lg border border-border px-3 py-2 shadow-xl max-w-[220px]"
        style={{ left, top, zIndex: Z.OVERLAY_TOAST }}
      >
        <p className="font-display text-[9px] uppercase tracking-wider text-muted">
          Unchanged
        </p>
        <p className="text-[11px] text-foreground mt-0.5 leading-snug">
          {committed && !committed.changed
            ? "Proposal reconfirmed existing use — no land-use delta."
            : "No change proposed on this parcel."}
        </p>
        {original && (
          <p className="font-mono text-[9px] text-muted mt-1">
            {typeLabel(original.type)} · {original.height}m
          </p>
        )}
      </div>
    );
  }

  const fromType = original?.type ?? "?";
  const toType = committed.proposed_type ?? fromType;
  const fromH = original?.height ?? 0;
  const toH = committed.proposed_height ?? fromH;
  const cost =
    original &&
    estimateConstructionCost(
      original,
      committed.proposed_type ?? original.type,
      committed.proposed_height ?? original.height
    );

  const tags = original?.osm_tags
    ? Object.entries(original.osm_tags)
        .filter(
          ([k]) =>
            !k.startsWith("cityloom_") &&
            ["building", "name", "amenity", "shop", "landuse"].includes(k)
        )
        .slice(0, 4)
    : [];

  return (
    <div
      className="absolute pointer-events-none glass-panel-strong rounded-lg border border-border px-3 py-2.5 shadow-xl w-[280px]"
      style={{
        left,
        top,
        zIndex: Z.OVERLAY_TOAST,
        borderColor: "rgba(76,122,94,0.45)",
      }}
    >
      <p
        className="font-display text-[9px] uppercase tracking-wider"
        style={{ color: "var(--survey-green)" }}
      >
        Transformed
      </p>
      <p className="text-[12px] text-foreground font-medium mt-0.5 leading-snug">
        {typeLabel(fromType)} → {typeLabel(toType)}
      </p>
      <p className="font-mono text-[10px] text-muted mt-0.5">
        {fromH}m ({floors(fromH)}F) → {toH}m ({floors(toH)}F)
      </p>

      <div className="mt-2 pt-2 border-t border-border/70 space-y-1.5">
        <div className="flex items-center gap-1.5 text-[10px]">
          <span className="text-muted">Won by</span>
          <span
            className="font-display uppercase tracking-wider text-[9px] px-1.5 py-0.5 rounded"
            style={{
              color: agentCss(committed.agent),
              background: `${agentCss(committed.agent)}22`,
            }}
          >
            {committed.agent}
          </span>
          {committed.grounding_warning ? (
            <span className="text-[9px]" style={{ color: "var(--accent)" }}>
              ⚠ grounding
            </span>
          ) : (
            <span className="text-[9px] text-muted">grounded</span>
          )}
        </div>

        {cost && (
          <div className="text-[10px]">
            <span className="text-muted">Cost </span>
            <span className="font-mono text-foreground">
              ${cost.totalCost.toLocaleString()}
            </span>
            <p className="font-mono text-[8px] text-muted mt-0.5 leading-snug">
              {cost.formula}
            </p>
          </div>
        )}

        {tags.length > 0 && (
          <div className="font-mono text-[8px] text-muted space-y-0.5">
            {tags.map(([k, v]) => (
              <div key={k}>
                <span className="opacity-70">{k}=</span>
                {v}
              </div>
            ))}
          </div>
        )}

        {committed.rationale && (
          <p className="text-[9px] text-muted leading-snug line-clamp-3 italic">
            “{committed.rationale.slice(0, 160)}
            {committed.rationale.length > 160 ? "…" : ""}”
          </p>
        )}
      </div>
    </div>
  );
}
