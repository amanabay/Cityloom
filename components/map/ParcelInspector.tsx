"use client";

// ParcelInspector — shows per-parcel negotiation history when a parcel
// is clicked on the map.
//
// Displays: original OSM type/height, all proposals on this parcel (agent,
// action, rationale, grounding), conflicts that involved this parcel, which
// agent won and why, and the final committed state.
//
// All data comes from props already held in MapRenderer state — no new API
// calls or stores needed.

import type { Parcel } from "@/lib/all_types";
import type { ProposalWithParcel } from "./useNegotiationSession";

interface CommittedProposal {
  agent: string;
  parcel_id: string;
  action: string;
  rationale: string;
  proposed_type?: string;
  proposed_height?: number;
  changed: boolean;
}

interface LiveConflict {
  id: string;
  parcel_id: string;
  agents_involved: string[];
  conflict_type: string;
  round: number;
  tension_narration?: string;
}

interface ResolvedConflict {
  conflict_id: string;
  winner: string;
  method: string;
  rejection_narration?: string;
}

interface ParcelInspectorProps {
  parcel: Parcel | null;
  originalParcel: Parcel | null; // pre-negotiation state (from sseParcelsById)
  allProposals: ProposalWithParcel[];
  conflicts: LiveConflict[];
  resolvedByConflict: Record<string, string>;
  committedProposals: CommittedProposal[];
  onClose: () => void;
}

const AGENT_COLORS: Record<string, string> = {
  zoning:         "rgb(196,138,58)",
  transportation: "rgb(110,144,176)",
  sustainability: "rgb(76,122,94)",
  economic:       "rgb(178,106,110)",
  coordinator:    "rgb(58,96,136)",
  baseline:       "var(--muted)",
};

function agentColor(agent: string): string {
  return AGENT_COLORS[agent.toLowerCase()] ?? "var(--muted)";
}

function conflictTypeLabel(type: string): string {
  const labels: Record<string, string> = {
    same_parcel:          "Same-parcel claim",
    budget_overrun:       "Budget overrun",
    green_space_violation:"Green-space violation",
    height_violation:     "Height limit exceeded",
    broken_connectivity:  "Broken connectivity",
  };
  return labels[type] ?? type;
}

