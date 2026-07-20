"use client";

// BriefHistory — localStorage-backed brief history + curated example presets.
// Shown below the prompt input when no session is active.
// Does not touch any session, SSE, or negotiation state.

import { useEffect, useState, useCallback } from "react";

const STORAGE_KEY = "cityloom:brief_history";
const MAX_HISTORY = 5;

export const EXAMPLE_BRIEFS = [
  {
    label: "Mixed-use transit corridor",
    brief:
      "Develop a mixed-use corridor with ground-floor retail, 4-6 storey residential above, and dedicated cycling lanes. Prioritise pedestrian connectivity to the nearest transit stop.",
  },
  {
    label: "Green pocket park network",
    brief:
      "Convert underutilised parcels into a connected green network — pocket parks, community gardens, and shaded walkways — while preserving existing residential character and staying within a $200M budget.",
  },
  {
    label: "Affordable housing infill",
    brief:
      "Add affordable housing units through gentle infill: 2-3 storey townhouses on vacant lots and surface car parks. Minimum 25% of units affordable. No displacement of existing residents.",
  },
  {
    label: "Innovation quarter",
    brief:
      "Create a compact innovation district with flexible co-working ground floors, incubator space, and live-work units above. Prioritise walkability, bike storage, and fast transit links.",
  },
  {
    label: "Climate-resilient neighbourhood",
    brief:
      "Redesign the area for climate resilience: 30% green coverage minimum, permeable paving on all non-arterial streets, flood-resistant ground floors, and solar-ready rooflines on all new buildings.",
  },
];

function loadHistory(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as string[]) : [];
  } catch {
    return [];
  }
}

export function saveToHistory(brief: string): void {
  if (typeof window === "undefined" || !brief.trim()) return;
  try {
    const existing = loadHistory().filter((b) => b !== brief);
    const updated = [brief, ...existing].slice(0, MAX_HISTORY);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
  } catch { /* storage quota */ }
}

interface BriefHistoryProps {
  onSelect: (brief: string) => void;
}

export default function BriefHistory({ onSelect }: BriefHistoryProps) {
  const [history, setHistory] = useState<string[]>([]);
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    setHistory(loadHistory());
    // Re-read on focus in case another tab updated history
    const onFocus = () => setHistory(loadHistory());
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);

  const clearHistory = useCallback(() => {
    localStorage.removeItem(STORAGE_KEY);
    setHistory([]);
  }, []);

  const hasHistory = history.length > 0;

  return (
    <div className="space-y-3">
      {/* ── Curated presets ── */}
      <div>
        <p className="font-display text-[9px] uppercase tracking-widest text-muted mb-2">
          Plan templates · reusable typologies
        </p>
        <div className="flex flex-col gap-1">
          {EXAMPLE_BRIEFS.map((ex) => (
            <button
              key={ex.label}
              onClick={() => onSelect(ex.brief)}
              className="text-left px-2.5 py-2 rounded border border-border bg-surface-2 hover:bg-surface-3 transition-colors"
            >
              <span
                className="font-display text-[10px] uppercase tracking-wider block"
                style={{ color: "var(--accent)" }}
              >
                {ex.label}
              </span>
              <span className="text-[9px] text-muted line-clamp-1 mt-0.5">
                {ex.brief.slice(0, 80)}…
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* ── Recent history ── */}
      {hasHistory && (
        <div>
          <div className="flex items-center justify-between mb-2">
            <p className="font-display text-[9px] uppercase tracking-widest text-muted">
              Recent briefs
            </p>
            <button
              onClick={clearHistory}
              className="text-[9px] font-mono text-muted hover:text-foreground transition-colors"
            >
              Clear
            </button>
          </div>
          <div className="flex flex-col gap-1">
            {(showAll ? history : history.slice(0, 3)).map((b, i) => (
              <button
                key={i}
                onClick={() => onSelect(b)}
                className="text-left px-2.5 py-1.5 rounded border border-border bg-surface-1 hover:bg-surface-2 transition-colors"
              >
                <span className="text-[10px] text-foreground line-clamp-2">{b}</span>
              </button>
            ))}
            {history.length > 3 && (
              <button
                onClick={() => setShowAll((v) => !v)}
                className="text-[9px] font-mono text-muted hover:text-foreground transition-colors text-left px-1"
                style={{ color: "var(--accent)" }}
              >
                {showAll ? "Show less" : `+${history.length - 3} more`}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
