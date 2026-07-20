"use client";

// Compact processing chrome during live negotiation — does NOT cover the
// map center so exploded conflict stacks stay fully visible.

import { Z } from "./constants";

interface NegotiationProgressOverlayProps {
  sessionId: string | null;
  pipelineProgress: string;
  promptText: string;
  sessionBrief?: string;
  reviseBriefOpen: boolean;
  reviseBriefText: string;
  onReviseBriefOpen: (open: boolean) => void;
  onReviseBriefText: (text: string) => void;
  onAppendFeed: (summary: string, agent?: string) => void;
  onPipelineProgress: (msg: string) => void;
  /** When true, agents are fighting on the map — keep chrome even smaller. */
  conflictsVisible?: boolean;
}

export default function NegotiationProgressOverlay({
  sessionId,
  pipelineProgress,
  promptText,
  sessionBrief,
  reviseBriefOpen,
  reviseBriefText,
  onReviseBriefOpen,
  onReviseBriefText,
  onAppendFeed,
  onPipelineProgress,
  conflictsVisible = false,
}: NegotiationProgressOverlayProps) {
  const compact = conflictsVisible && !reviseBriefOpen;

  return (
    <div
      className="absolute inset-x-0 top-0 flex justify-center pointer-events-none pt-2 px-3"
      style={{ zIndex: Z.OVERLAY_TOAST }}
    >
      <div
        className={`pointer-events-auto glass-panel-strong rounded-xl border border-border shadow-xl ${
          compact ? "max-w-sm w-full px-3 py-2" : "max-w-md w-full px-4 py-3"
        }`}
      >
        <div className="flex items-center gap-2.5">
          <div
            className={`${compact ? "h-4 w-4" : "h-5 w-5"} shrink-0 animate-spin rounded-full border-2 border-t-transparent`}
            style={{
              borderColor: "var(--survey-green)",
              borderTopColor: "transparent",
            }}
          />
          <div className="min-w-0 flex-1">
            <p className="font-display text-[11px] text-foreground tracking-wider uppercase">
              {conflictsVisible ? "Agents deliberating on map" : "Analysis in progress"}
            </p>
            <p className="font-mono text-[10px] text-muted mt-0.5 leading-snug truncate">
              {pipelineProgress}
            </p>
          </div>
        </div>

        {conflictsVisible && compact && (
          <p className="text-[9px] text-muted mt-1.5 leading-snug">
            Exploded layers show competing proposals — hover a stack for rationale.
          </p>
        )}

        {sessionId && !compact && (
          <div className="flex flex-col gap-1.5 mt-2.5">
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={async () => {
                  try {
                    await fetch(`/api/cityloom/${sessionId}/interrupt`, {
                      method: "POST",
                    });
                    onAppendFeed(
                      "Cancel requested — stopping at next safe yield."
                    );
                    onPipelineProgress("Cancelling…");
                  } catch {
                    onPipelineProgress("Cancel failed — try again");
                  }
                }}
                className="flex-1 px-2 py-1.5 text-[10px] font-display uppercase tracking-wider rounded-md border transition-colors"
                style={{
                  borderColor: "var(--redline)",
                  color: "var(--redline)",
                  background: "rgba(193,67,43,0.12)",
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await fetch(`/api/cityloom/${sessionId}/demo-fail`, {
                      method: "POST",
                    });
                    onAppendFeed(
                      "Demo failure armed — next domain agent will emit [FALLBACK] proposals."
                    );
                    onPipelineProgress(
                      "Demo failure armed — watching FALLBACK recovery…"
                    );
                  } catch {
                    onPipelineProgress("Could not arm demo failure");
                  }
                }}
                className="flex-1 px-2 py-1.5 text-[10px] font-display uppercase tracking-wider rounded-md border border-border text-muted hover:text-foreground"
                title="Forces next agent to use FALLBACK proposals"
              >
                Sim. failure
              </button>
            </div>

            <div className="border-t border-border pt-2">
              {!reviseBriefOpen ? (
                <button
                  type="button"
                  onClick={() => {
                    onReviseBriefText(promptText || sessionBrief || "");
                    onReviseBriefOpen(true);
                  }}
                  className="w-full px-2 py-1.5 text-[10px] font-display uppercase tracking-wider rounded-md border border-border text-muted hover:text-foreground"
                >
                  Revise brief mid-session
                </button>
              ) : (
                <div className="flex flex-col gap-2">
                  <input
                    type="text"
                    value={reviseBriefText}
                    onChange={(e) => onReviseBriefText(e.target.value)}
                    className="w-full bg-surface-2 border border-border rounded px-2 py-1.5 text-xs text-foreground outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
                    placeholder="Updated brief…"
                  />
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={!reviseBriefText.trim()}
                      onClick={async () => {
                        try {
                          await fetch(`/api/cityloom/${sessionId}/redirect`, {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({
                              brief: reviseBriefText.trim(),
                            }),
                          });
                          onReviseBriefOpen(false);
                          onPipelineProgress("Brief revised — continuing…");
                        } catch {
                          onPipelineProgress("Revise brief failed");
                        }
                      }}
                      className="flex-1 px-2 py-1.5 text-[10px] font-display uppercase tracking-wider rounded-md disabled:opacity-40"
                      style={{
                        background: "var(--survey-green)",
                        color: "var(--foreground)",
                      }}
                    >
                      Submit revision
                    </button>
                    <button
                      type="button"
                      onClick={() => onReviseBriefOpen(false)}
                      className="px-2 py-1.5 text-[10px] font-display uppercase tracking-wider rounded-md border border-border text-muted"
                    >
                      Back
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {sessionId && compact && (
          <div className="flex gap-1.5 mt-2">
            <button
              type="button"
              onClick={async () => {
                try {
                  await fetch(`/api/cityloom/${sessionId}/interrupt`, {
                    method: "POST",
                  });
                  onAppendFeed("Cancel requested.");
                  onPipelineProgress("Cancelling…");
                } catch {
                  /* ignore */
                }
              }}
              className="flex-1 px-2 py-1 text-[9px] font-display uppercase tracking-wider rounded border"
              style={{
                borderColor: "var(--redline)",
                color: "var(--redline)",
              }}
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                onReviseBriefText(promptText || sessionBrief || "");
                onReviseBriefOpen(true);
              }}
              className="flex-1 px-2 py-1 text-[9px] font-display uppercase tracking-wider rounded border border-border text-muted"
            >
              Revise
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
