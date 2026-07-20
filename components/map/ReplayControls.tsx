"use client";

// Replay controls — demo safety net.
// Exports the current session's event log to a downloadable JSON file,
// and loads a saved event log back into the same map/exploded-layer/chat
// rendering path as a live session. See MapRenderer.tsx for wiring.

import { useRef, useCallback } from "react";
import type { Event as CityloomEvent } from "@/lib/all_types";

interface ReplayControlsProps {
  eventLog: CityloomEvent[];
  onLoad: (events: CityloomEvent[]) => void;
  onPlay: () => void;
  onPause: () => void;
  onReset: () => void;
  onStep: () => void;
  isPlaying: boolean;
  currentIndex: number;
  totalEvents: number;
}

export default function ReplayControls({
  eventLog,
  onLoad,
  onPlay,
  onPause,
  onReset,
  onStep,
  isPlaying,
  currentIndex,
  totalEvents,
}: ReplayControlsProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleExport = useCallback(() => {
    const blob = new Blob([JSON.stringify(eventLog, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `cityloom-events-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, [eventLog]);

  const handleLoad = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const text = await file.text();
      try {
        const parsed = JSON.parse(text) as unknown;
        // Support raw Event[] and the schema-versioned export envelope
        // ({ version, events, ... }) from cityStore.exportEventLog().
        let events: CityloomEvent[];
        if (Array.isArray(parsed)) {
          events = parsed as CityloomEvent[];
        } else if (
          parsed &&
          typeof parsed === "object" &&
          Array.isArray((parsed as { events?: unknown }).events)
        ) {
          events = (parsed as { events: CityloomEvent[] }).events;
        } else {
          throw new Error("Expected an event array or { events: [...] } export");
        }
        if (events.length === 0) throw new Error("Empty event log");
        onLoad(events);
      } catch (err) {
        console.error("Replay load failed:", err);
      }
      // Reset the input so the same file can be re-loaded
      if (fileInputRef.current) fileInputRef.current.value = "";
    },
    [onLoad]
  );

  return (
    <div className="flex flex-col gap-2 px-3 py-2 bg-surface-1/90 border border-border rounded-md text-xs text-foreground">
      {/* Description */}
      <div className="text-[9px] text-muted leading-relaxed px-0.5">
        <span className="font-semibold text-foreground">Replay Mode</span>
        {" — "}Load a saved event log (.json) to replay a session on the map
        and transcript, or export the current session&apos;s log for later.
      </div>
      <div className="flex items-center gap-2">
        <button
          onClick={handleExport}
          disabled={eventLog.length === 0}
          className="px-2 py-1 bg-surface-2 hover:bg-surface-3 disabled:bg-surface-2/40 disabled:text-muted text-foreground rounded border border-border"
          title="Download current session's event log"
        >
          Export
        </button>
        <button
          onClick={() => fileInputRef.current?.click()}
          className="px-2 py-1 bg-surface-2 hover:bg-surface-3 text-foreground rounded border border-border"
          title="Load a saved event log for replay"
        >
          Load
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept="application/json"
          onChange={handleLoad}
          className="hidden"
        />
      </div>
      {totalEvents > 0 && (
        <div className="flex items-center gap-2">
          <button
            onClick={isPlaying ? onPause : onPlay}
            className="px-2 py-1 rounded border font-medium"
            style={{
              background: "var(--survey-green)",
              color: "var(--foreground)",
              borderColor: "var(--survey-green)",
            }}
          >
            {isPlaying ? "Pause" : "Play"}
          </button>
          <button
            onClick={onStep}
            disabled={isPlaying}
            className="px-2 py-1 bg-surface-2 hover:bg-surface-3 disabled:bg-surface-2/40 disabled:text-muted text-foreground rounded border border-border"
          >
            Step
          </button>
          <button
            onClick={onReset}
            className="px-2 py-1 bg-surface-2 hover:bg-surface-3 text-foreground rounded border border-border"
          >
            Reset
          </button>
          <span className="font-mono text-muted ml-auto">
            {currentIndex + 1} / {totalEvents}
          </span>
        </div>
      )}
    </div>
  );
}
