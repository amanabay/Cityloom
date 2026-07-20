"use client";

import { useCallback, useEffect } from "react";

// Lens definitions with plain-language labels so new users know what each
// view adds. "Plan" is the default home view; other lenses are optional
// analysis overlays that can be dismissed back to Plan.

export type LensId =
  | "plan"
  | "territory"
  | "heatmap"
  | "beforeafter"
  | "baseline_vs";

interface LensDef {
  id: LensId;
  label: string;
  short: string;
  /** One-line “what this adds” for tooltips / caption */
  adds: string;
  icon: string;
  key: string;
  disabledHint?: string;
}

export const LENSES: LensDef[] = [
  {
    id: "plan",
    label: "Master plan",
    short: "Plan",
    adds: "Default map — parcels, live proposals, conflicts",
    icon: "⬡",
    key: "1",
  },
  {
    id: "territory",
    label: "Who decided where",
    short: "Agents",
    adds: "Colors parcels by which agent’s proposal won",
    icon: "⊕",
    key: "2",
  },
  {
    id: "heatmap",
    label: "Where they fought",
    short: "Hotspots",
    adds: "Heat map of contested parcels and conflict intensity",
    icon: "⊞",
    key: "3",
  },
  {
    id: "beforeafter",
    label: "Difference map",
    short: "Diff",
    adds: "Existing vs plan — gray unchanged, color + labels on changes",
    icon: "⊜",
    key: "4",
  },
  {
    id: "baseline_vs",
    label: "Solo vs commission",
    short: "Compare",
    adds: "Single-agent baseline plan vs multi-agent result",
    icon: "⊘",
    key: "5",
    disabledHint: "Available after the solo-planner baseline finishes",
  },
];

interface LensSwitcherProps {
  activeLens: LensId;
  onLensChange: (lens: LensId) => void;
  lensAvailability?: Partial<Record<LensId, boolean>>;
  /** Collapse / hide the switcher chrome */
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
}

export default function LensSwitcher({
  activeLens,
  onLensChange,
  lensAvailability,
  collapsed = false,
  onToggleCollapsed,
}: LensSwitcherProps) {
  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return;
      }
      if (e.key === "Escape" && activeLens !== "plan") {
        onLensChange("plan");
        return;
      }
      const lens = LENSES.find((l) => l.key === e.key);
      if (lens) {
        const available = lensAvailability?.[lens.id] ?? true;
        if (available) onLensChange(lens.id);
      }
    },
    [onLensChange, lensAvailability, activeLens]
  );

  useEffect(() => {
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [handleKeyDown]);

  const activeDef = LENSES.find((l) => l.id === activeLens) ?? LENSES[0];
  const showEscHint =
    activeLens === "beforeafter" || activeLens === "baseline_vs";

  if (collapsed) {
    return (
      <button
        type="button"
        onClick={onToggleCollapsed}
        className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-border bg-surface-1/90 text-[10px] font-display uppercase tracking-wider text-muted hover:text-foreground shadow-lg"
        title="Show map lenses"
      >
        <span>⬡</span>
        <span>Lenses</span>
      </button>
    );
  }

  return (
    <div className="flex flex-col gap-1.5 max-w-[min(100vw-2rem,28rem)]">
      <div className="flex items-stretch bg-surface-1/90 border border-border rounded-lg px-1 py-0.5 shadow-lg backdrop-blur-sm">
        {LENSES.map((lens) => {
          const isActive = lens.id === activeLens;
          const available = lensAvailability?.[lens.id] ?? true;

          return (
            <button
              key={lens.id}
              type="button"
              onClick={() => available && onLensChange(lens.id)}
              disabled={!available}
              title={
                available
                  ? `${lens.label} — ${lens.adds} [${lens.key}]`
                  : `${lens.label} — ${lens.disabledHint ?? "Not available yet"}`
              }
              className={`relative flex items-center gap-1 px-1.5 sm:px-2 py-1.5 text-[10px] font-display uppercase tracking-wider rounded-md transition-all duration-200 ${
                isActive
                  ? "shadow-sm"
                  : available
                    ? "text-muted hover:text-foreground"
                    : "text-muted/30 cursor-not-allowed"
              }`}
              style={
                isActive
                  ? {
                      background: "var(--accent)",
                      color: "var(--accent-foreground)",
                      boxShadow: "0 0 10px rgba(214, 162, 76, 0.25)",
                    }
                  : undefined
              }
            >
              <span className="text-[13px] leading-none">{lens.icon}</span>
              <span className="hidden sm:inline">{lens.short}</span>
              <span
                className={`text-[7px] font-mono ${isActive ? "opacity-60" : "opacity-30"}`}
              >
                {lens.key}
              </span>
            </button>
          );
        })}

        {/* Exit analysis lens → back to Plan */}
        {activeLens !== "plan" && (
          <button
            type="button"
            onClick={() => onLensChange("plan")}
            className="ml-0.5 px-2 py-1.5 text-[10px] font-display uppercase tracking-wider rounded-md border border-border text-muted hover:text-foreground hover:bg-surface-2"
            title="Exit analysis lens and return to the master plan (Esc)"
          >
            Exit
            <span className="ml-1 font-mono text-[8px] opacity-60">Esc</span>
          </button>
        )}

        {onToggleCollapsed && (
          <button
            type="button"
            onClick={onToggleCollapsed}
            className="px-1.5 py-1.5 text-[10px] text-muted hover:text-foreground"
            title="Hide lens bar"
            aria-label="Hide lens bar"
          >
            ✕
          </button>
        )}
      </div>

      {/* Caption: what this lens adds */}
      <div className="px-2 py-1 rounded-md bg-surface-1/80 border border-border/80 text-[10px] text-muted leading-snug">
        <span className="font-display uppercase tracking-wider text-foreground">
          {activeDef.label}
        </span>
        <span className="mx-1.5 text-border">·</span>
        <span>{activeDef.adds}</span>
        {activeLens !== "plan" && (
          <button
            type="button"
            onClick={() => onLensChange("plan")}
            className="ml-2 underline decoration-dotted text-foreground/80 hover:text-foreground"
          >
            Back to plan
          </button>
        )}
        {showEscHint && (
          <span className="ml-2 font-mono text-[9px] text-muted">
            · Press <kbd className="px-1 rounded bg-surface-3 text-foreground">Esc</kbd>
          </span>
        )}
      </div>
    </div>
  );
}
