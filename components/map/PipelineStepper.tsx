"use client";

import CityloomLogo from "@/components/brand/CityloomLogo";
import { PIPELINE_STAGES, type PipelineStage } from "./constants";

// ── Stage definitions — Cityloom "permit review" metaphor ─────────────────
// Instead of generic progress icons, each stage uses a civic-inspection
// symbol that evokes the permit / review process:
//
//   Draw     → surveyor's crosshair (site survey)
//   Ingest   → data intake / loading chute
//   Brief    → application document (the brief is the permit application)
//   Negotiate → scales / review hearing
//   Commit   → approved stamp ✓
//   Score    → inspection rating star
//   Report   → issued permit certificate
//
// Completed stages get a filled "permit-approved" dot with checkmark.
// The active stage pulses with amber "under review" accent.
// Connector lines use a rivet-hole pattern instead of a plain line.

const STAGE_META: Record<
  PipelineStage,
  { label: string; icon: string; short: string }
> = {
  draw:        { label: "Site Survey",       icon: "⌖", short: "Survey" },
  ingest:      { label: "Data Intake",        icon: "⧩", short: "Intake" },
  brief:       { label: "Application",        icon: "📄", short: "Brief" },
  negotiate:   { label: "Review Hearing",     icon: "⚖",  short: "Review" },
  commit:      { label: "Permit Approved",    icon: "✓", short: "Approved" },
  score:       { label: "Inspection Rating",  icon: "★", short: "Rated" },
  report:      { label: "Certificate Issued", icon: "📋", short: "Issued" },
};

interface PipelineStepperProps {
  current: PipelineStage;
  completed?: Set<PipelineStage>;
}

export default function PipelineStepper({
  current,
  completed = new Set(),
}: PipelineStepperProps) {
  const currentIdx = PIPELINE_STAGES.indexOf(current);

  return (
    <div className="w-full px-3 sm:px-5 py-2 glass-panel border-b border-border animate-in slide-in-from-top-2 fade-in duration-300">
      <div className="flex items-center gap-3">
        <div className="hidden sm:flex items-center gap-2 shrink-0 pr-2 border-r border-border/60">
          <CityloomLogo variant="mark" size={28} />
          <span className="font-display text-[11px] font-semibold uppercase tracking-[0.18em] text-foreground/90">
            Cityloom
          </span>
        </div>
      <nav
        className="flex flex-1 items-center justify-center gap-0 min-w-0"
        aria-label="Pipeline progress"
      >
        {PIPELINE_STAGES.map((stage, i) => {
          const meta = STAGE_META[stage];
          const isActive = stage === current;
          const isDone = completed.has(stage) || i < currentIdx;
          const stageNumber = i + 1;
          return (
            <div key={stage} className="flex items-center">
              {/* Stage dot + label */}
              <div className="flex flex-col items-center gap-0.5 min-w-0">
                {/* Permit-stamp dot */}
                <div
                  className={`relative flex items-center justify-center transition-all duration-500 ${
                    isActive ? "scale-110" : isDone ? "scale-100" : "scale-95"
                  }`}
                  style={{ width: 18, height: 18 }}
                >
                  {/* Outer ring — filled for done, pulsing for active */}
                  <div
                    className={`absolute inset-0 rounded-full transition-all duration-700 ${
                      isActive ? "animate-pulse" : ""
                    }`}
                    style={{
                      border: `2px solid ${
                        isDone
                          ? "var(--survey-green)"
                          : isActive
                          ? "var(--accent)"
                          : "var(--surface-3)"
                      }`,
                      background:
                        isDone
                          ? "var(--survey-green)"
                          : isActive
                          ? "transparent"
                          : "var(--surface-2)",
                      transform: isDone
                        ? "scale(1)"
                        : isActive
                        ? "scale(1.05)"
                        : "scale(0.95)",
                    }}
                  />
                  {/* Inner content */}
                  <span
                    className={`relative z-10 text-[10px] font-semibold leading-none transition-all duration-500 ${
                      isActive ? "scale-110" : ""
                    }`}
                    style={{
                      color:
                        isDone
                          ? "var(--foreground)"
                          : isActive
                          ? "var(--accent)"
                          : "var(--muted)",
                    }}
                  >
                    {isDone ? "✓" : isActive ? meta.icon : String(stageNumber)}
                  </span>
                </div>

                {/* Label */}
                <span
                  className={`text-[7px] font-display uppercase tracking-wider whitespace-nowrap transition-all duration-300 ${
                    isActive
                      ? "text-foreground font-semibold tracking-widest"
                      : isDone
                      ? "text-muted"
                      : "text-muted/25"
                  }`}
                >
                  {meta.short}
                </span>
              </div>

              {/* Connector — animated fill from left to right */}
              {i < PIPELINE_STAGES.length - 1 && (
                <div className="flex items-center mx-0.5" style={{ width: 28, height: 18 }}>
                  {/* Base track */}
                  <div
                    className="w-full h-px relative overflow-hidden"
                    style={{ background: "var(--border)" }}
                  >
                    {/* Fill overlay — paints survey-green from left as stages complete */}
                    <div
                      className="absolute inset-0 transition-all duration-700 ease-out"
                      style={{
                        width: i < currentIdx ? "100%" : i === currentIdx ? "0%" : "0%",
                        background: "var(--survey-green)",
                      }}
                    />
                    {/* Active stage connector gets a partial amber pulse while in progress */}
                    {i === currentIdx && (
                      <div
                        className="absolute inset-0 animate-pulse"
                        style={{
                          width: "100%",
                          background: "var(--accent)",
                          opacity: 0.3,
                        }}
                      />
                    )}
                    {/* Rivet holes — tiny dots along the connector */}
                    <div
                      className="absolute inset-0 flex items-center justify-evenly"
                      style={{ top: -2 }}
                    >
                      {[0, 1, 2].map((r) => (
                        <div
                          key={r}
                          className="w-1 h-1 rounded-full transition-all duration-500"
                          style={{
                            background:
                              i < currentIdx
                                ? "var(--survey-green)"
                                : "var(--surface-3)",
                            opacity: i < currentIdx ? 0.6 : i === currentIdx ? 0.5 : 0.4,
                          }}
                        />
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </nav>
      </div>
    </div>
  );
}
