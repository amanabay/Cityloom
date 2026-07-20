"use client";

interface EvidencePanelProps {
  groundingClean: number;
  groundingWarned: number;
  recentTools?: string[];
  compact?: boolean;
}

export default function EvidencePanel({
  groundingClean,
  groundingWarned,
  recentTools = [],
  compact = false,
}: EvidencePanelProps) {
  const total = groundingClean + groundingWarned;
  const pct = total > 0 ? Math.round((groundingClean / total) * 100) : null;

  return (
    <div
      className={`rounded-lg border border-border bg-surface-1/90 px-3 py-2 shadow-lg w-full ${compact ? "" : "max-w-xs"}`}
    >
      <p className="font-display text-[9px] uppercase tracking-widest text-muted mb-1">
        Evidence · MCP grounding
      </p>
      <div className="flex items-baseline gap-2 mb-1">
        <span
          className="font-mono text-xl font-semibold"
          style={{
            color:
              pct == null
                ? "var(--muted)"
                : pct >= 70
                  ? "var(--survey-green)"
                  : "var(--accent)",
          }}
        >
          {pct != null ? `${pct}%` : "—"}
        </span>
        <span className="text-[10px] text-muted">
          claims checked against map tools
        </span>
      </div>
      <p className="font-mono text-[10px] text-muted mb-1.5">
        {groundingClean} clean · {groundingWarned} warned
      </p>
      {recentTools.length > 0 && (
        <div className="flex flex-wrap gap-1 mb-1">
          {[...new Set(recentTools)].slice(0, 6).map((t) => (
            <span
              key={t}
              className="px-1.5 py-0.5 rounded text-[9px] font-mono border"
              style={{
                borderColor: "rgba(214,162,76,0.45)",
                color: "var(--accent)",
              }}
            >
              {t}
            </span>
          ))}
        </div>
      )}
      <p className="text-[9px] text-muted leading-snug">
        Domain agents load Skills and call Zoning + Parcel MCP. Add an agent =
        SKILL.md + roster.
      </p>
    </div>
  );
}
