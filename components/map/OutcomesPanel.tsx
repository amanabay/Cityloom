"use client";

// Plain-language plan outcomes for the right dock (post-commit).

import {
  buildScoreStory,
  type ImpactSummary,
} from "@/lib/benchmark/impactSummary";
import type { CommissionEventSnap } from "@/lib/results/sessionSnapshot";
import type { CitizenCritiqueRow } from "@/lib/negotiationUiStore";
import Link from "next/link";
import { markExpectMapRestore } from "@/lib/results/liveSessionPersist";
import EvidencePanel from "./EvidencePanel";

interface OutcomesPanelProps {
  sessionId: string | null;
  impact: ImpactSummary | null;
  commissionStory: CommissionEventSnap[];
  areaName?: string;
  onDownloadPdf?: () => void;
  groundingClean?: number;
  groundingWarned?: number;
  recentTools?: string[];
  citizenCritiques?: CitizenCritiqueRow[];
}

function deltaBadge(direction: string, higherBetter: boolean) {
  if (direction === "flat")
    return (
      <span className="font-mono text-[10px] text-muted">similar</span>
    );
  const good =
    (direction === "up" && higherBetter) ||
    (direction === "down" && !higherBetter);
  return (
    <span
      className="font-mono text-[10px] font-semibold"
      style={{ color: good ? "var(--survey-green)" : "var(--redline)" }}
    >
      {direction === "up" ? "↑ better" : "↓ watch"}
    </span>
  );
}

function fmtPillarValue(v: number, unit: string): string {
  if (unit === "%") return `${v.toFixed(1)}%`;
  if (unit === "$M") return `$${(v / 1_000_000).toFixed(2)}M`;
  if (unit === "pts") return v.toFixed(0);
  if (Math.abs(v) >= 100) return v.toFixed(0);
  return v.toFixed(2);
}

