"use client";

import { useEffect, useState, useRef } from "react";
import { Z } from "./constants";

// ── Toast definition ─────────────────────────────────────────────────────
export type ToastType = "info" | "warning" | "error";

interface Toast {
  id: string;
  type: ToastType;
  title: string;
  message?: string;
  /** Auto-dismiss duration in ms. 0 = sticky. */
  autoDismissMs?: number;
}

// ── Civic-permit icon set ────────────────────────────────────────────────
// Each toast type gets a distinctive icon that evokes a real-world permit
// or survey mark rather than generic UI icons.
//   error   → redline "rejected" stamp
//   warning → amber "caution" triangle (like a survey marker)
//   info    → blueprint "info" dot

function ToastIcon({ type }: { type: ToastType }) {
  if (type === "error") {
    return (
      <span
        className="shrink-0 w-4 h-4 rounded-sm flex items-center justify-center text-[8px] font-bold leading-none"
        style={{
          background: "var(--redline)",
          color: "var(--foreground)",
        }}
      >
        ✕
      </span>
    );
  }
  if (type === "warning") {
    return (
      <span
        className="shrink-0 text-xs leading-none"
        style={{ color: "var(--accent)" }}
      >
        ▲
      </span>
    );
  }
  // info
  return (
    <span
      className="shrink-0 w-3 h-3 rounded-full flex items-center justify-center text-[6px] font-bold leading-none"
      style={{
        background: "var(--muted)",
        color: "var(--foreground)",
      }}
    >
      i
    </span>
  );
}

// ── Auto-dismiss progress bar ────────────────────────────────────────────
function ProgressBar({ duration, toastId }: { duration: number; toastId: string }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || duration <= 0) return;
    // Reset the bar to 100% first (in case it was previously animated)
    el.style.transition = "none";
    el.style.width = "100%";
    // Force a reflow so the browser registers the reset before starting the animation
    void el.offsetWidth;
    // Trigger the shrink animation
    requestAnimationFrame(() => {
      el.style.transition = `width ${duration}ms linear`;
      el.style.width = "0%";
    });
  }, [duration, toastId]);

  return (
    <div className="absolute bottom-0 left-0 right-0 h-0.5 overflow-hidden rounded-b-lg" style={{ background: "var(--surface-3)" }}>
      <div
        ref={ref}
        className="h-full rounded-b-lg"
        style={{
          width: "100%",
          background: "var(--muted)",
        }}
      />
    </div>
  );
}

// ── ToastStack — single corner-mounted stack ─────────────────────────────
interface ToastStackProps {
  toasts: Toast[];
  onDismiss: (id: string) => void;
}

export default function ToastStack({ toasts, onDismiss }: ToastStackProps) {
  return (
    <div
      className="absolute top-16 right-4 flex flex-col gap-2 pointer-events-none"
      style={{ zIndex: Z.OVERLAY_TOAST }}
    >
      {toasts.map((toast) => (
        <ToastItem
          key={toast.id}
          toast={toast}
          onDismiss={() => onDismiss(toast.id)}
        />
      ))}
    </div>
  );
}

// ── Individual toast item ────────────────────────────────────────────────
function ToastItem({
  toast,
  onDismiss,
}: {
  toast: Toast;
  onDismiss: () => void;
}) {
  const [exiting, setExiting] = useState(false);

  useEffect(() => {
    if (!toast.autoDismissMs || toast.autoDismissMs <= 0) return;
    const timer = setTimeout(() => {
      setExiting(true);
      setTimeout(onDismiss, 300); // allow exit animation
    }, toast.autoDismissMs);
    return () => clearTimeout(timer);
  }, [toast.autoDismissMs, onDismiss]);

  const borderColor =
    toast.type === "error"
      ? "var(--redline)"
      : toast.type === "warning"
      ? "var(--accent)"
      : "var(--border)";

  const bgColor =
    toast.type === "error"
      ? "rgba(193, 67, 43, 0.12)"
      : toast.type === "warning"
      ? "rgba(214, 162, 76, 0.1)"
      : "var(--surface-1)";

  return (
    <div
      className={`pointer-events-auto max-w-xs rounded-lg border px-3 py-2.5 shadow-xl backdrop-blur-sm transition-all duration-300 relative overflow-hidden ${
        exiting ? "opacity-0 translate-x-4" : "opacity-100"
      }`}
      style={{
        background: bgColor,
        borderColor: borderColor,
      }}
    >
      <div className="flex items-start gap-2">
        {/* Civic-permit icon */}
        <ToastIcon type={toast.type} />

        {/* Content */}
        <div className="flex-1 min-w-0">
          <p
            className="text-[11px] font-display uppercase tracking-wider font-semibold"
            style={{
              color:
                toast.type === "error"
                  ? "var(--redline)"
                  : toast.type === "warning"
                  ? "var(--accent)"
                  : "var(--foreground)",
            }}
          >
            {toast.title}
          </p>
          {toast.message && (
            <p className="text-[10px] text-foreground/80 mt-0.5 leading-snug">
              {toast.message}
            </p>
          )}
        </div>

        {/* Dismiss — subtle, like a footnote mark */}
        <button
          onClick={() => {
            setExiting(true);
            setTimeout(onDismiss, 300);
          }}
          className="text-muted hover:text-foreground text-[9px] shrink-0 rounded px-0.5 transition-colors duration-150"
          aria-label="Dismiss"
        >
          ✕
        </button>
      </div>

      {/* Auto-dismiss progress bar — keyed by toast.id so it replays on re-render */}
      {toast.autoDismissMs && toast.autoDismissMs > 0 && (
        <ProgressBar key={toast.id} duration={toast.autoDismissMs} toastId={toast.id} />
      )}
    </div>
  );
}

// ── Helpers to create toasts from existing data ──────────────────────────
// IDs are stable per type so the dismiss filter in MapRenderer can
// actually match them across renders. Only ONE toast of each type can be
// active at a time (no stacking of same-type toasts).

export function dataQualityToast(
  visible: boolean,
  featureCount: number
): Toast | null {
  if (!visible) return null;
  const level = featureCount < 10 ? "error" : featureCount < 50 ? "warning" : "info";
  const labels: Record<string, string> = {
    error: "Limited coverage",
    warning: "Moderate coverage",
    info: "Good coverage",
  };
  return {
    id: "data-quality", // stable — only one at a time
    type: level,
    title: labels[level],
    message: `${featureCount} OSM features loaded`,
    autoDismissMs: 6000,
  };
}

export function rateLimitToast(
  visible: boolean,
  message?: string
): Toast | null {
  if (!visible) return null;
  return {
    id: "rate-limit", // stable
    type: "warning",
    title: "Rate Limited",
    message:
      message ??
      "OpenStreetMap server is busy — retrying on a backup server.",
    autoDismissMs: 8000,
  };
}

export function errorToast(error: string | null): Toast | null {
  if (!error) return null;
  return {
    id: `app-error-${error.slice(0, 20)}`, // stable per error message
    type: "error",
    title: "Error",
    message: error,
    autoDismissMs: 0, // sticky — must be dismissed
  };
}
