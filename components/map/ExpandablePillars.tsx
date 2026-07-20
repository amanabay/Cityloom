"use client";

// Expandable impact pillars for the detailed plan story page.

import { useState } from "react";
import type { ImpactPillar } from "@/lib/benchmark/impactSummary";

function fmt(v: number, unit: string): string {
  if (unit === "%") return `${v.toFixed(1)}%`;
  if (unit === "$M") return `$${(v / 1_000_000).toFixed(2)}M`;
  if (unit === "pts") return v.toFixed(0);
  if (Math.abs(v) >= 100) return v.toFixed(0);
  return v.toFixed(2);
}

interface ExpandablePillarsProps {
  pillars: ImpactPillar[];
}

export default function ExpandablePillars({ pillars }: ExpandablePillarsProps) {
  const [openId, setOpenId] = useState<string | null>(null);

  return (
    <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-1.5 content-start overflow-y-auto min-h-0">
      {pillars.map((p) => {
        const open = openId === p.id;
        const goodDirection =
          p.direction === "flat"
            ? null
            : (p.direction === "up") === p.higherBetter;
        return (
          <article
            key={p.id}
            className="rounded border border-border bg-surface-2/40 overflow-hidden"
          >
            <button
              type="button"
              onClick={() => setOpenId(open ? null : p.id)}
              className="w-full text-left px-2 py-1.5 hover:bg-surface-3/40 transition-colors"
              aria-expanded={open}
            >
              <div className="flex justify-between items-center gap-1">
                <h3 className="font-display text-[10px] uppercase tracking-wide truncate">
                  {p.icon} {p.label}
                </h3>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span
                    className="font-mono text-[10px]"
                    style={{
                      color:
                        p.direction === "flat"
                          ? "var(--muted)"
                          : goodDirection
                            ? "var(--survey-green)"
                            : "var(--redline)",
                    }}
                  >
                    {p.direction === "up"
                      ? "↑"
                      : p.direction === "down"
                        ? "↓"
                        : "→"}
                  </span>
                  <span className="text-[9px] text-muted font-mono">
                    {open ? "▾" : "▸"}
                  </span>
                </div>
              </div>
              {!open && (
                <p className="text-[10px] text-muted leading-snug line-clamp-2 mt-0.5">
                  {p.headline}
                </p>
              )}
            </button>
            {open && (
              <div className="px-2.5 pb-2.5 pt-0 space-y-1.5 border-t border-border/50">
                <div className="flex items-baseline justify-between gap-2 font-mono text-[11px] pt-1.5">
                  <span className="text-muted">
                    {fmt(p.before, p.unit)} →{" "}
                    <span className="text-foreground font-semibold">
                      {fmt(p.after, p.unit)}
                    </span>
                  </span>
                  <span
                    className="text-[10px]"
                    style={{
                      color:
                        p.direction === "flat"
                          ? "var(--muted)"
                          : goodDirection
                            ? "var(--survey-green)"
                            : "var(--redline)",
                    }}
                  >
                    {p.delta >= 0 ? "+" : ""}
                    {fmt(p.delta, p.unit)}
                  </span>
                </div>
                <p className="text-[11px] text-foreground leading-snug">
                  {p.headline}
                </p>
                {p.technicalNote && (
                  <p className="text-[10px] text-muted leading-snug">
                    <span className="font-display uppercase tracking-wider text-[9px]">
                      Why it matters ·{" "}
                    </span>
                    {p.technicalNote}
                    {p.higherBetter
                      ? " (higher is better)"
                      : " (lower is better)"}
                    .
                  </p>
                )}
                {p.detail && (
                  <p className="text-[10px] text-foreground/90 leading-snug">
                    {p.detail}
                  </p>
                )}
                <p className="text-[9px] font-mono text-muted">
                  Status:{" "}
                  {p.direction === "flat"
                    ? "held steady vs today’s map"
                    : goodDirection
                      ? "improved for this pillar"
                      : "needs attention"}
                </p>
              </div>
            )}
          </article>
        );
      })}
    </div>
  );
}