export default function OutcomesPanel({
  sessionId,
  impact,
  commissionStory,
  areaName,
  onDownloadPdf,
  groundingClean = 0,
  groundingWarned = 0,
  recentTools = [],
  citizenCritiques = [],
}: OutcomesPanelProps) {
  if (!impact) {
    return (
      <div className="p-4 text-xs text-muted text-center leading-relaxed">
        When the commission finishes, you will see plain-language results
        here: walkability, greenery, investment, citizen voices, and what
        changed on the map.
      </div>
    );
  }

  const support = citizenCritiques.filter((c) => c.sentiment === "support").length;
  const oppose = citizenCritiques.filter((c) => c.sentiment === "oppose").length;
  const neutral = citizenCritiques.length - support - oppose;

  return (
    <div className="px-3 py-3 space-y-4 text-foreground">
      {/* Commission score explained */}
      <div
        className="rounded-lg border px-3 py-2.5 space-y-2"
        style={{
          borderColor: "rgba(76,122,94,0.4)",
          background: "rgba(76,122,94,0.08)",
        }}
      >
        <h3 className="font-display text-[11px] uppercase tracking-widest text-muted">
          Commission score
        </h3>
        <div className="flex items-end gap-3">
          <div>
            <div className="font-mono text-[10px] text-muted">Before (OSM)</div>
            <div className="font-display text-2xl font-bold tabular-nums text-muted">
              {impact.scoreBefore.toFixed(0)}
            </div>
          </div>
          <div className="text-muted pb-1">→</div>
          <div>
            <div className="font-mono text-[10px] text-muted">After commission</div>
            <div
              className="font-display text-2xl font-bold tabular-nums"
              style={{ color: "var(--survey-green)" }}
            >
              {impact.scoreAfter.toFixed(0)}
            </div>
          </div>
          <div
            className="font-mono text-sm pb-1 font-semibold"
            style={{
              color:
                impact.scoreDelta >= 0
                  ? "var(--survey-green)"
                  : "var(--redline)",
            }}
          >
            {impact.scoreDelta >= 0 ? "+" : ""}
            {impact.scoreDelta.toFixed(0)} pts
          </div>
        </div>
        <p className="text-[11px] leading-relaxed text-muted">
          Before is today’s map (no commission decisions). After awards
          coverage of locked parcels and real land-use / height changes — so
          the score should move when the plan does. Higher is better unless a
          pillar notes otherwise.
        </p>
        <p className="text-[11px] leading-relaxed text-foreground">
          {buildScoreStory(impact)}
        </p>
      </div>

      <div>
        <h3 className="font-display text-[11px] uppercase tracking-widest text-muted mb-1">
          What this means for {areaName || "the area"}
        </h3>
        <p className="text-[12px] leading-relaxed">{impact.plainOpening}</p>
        <p className="font-mono text-[10px] text-muted mt-2">
          {impact.transformedCount} of {impact.totalCommitted} committed parcels
          changed land use or height
          {impact.groundingPct != null && (
            <> · {impact.groundingPct}% proposals MCP-grounded</>
          )}
        </p>
      </div>

      {/* Impact pillars — richer */}
      <div className="space-y-2">
        <h3 className="font-display text-[10px] uppercase tracking-widest text-muted">
          Impact pillars
        </h3>
        <p className="text-[10px] text-muted leading-snug">
          Each pillar is a citizen-facing reading of a measured metric — not a
          separate AI score. Use them to see where the plan improved or needs
          follow-up.
        </p>
        {impact.pillars.map((p) => (
          <div
            key={p.id}
            className="rounded border border-border bg-surface-2/50 px-2.5 py-2 space-y-1"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-display text-[11px] uppercase tracking-wide">
                {p.icon} {p.label}
              </span>
              {deltaBadge(p.direction, p.higherBetter)}
            </div>
            <div className="flex items-baseline justify-between gap-2 font-mono text-[11px]">
              <span className="text-muted">
                {fmtPillarValue(p.before, p.unit)} →{" "}
                <span className="text-foreground font-semibold">
                  {fmtPillarValue(p.after, p.unit)}
                </span>
              </span>
              <span
                className="text-[10px]"
                style={{
                  color:
                    p.direction === "flat"
                      ? "var(--muted)"
                      : (p.direction === "up") === p.higherBetter
                        ? "var(--survey-green)"
                        : "var(--redline)",
                }}
              >
                {p.delta >= 0 ? "+" : ""}
                {fmtPillarValue(p.delta, p.unit)}
              </span>
            </div>
            <p className="text-[11px] text-foreground leading-snug">
              {p.headline}
            </p>
            {p.technicalNote && (
              <p className="text-[9px] text-muted leading-snug">
                Why it matters: {p.technicalNote}
                {p.higherBetter ? " (higher is better)" : " (lower is better)"}.
              </p>
            )}
            {p.detail && (
              <p className="text-[10px] text-foreground/85 leading-snug border-t border-border/40 pt-1 mt-0.5">
                {p.detail}
              </p>
            )}
          </div>
        ))}
      </div>

      {/* Citizen living phase — highly visible */}
      <div
        className="rounded-lg border px-3 py-2.5 space-y-2"
        style={{
          borderColor: "rgba(214,162,76,0.45)",
          background: "rgba(214,162,76,0.08)",
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-display text-[11px] uppercase tracking-widest"
            style={{ color: "var(--accent)" }}
          >
            Citizen voices
          </h3>
          <span className="font-mono text-[9px] px-1.5 py-0.5 rounded bg-surface-3 text-muted">
            Living phase
          </span>
        </div>
        <p className="text-[10px] text-muted leading-snug">
          After the plan commits, lightweight citizen personas critique it —
          part of the agent-society loop, not a separate product.
        </p>
        {citizenCritiques.length === 0 ? (
          <p className="text-[11px] text-muted italic">
            No critiques yet — they appear when the living phase finishes (full
            run). Check the Commission feed for “Citizen · …” entries.
          </p>
        ) : (
          <>
            <div className="flex flex-wrap gap-2 text-[10px] font-mono">
              <span style={{ color: "var(--survey-green)" }}>
                {support} support
              </span>
              <span className="text-muted">{neutral} neutral</span>
              <span style={{ color: "var(--redline)" }}>{oppose} oppose</span>
            </div>
            <div className="space-y-2 max-h-64 overflow-y-auto">
              {citizenCritiques.map((c, i) => (
                <div
                  key={`${c.persona}-${i}`}
                  className="rounded border border-border bg-surface-1/80 px-2.5 py-2"
                >
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="font-display text-[10px] uppercase tracking-wide text-foreground">
                      {c.persona}
                    </span>
                    <span
                      className="font-mono text-[9px] uppercase px-1.5 py-0.5 rounded"
                      style={{
                        color:
                          c.sentiment === "support"
                            ? "var(--survey-green)"
                            : c.sentiment === "oppose"
                              ? "var(--redline)"
                              : "var(--muted)",
                        background:
                          c.sentiment === "support"
                            ? "rgba(76,122,94,0.15)"
                            : c.sentiment === "oppose"
                              ? "rgba(193,67,43,0.12)"
                              : "var(--surface-2)",
                      }}
                    >
                      {c.sentiment}
                    </span>
                  </div>
                  {c.concerns[0] && (
                    <p className="text-[11px] leading-snug text-foreground">
                      {c.concerns[0]}
                    </p>
                  )}
                  {c.suggestions[0] && (
                    <p className="text-[10px] text-muted mt-1 leading-snug">
                      Suggests: {c.suggestions[0]}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      {impact.landUseChanges.length > 0 && (
        <div className="space-y-1.5">
          <h3 className="font-display text-[10px] uppercase tracking-widest text-muted">
            What was added or shifted
          </h3>
          {impact.landUseChanges.slice(0, 6).map((c) => (
            <div
              key={c.type}
              className="flex justify-between font-mono text-[11px] border-b border-border/60 py-1"
            >
              <span>{c.label}</span>
              <span
                style={{
                  color:
                    c.net > 0
                      ? "var(--survey-green)"
                      : c.net < 0
                        ? "var(--redline)"
                        : "var(--muted)",
                }}
              >
                {c.net > 0 ? "+" : ""}
                {c.net} parcels
              </span>
            </div>
          ))}
        </div>
      )}

      {commissionStory.length > 0 && (
        <div className="space-y-2">
          <h3 className="font-display text-[10px] uppercase tracking-widest text-muted">
            Commission story
          </h3>
          <ol className="space-y-1.5 border-l-2 pl-3" style={{ borderColor: "var(--border)" }}>
            {commissionStory.slice(0, 8).map((e) => (
              <li key={e.id} className="text-[11px]">
                <span className="font-display uppercase tracking-wide text-[10px] text-muted">
                  {e.title}
                </span>
                {e.detail && (
                  <p className="text-muted leading-snug">{e.detail}</p>
                )}
              </li>
            ))}
          </ol>
        </div>
      )}

      {(groundingClean > 0 || groundingWarned > 0) && (
        <EvidencePanel
          groundingClean={groundingClean}
          groundingWarned={groundingWarned}
          recentTools={recentTools}
          compact
        />
      )}

      <div className="flex flex-col gap-2 pb-2">
        {sessionId && (
          <Link
            href={`/plan/${sessionId}`}
            onClick={() => markExpectMapRestore()}
            className="block w-full text-center px-3 py-2.5 rounded font-display text-[11px] uppercase tracking-wider text-accent-foreground"
            style={{ background: "var(--survey-green)" }}
          >
            Full plan story →
          </Link>
        )}
        {onDownloadPdf && (
          <button
            type="button"
            onClick={onDownloadPdf}
            className="w-full px-3 py-2 rounded font-display text-[11px] uppercase tracking-wider border border-border text-foreground hover:bg-surface-3"
          >
            Download PDF
          </button>
        )}
      </div>
    </div>
  );
}
