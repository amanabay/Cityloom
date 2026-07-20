"use client";

// Compact after-commit metric chips: Ecology ↑ · Walkability ↑ · …
import type { ImpactPillar } from "@/lib/benchmark/impactSummary";
import { Z } from "./constants";

interface ImpactChipsHudProps {
  pillars: ImpactPillar[];
  onOpenStory?: () => void;
}

export default function ImpactChipsHud({
  pillars,
  onOpenStory,
}: ImpactChipsHudProps) {
  const movers = pillars.filter((p) => p.direction !== "flat").slice(0, 4);
  if (movers.length === 0) return null;

  return (
    <div
      className="absolute bottom-28 left-1/2 -translate-x-1/2 pointer-events-auto flex flex-wrap justify-center gap-1.5 max-w-[min(520px,70vw)]"
      style={{ zIndex: Z.OVERLAY_LEGEND }}
    >
      {movers.map((p) => {
        const good =
          (p.direction === "up" && p.higherBetter) ||
          (p.direction === "down" && !p.higherBetter);
        return (
          <span
            key={p.id}
            className="rounded-full border px-2.5 py-1 font-mono text-[10px] bg-surface-1/90 backdrop-blur-sm shadow"
            style={{
              borderColor: good
                ? "rgba(76,122,94,0.55)"
                : "rgba(193,67,43,0.45)",
              color: good ? "var(--survey-green)" : "var(--redline)",
            }}
            title={p.headline}
          >
            {p.icon} {p.label}{" "}
            {p.direction === "up" ? "↑" : "↓"}
          </span>
        );
      })}
      {onOpenStory && (
        <button
          type="button"
          onClick={onOpenStory}
          className="rounded-full border border-border px-2.5 py-1 font-display text-[9px] uppercase tracking-wider text-muted hover:text-foreground bg-surface-1/90"
        >
          Full story
        </button>
      )}
    </div>
  );
}
