"use client";

import { type ReactNode, useState, useRef, useEffect, useCallback } from "react";

// ── Size constraints ─────────────────────────────────────────────────────
const MIN_WIDTH = 280;
const MAX_WIDTH = 720;
const DEFAULT_WIDTH = 380;

// ── LocalStorage persistence ─────────────────────────────────────────────
const STORAGE_KEY = "cityloom-tabbed-panel-width";

function loadSavedWidth(defaultWidth: number): number {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const n = Number(raw);
      if (Number.isFinite(n)) {
        return Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, n));
      }
    }
  } catch {
    /* ignore */
  }
  return defaultWidth;
}

function saveWidth(width: number): void {
  try {
    localStorage.setItem(STORAGE_KEY, String(width));
  } catch {
    /* ignore */
  }
}

// ── Tab definition ───────────────────────────────────────────────────────
export interface TabDef {
  id: string;
  label: string;
  badge?: number | string;
  content: ReactNode;
  disabled?: boolean;
}

interface TabbedPanelProps {
  tabs: TabDef[];
  defaultTab?: string;
  activeTabOverride?: string | null;
  onTabChange?: (tabId: string) => void;
  defaultWidth?: number;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  /** @deprecated Inspector is rendered on the map; kept for API compat */
  overlay?: ReactNode;
}

