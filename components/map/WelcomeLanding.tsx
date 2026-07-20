"use client";

// Front-page empty state — shown when no area is selected.
// Progressive disclosure: map stays under, chrome stays simple.

import QuickPickAreas, { type QuickPickArea } from "./QuickPickAreas";
import SessionArchivePanel from "./SessionArchivePanel";
import CityloomLogo from "@/components/brand/CityloomLogo";
import { Z } from "./constants";
import { useState } from "react";

interface WelcomeLandingProps {
  onQuickPick: (area: QuickPickArea) => void;
  onSearchFocus: () => void;
  onStartDraw: () => void;
}

const STEPS = [
  { n: "1", label: "Area", hint: "Demo, search, or draw" },
  { n: "2", label: "Brief", hint: "What should change" },
  { n: "3", label: "Commission", hint: "Agents negotiate" },
  { n: "4", label: "PDF", hint: "Take the plan home" },
];

export default function WelcomeLanding({
  onQuickPick,
  onSearchFocus,
  onStartDraw,
}: WelcomeLandingProps) {
  const [showArchive, setShowArchive] = useState(false);

  return (
    <div
      className="absolute inset-0 flex items-center justify-center pointer-events-none p-4 sm:p-8"
      style={{ zIndex: Z.OVERLAY_MODAL }}
    >
      <div className="pointer-events-auto w-full max-w-lg rounded-2xl p-6 sm:p-8 shadow-2xl border border-border bg-surface-1">
        <div className="mb-4">
          <CityloomLogo variant="lockup" size={56} priority />
        </div>
        <p className="font-mono text-[10px] uppercase tracking-[0.25em] text-muted mb-1">
          Multi-agent commission
        </p>
        <p className="mt-3 text-sm text-muted leading-relaxed">
          Four specialist agents share real city blocks. When they collide you
          see the dispute on the map, then a transparent vote or formula.
          Better than a solo AI planner — with source-tracked metrics and a
          plan you can take home.
        </p>
        <p className="mt-2 text-[10px] text-muted leading-relaxed">
          Extensible: add an agent with a new{" "}
          <span className="text-foreground font-mono">SKILL.md</span> + roster
          entry — no rewrite of the negotiation loop.
        </p>

        {/* Step rail */}
        <ol className="mt-6 grid grid-cols-4 gap-2">
          {STEPS.map((s) => (
            <li
              key={s.n}
              className="rounded-lg border border-border bg-surface-1/60 px-2 py-2 text-center"
            >
              <div
                className="font-display text-lg font-bold"
                style={{ color: "var(--accent)" }}
              >
                {s.n}
              </div>
              <div className="font-display text-[10px] uppercase tracking-wider text-foreground">
                {s.label}
              </div>
              <div className="text-[9px] text-muted mt-0.5 leading-tight">
                {s.hint}
              </div>
            </li>
          ))}
        </ol>

        <div className="mt-6 space-y-3">
          <p className="font-display text-[11px] uppercase tracking-widest text-muted">
            Start with a demo neighborhood
          </p>
          <QuickPickAreas onSelect={onQuickPick} />
        </div>

        <div className="mt-5 flex flex-col sm:flex-row gap-2">
          <button
            type="button"
            onClick={onSearchFocus}
            className="flex-1 px-4 py-2.5 rounded-lg font-display text-xs uppercase tracking-wider border border-border text-foreground hover:bg-surface-3 transition-colors"
          >
            Search a place
          </button>
          <button
            type="button"
            onClick={onStartDraw}
            className="flex-1 px-4 py-2.5 rounded-lg font-display text-xs uppercase tracking-wider text-accent-foreground transition-colors"
            style={{ background: "var(--survey-green)" }}
          >
            Draw your own blocks
          </button>
        </div>

        <p className="mt-4 text-[10px] text-muted leading-relaxed">
          Demo chips use well-mapped areas so Overpass stays reliable on stage.
          Free search and draw always remain available.
        </p>

        <button
          type="button"
          onClick={() => setShowArchive((v) => !v)}
          className="mt-4 text-[10px] font-display uppercase tracking-wider text-muted hover:text-foreground underline decoration-dotted"
        >
          {showArchive ? "Hide past plans" : "Past plans in this browser"}
        </button>
        {showArchive && (
          <div className="mt-2 rounded-lg border border-border p-3 bg-surface-2/40">
            <SessionArchivePanel compact />
          </div>
        )}
      </div>
    </div>
  );
}
