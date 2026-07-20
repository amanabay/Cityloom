/**
 * Cityloom Overpass throttle toast.
 * Shown while osmFetcher cools down after HTTP 429 and rotates mirrors.
 */

"use client";

import { useEffect, useState } from "react";

interface RateLimitWarningProps {
  visible: boolean;
  message?: string;
  onDismiss?: () => void;
  autoDismissMs?: number;
}

const DEFAULT_MESSAGE =
  "OpenStreetMap server is busy — retrying on a backup server.";

export default function RateLimitWarning({
  visible,
  message = DEFAULT_MESSAGE,
  onDismiss,
  autoDismissMs = 8000,
}: RateLimitWarningProps) {
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    if (!visible) {
      setHidden(false);
      return;
    }
    setHidden(false);
    const t = window.setTimeout(() => {
      setHidden(true);
      onDismiss?.();
    }, autoDismissMs);
    return () => window.clearTimeout(t);
  }, [visible, autoDismissMs, onDismiss]);

  if (!visible || hidden) return null;

  const dismiss = () => {
    setHidden(true);
    onDismiss?.();
  };

  return (
    <div
      role="status"
      className="flex items-center gap-2 px-3 py-2 bg-surface-1/90 rounded-lg shadow-lg text-xs text-foreground max-w-md border"
      style={{ borderColor: "rgba(214, 162, 76, 0.5)" }}
    >
      <svg
        className="w-4 h-4 shrink-0"
        style={{ color: "var(--accent)" }}
        viewBox="0 0 24 24"
        fill="currentColor"
        aria-hidden
      >
        <path d="M1 21h22L12 2 1 21zm12-3h-2v-2h2v2zm0-4h-2v-4h2v4z" />
      </svg>
      <span className="flex-1">{message}</span>
      <button
        type="button"
        onClick={dismiss}
        className="text-muted hover:text-foreground shrink-0 rounded"
        aria-label="Dismiss warning"
      >
        <svg className="w-3 h-3" viewBox="0 0 24 24" fill="currentColor">
          <path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z" />
        </svg>
      </button>
    </div>
  );
}