export default function TabbedPanel({
  tabs,
  defaultTab,
  activeTabOverride,
  onTabChange,
  defaultWidth = DEFAULT_WIDTH,
  collapsed = false,
  onToggleCollapse,
}: TabbedPanelProps) {
  const [internalTab, setInternalTab] = useState(defaultTab ?? tabs[0]?.id ?? "");
  const effectiveTab = activeTabOverride ?? internalTab;

  const [width, setWidth] = useState(defaultWidth);
  const [isResizing, setIsResizing] = useState(false);

  const contentRef = useRef<HTMLDivElement>(null);
  const startRef = useRef({ x: 0, width: 0 });
  const widthRef = useRef(width);
  widthRef.current = width;

  // Hydrate width from localStorage after mount
  useEffect(() => {
    setWidth(loadSavedWidth(defaultWidth));
  }, [defaultWidth]);

  const handleMouseMove = useCallback(
    (e: MouseEvent) => {
      if (!isResizing) return;
      // Panel is on the right; left-edge drag: mouse left → wider
      const deltaX = startRef.current.x - e.clientX;
      const next = Math.min(
        MAX_WIDTH,
        Math.max(MIN_WIDTH, startRef.current.width + deltaX)
      );
      setWidth(next);
    },
    [isResizing]
  );

  const handleMouseUp = useCallback(() => {
    if (!isResizing) return;
    setIsResizing(false);
    saveWidth(widthRef.current);
  }, [isResizing]);

  useEffect(() => {
    if (!isResizing) return;
    document.addEventListener("mousemove", handleMouseMove);
    document.addEventListener("mouseup", handleMouseUp);
    document.body.style.cursor = "ew-resize";
    document.body.style.userSelect = "none";
    return () => {
      document.removeEventListener("mousemove", handleMouseMove);
      document.removeEventListener("mouseup", handleMouseUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
  }, [isResizing, handleMouseMove, handleMouseUp]);

  const startResize = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setIsResizing(true);
      startRef.current = { x: e.clientX, width };
    },
    [width]
  );

  const activeDef = tabs.find((t) => t.id === effectiveTab);
  const visibleTabs = tabs.filter((t) => !t.disabled);

  const handleTabKeyDown = useCallback(
    (e: React.KeyboardEvent, tabId: string) => {
      const idx = visibleTabs.findIndex((t) => t.id === tabId);
      if (idx === -1) return;
      if (e.key === "ArrowRight") {
        e.preventDefault();
        const next = visibleTabs[(idx + 1) % visibleTabs.length];
        setInternalTab(next.id);
        onTabChange?.(next.id);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        const prev =
          visibleTabs[(idx - 1 + visibleTabs.length) % visibleTabs.length];
        setInternalTab(prev.id);
        onTabChange?.(prev.id);
      }
    },
    [visibleTabs, onTabChange]
  );

  useEffect(() => {
    contentRef.current?.scrollTo(0, 0);
  }, [effectiveTab]);

  if (collapsed) {
    return (
      <div className="shrink-0 border-l border-border glass-panel flex flex-col h-full w-10">
        <div className="flex items-center justify-center py-2 border-b border-border">
          <button
            onClick={onToggleCollapse}
            className="text-muted hover:text-foreground text-xs rounded px-1 transition-colors duration-150"
            title="Expand panel"
          >
            ◀
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      className="shrink-0 border-l border-border glass-panel flex flex-col relative h-full min-h-0"
      style={{ width, maxWidth: "100%" }}
    >
      {/* Left-edge resize handle — drag left to widen, right to narrow */}
      <div
        className="absolute top-0 bottom-0 cursor-ew-resize z-20 group"
        style={{ left: 0, width: 6 }}
        onMouseDown={startResize}
        title="Drag to resize panel"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize panel"
      >
        <div className="absolute inset-y-0 left-0 w-1 opacity-40 group-hover:opacity-100 transition-opacity"
          style={{
            background: isResizing
              ? "var(--accent)"
              : "linear-gradient(90deg, var(--accent) 0%, transparent 100%)",
          }}
        />
        <div className="absolute inset-0 flex flex-col justify-center items-center gap-1 opacity-50 group-hover:opacity-90">
          {Array.from({ length: 5 }).map((_, i) => (
            <div
              key={i}
              className="w-1 h-1 rounded-full"
              style={{ background: "var(--muted)" }}
            />
          ))}
        </div>
      </div>

      {/* Tab bar */}
      <div className="shrink-0 border-b border-border bg-surface-1">
        <div className="flex items-center justify-between px-2 pl-3">
          <nav className="flex gap-0.5 overflow-x-auto" role="tablist">
            {visibleTabs.map((tab) => {
              const isActive = tab.id === effectiveTab;
              return (
                <button
                  key={tab.id}
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => {
                    setInternalTab(tab.id);
                    onTabChange?.(tab.id);
                  }}
                  onKeyDown={(e) => handleTabKeyDown(e, tab.id)}
                  className={`relative px-3 py-2.5 text-[10px] font-display uppercase tracking-widest transition-colors whitespace-nowrap ${
                    isActive
                      ? "text-foreground font-semibold"
                      : "text-muted hover:text-foreground"
                  }`}
                >
                  {tab.label}
                  {tab.badge !== undefined && (
                    <span className="ml-1.5 px-1 py-0.5 rounded text-[8px] font-mono bg-surface-3 text-foreground">
                      {tab.badge}
                    </span>
                  )}
                  {isActive && (
                    <span
                      className="absolute bottom-0 left-1 right-1 h-0.5 rounded-full"
                      style={{ background: "var(--accent)" }}
                    />
                  )}
                </button>
              );
            })}
          </nav>
          {onToggleCollapse && (
            <button
              onClick={onToggleCollapse}
              className="text-muted hover:text-foreground text-xs rounded px-1 transition-colors duration-150"
              title="Collapse panel"
            >
              <span className="inline-block transition-transform duration-150 rotate-90 text-[10px]">
                ▶
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Full-height scrollable content — min-h-0 is required for flex scroll */}
      <div
        ref={contentRef}
        className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden"
      >
        {activeDef?.content ?? (
          <div className="p-4 text-xs text-muted text-center">
            No content available.
          </div>
        )}
      </div>

      {/* Width hint while resizing */}
      {isResizing && (
        <div className="absolute bottom-2 left-1/2 -translate-x-1/2 px-2 py-0.5 rounded text-[9px] font-mono bg-surface-3 border border-border text-foreground pointer-events-none z-30">
          {Math.round(width)}px
        </div>
      )}
    </div>
  );
}

export function PanelSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="p-4 space-y-3 animate-pulse">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="space-y-2">
          <div className="h-3 bg-surface-3 rounded w-1/3" />
          <div className="h-8 bg-surface-3 rounded w-full" />
          <div className="h-3 bg-surface-3 rounded w-2/3" />
        </div>
      ))}
    </div>
  );
}
