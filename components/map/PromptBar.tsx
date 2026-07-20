"use client";

import { type SelectedArea } from "@/lib/cityStore";
import { useCityStore } from "@/lib/cityStore";
import BriefHistory, { saveToHistory } from "@/components/map/BriefHistory";
import { Z } from "@/components/map/constants";

interface PromptBarProps {
  promptText: string;
  setPromptText: (text: string) => void;
  handleSubmitPrompt: () => void;
  showBriefHistory: boolean;
  setShowBriefHistory: React.Dispatch<React.SetStateAction<boolean>>;
  activeArea: SelectedArea | undefined;
  activeAreaId: string | null;
  displayProcessing: boolean;
  sessionId: string | null;
  onClear: () => void;
}

export default function PromptBar({
  promptText,
  setPromptText,
  handleSubmitPrompt,
  showBriefHistory,
  setShowBriefHistory,
  activeArea,
  activeAreaId,
  displayProcessing,
  sessionId,
  onClear,
}: PromptBarProps) {
  if (!activeArea) return null;
  if (activeArea.status === "ingesting") return null;
  if (displayProcessing) return null;
  if (sessionId !== null) return null;

  return (
    <div
      className="absolute bottom-4 left-1/2 -translate-x-1/2 w-full max-w-2xl px-4 pointer-events-auto transition-all duration-300"
      style={{ zIndex: Z.OVERLAY_TOAST }}
    >
      {/* Brief history / presets drawer */}
      {showBriefHistory && (
        <div className="mb-2 bg-surface-1/95 border border-border rounded-lg p-3 shadow-xl max-h-80 overflow-y-auto">
          <BriefHistory
            onSelect={(brief) => {
              setPromptText(brief);
              setShowBriefHistory(false);
            }}
          />
        </div>
      )}

      <div className="flex gap-2 glass-panel rounded-lg p-3">
        <input
          type="text"
          value={promptText}
          onChange={(e) => setPromptText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              handleSubmitPrompt();
            }
          }}
          placeholder={
            activeArea.status === "error"
              ? "Ingestion failed. Try drawing a different area..."
              : "Describe what this neighborhood should become…"
          }
          className="flex-1 bg-transparent text-sm text-foreground outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-2 focus-visible:rounded placeholder:text-muted"
        />
        <button
          onClick={handleSubmitPrompt}
          disabled={!promptText.trim() || activeArea.status === "error" || displayProcessing}
          className="px-4 py-2 text-xs font-display uppercase tracking-wider rounded-md transition-all duration-150 text-accent-foreground disabled:opacity-40 disabled:cursor-not-allowed"
          style={{ background: "var(--survey-green)" }}
        >
          Start commission
        </button>
        <button
          onClick={() => setShowBriefHistory((v) => !v)}
          className="px-2.5 py-2 text-xs font-mono rounded-md border border-border transition-colors duration-150"
          style={
            showBriefHistory
              ? {
                  background: "var(--accent)",
                  color: "var(--accent-foreground)",
                  borderColor: "var(--accent)",
                }
              : { background: "var(--surface-2)", color: "var(--muted)" }
          }
          title="Show example briefs and recent history"
          aria-expanded={showBriefHistory}
        >
          ☰
        </button>
        <button
          onClick={onClear}
          className="px-3 py-2 text-xs font-medium bg-surface-2 hover:bg-surface-3 text-foreground rounded-md border border-border transition-colors duration-150"
        >
          Clear
        </button>
      </div>

      <p className="text-[10px] text-muted mt-1.5 text-center transition-all duration-300">
        {activeArea.status === "error"
          ? `Ingestion error: ${activeArea.error || "Unknown error"}. Click Clear and try again.`
          : "Area selected — data ingested. Type a prompt to start urban design analysis."}
      </p>
    </div>
  );
}