export default function ParcelInspector({
  parcel,
  originalParcel,
  allProposals,
  conflicts,
  resolvedByConflict,
  committedProposals,
  onClose,
}: ParcelInspectorProps) {
  if (!parcel) return null;

  const parcelProposals = allProposals.filter((p) => p.parcel.id === parcel.id);
  const parcelConflicts = conflicts.filter((c) => c.parcel_id === parcel.id);
  const committed = committedProposals.find((p) => p.parcel_id === parcel.id);
  const original = originalParcel;

  const typeChanged = committed?.changed;

  return (
    <div
      className="w-[min(22rem,calc(100vw-2rem))] max-h-[min(70vh,32rem)] overflow-y-auto flex flex-col rounded-xl border border-border shadow-2xl backdrop-blur-md"
      style={{ background: "var(--surface-1)" }}
    >
      {/* Header */}
      <div className="px-4 py-3 border-b border-border flex items-start justify-between gap-2 sticky top-0 z-10"
        style={{ background: "var(--surface-1)" }}
      >
        <div className="min-w-0">
          <h2 className="font-display text-base font-bold tracking-wider uppercase text-foreground truncate">
            Parcel detail
          </h2>
          <p className="font-mono text-[9px] text-muted truncate mt-0.5">{parcel.id}</p>
        </div>
        <button
          onClick={onClose}
          className="text-muted hover:text-foreground text-lg leading-none mt-0.5 rounded px-1"
          aria-label="Close parcel inspector"
        >
          ×
        </button>
      </div>

      <div className="px-4 py-3 space-y-4 text-xs flex-1">

        {/* ── Original state ── */}
        <section>
          <h3 className="font-display text-[9px] uppercase tracking-widest text-muted mb-2">
            Original (OSM)
          </h3>
          <div className="grid grid-cols-2 gap-1.5">
            <Tile label="Type" value={original?.type ?? parcel.type} />
            <Tile label="Height" value={`${original?.height ?? parcel.height}m`} />
          </div>
          {(original?.classification_inferred || parcel.classification_inferred) && (
            <p className="text-[9px] mt-1.5" style={{ color: "var(--accent)" }}>
              Classification:{" "}
              {original?.classification_source ??
                parcel.classification_source ??
                "inferred"}{" "}
              (lower confidence)
            </p>
          )}
          {original?.osm_tags && Object.keys(original.osm_tags).length > 0 && (
            <details className="mt-2">
              <summary className="font-mono text-[9px] text-muted cursor-pointer hover:text-foreground">
                OSM tags ({Object.keys(original.osm_tags).length})
              </summary>
              <div className="mt-1 space-y-0.5">
                {Object.entries(original.osm_tags).slice(0, 8).map(([k, v]) => (
                  <div key={k} className="flex gap-1 font-mono text-[9px]">
                    <span className="text-muted shrink-0">{k}:</span>
                    <span className="text-foreground truncate">{v}</span>
                  </div>
                ))}
              </div>
            </details>
          )}
        </section>

        {/* ── Proposals on this parcel ── */}
        {parcelProposals.length > 0 && (
          <section>
            <h3 className="font-display text-[9px] uppercase tracking-widest text-muted mb-2">
              Proposals ({parcelProposals.length})
            </h3>
            <div className="space-y-2">
              {parcelProposals.map((p, i) => (
                <div
                  key={i}
                  className="rounded border border-border bg-surface-2/60 px-2.5 py-2 space-y-1"
                >
                  <div className="flex items-center gap-1.5">
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ background: agentColor(p.agent) }}
                    />
                    <span
                      className="font-display text-[10px] uppercase tracking-wider"
                      style={{ color: agentColor(p.agent) }}
                    >
                      {p.agent}
                    </span>
                  </div>
                  <p className="text-[10px] text-foreground leading-snug">{p.rationale}</p>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* ── Conflicts ── */}
        {parcelConflicts.length > 0 && (
          <section>
            <h3
              className="font-display text-[9px] uppercase tracking-widest mb-2"
              style={{ color: "var(--redline)" }}
            >
              Conflicts ({parcelConflicts.length})
            </h3>
            <div className="space-y-2">
              {parcelConflicts.map((c) => {
                const winner = resolvedByConflict[c.id];
                return (
                  <div
                    key={c.id}
                    className="rounded border px-2.5 py-2 space-y-1"
                    style={{
                      borderColor: winner ? "rgba(76,122,94,0.5)" : "rgba(193,67,43,0.5)",
                      background: winner ? "rgba(76,122,94,0.08)" : "rgba(193,67,43,0.08)",
                    }}
                  >
                    <div className="flex items-center justify-between">
                      <span
                        className="font-display text-[9px] uppercase tracking-wider"
                        style={{ color: winner ? "var(--survey-green)" : "var(--redline)" }}
                      >
                        {conflictTypeLabel(c.conflict_type)}
                      </span>
                      {winner && (
                        <span
                          className="font-display text-[9px] uppercase tracking-wider"
                          style={{ color: "var(--survey-green)" }}
                        >
                          → {winner}
                        </span>
                      )}
                    </div>
                    {c.tension_narration && (
                      <p className="text-[10px] text-foreground italic leading-snug">
                        "{c.tension_narration}"
                      </p>
                    )}
                    <div className="flex flex-wrap gap-1 mt-1">
                      {[...new Set(c.agents_involved)].map((a) => (
                        <span
                          key={a}
                          className="font-mono text-[8px] px-1.5 py-0.5 rounded"
                          style={{
                            background: `${agentColor(a)}22`,
                            color: agentColor(a),
                          }}
                        >
                          {a}
                        </span>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* ── Committed state ── */}
        {committed && (
          <section>
            <h3
              className="font-display text-[9px] uppercase tracking-widest mb-2"
              style={{ color: typeChanged ? "var(--survey-green)" : "var(--muted)" }}
            >
              Committed {typeChanged ? "— changed" : "— reconfirmed"}
            </h3>
            <div className="grid grid-cols-2 gap-1.5 mb-2">
              <Tile
                label="Type"
                value={committed.proposed_type ?? parcel.type}
                highlight={typeChanged}
              />
              <Tile
                label="Height"
                value={`${committed.proposed_height ?? parcel.height}m`}
                highlight={typeChanged}
              />
            </div>
            {parcel.classification_inferred && (
              <p className="text-[9px] mb-2" style={{ color: "var(--accent)" }}>
                Land use inferred ({parcel.classification_source ?? "poi/landuse"})
                — not a direct building=* tag
              </p>
            )}
            <div
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded border"
              style={{
                borderColor: `${agentColor(committed.agent)}44`,
                background: `${agentColor(committed.agent)}11`,
              }}
            >
              <span
                className="w-2 h-2 rounded-full shrink-0"
                style={{ background: agentColor(committed.agent) }}
              />
              <span className="font-display text-[9px] uppercase tracking-wider"
                style={{ color: agentColor(committed.agent) }}>
                {committed.agent}
              </span>
              <span className="font-mono text-[9px] text-muted ml-1">{committed.action}</span>
            </div>
            {committed.rationale && (
              <p className="text-[10px] text-muted leading-snug mt-2 italic">
                {committed.rationale.slice(0, 180)}{committed.rationale.length > 180 ? "…" : ""}
              </p>
            )}
          </section>
        )}

        {parcelProposals.length === 0 && parcelConflicts.length === 0 && !committed && (
          <p className="text-muted text-[10px]">No negotiation activity on this parcel.</p>
        )}
      </div>
    </div>
  );
}

function Tile({
  label,
  value,
  highlight,
}: {
  label: string;
  value: string;
  highlight?: boolean;
}) {
  return (
    <div className="bg-surface-2/60 rounded px-2.5 py-2 border border-border">
      <div className="font-display text-[8px] uppercase tracking-widest text-muted">{label}</div>
      <div
        className="font-mono text-sm font-semibold mt-0.5"
        style={{ color: highlight ? "var(--survey-green)" : "var(--foreground)" }}
      >
        {value}
      </div>
    </div>
  );
}
