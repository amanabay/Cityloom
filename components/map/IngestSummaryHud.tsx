"use client";

// Post-ingest summary: what OSM layers landed, with counts.
// Surfaces the full ~15-layer set so the user can verify data quality.

import { useMemo, useState } from "react";
import { useCityStore } from "@/lib/cityStore";
import { layerManifest, getGroupById } from "@/lib/geo/layerManifest";
import { Z } from "./constants";

interface IngestSummaryHudProps {
  areaId: string | null;
  onOpenDataPanel?: () => void;
  onDismiss?: () => void;
}

export default function IngestSummaryHud({
  areaId,
  onOpenDataPanel,
  onDismiss,
}: IngestSummaryHudProps) {
  const areas = useCityStore((s) => s.areas);
  const area = areas.find((a) => a.id === areaId);
  const [collapsed, setCollapsed] = useState(false);

  const summary = useMemo(() => {
    if (!area || area.status !== "ready") return null;
    const rows: Array<{
      id: string;
      name: string;
      group: string;
      color: [number, number, number];
      count: number;
    }> = [];
    let total = 0;
    for (const layer of layerManifest.layers) {
      if (!layer.enabled) continue;
      const data = area.layerData.get(layer.id);
      const count =
        data?.clippedFeatures?.features?.length ??
        data?.features?.features?.length ??
        0;
      if (count === 0) continue;
      total += count;
      rows.push({
        id: layer.id,
        name: layer.name,
        group: layer.group,
        color: layer.color,
        count,
      });
    }
    rows.sort((a, b) => b.count - a.count);
    return { rows, total, layerCount: rows.length };
  }, [area]);

  if (!summary || summary.layerCount === 0) return null;

  return (
    <div
      className="absolute left-4 bottom-28 pointer-events-auto max-w-xs w-full"
      style={{ zIndex: Z.OVERLAY_LEGEND }}
    >
      <div className="glass-panel rounded-xl border border-border shadow-xl overflow-hidden">
        <div className="flex items-center gap-2 px-3 py-2 border-b border-border">
          <button
            type="button"
            className="flex-1 text-left min-w-0"
            onClick={() => setCollapsed((v) => !v)}
          >
            <p className="font-display text-[10px] uppercase tracking-wider text-muted">
              Data ingested
            </p>
            <p className="font-mono text-[11px] text-foreground">
              {summary.total.toLocaleString()} features · {summary.layerCount}{" "}
              layers
            </p>
          </button>
          <button
            type="button"
            onClick={() => onOpenDataPanel?.()}
            className="text-[9px] font-display uppercase tracking-wider px-2 py-1 rounded border border-border text-muted hover:text-foreground"
          >
            Details
          </button>
          {onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              className="text-muted hover:text-foreground text-xs px-1"
              aria-label="Dismiss"
            >
              ×
            </button>
          )}
        </div>
        {!collapsed && (
          <ul className="max-h-48 overflow-y-auto px-2 py-1.5 space-y-0.5">
            {summary.rows.slice(0, 12).map((r) => {
              const group = getGroupById(r.group as never);
              return (
                <li
                  key={r.id}
                  className="flex items-center gap-2 text-[10px] py-0.5"
                >
                  <span
                    className="w-2.5 h-2.5 rounded-sm shrink-0 border border-white/20"
                    style={{
                      background: `rgb(${r.color[0]},${r.color[1]},${r.color[2]})`,
                    }}
                  />
                  <span className="flex-1 truncate text-foreground">
                    {r.name}
                  </span>
                  <span className="font-mono text-muted tabular-nums">
                    {r.count.toLocaleString()}
                  </span>
                  {group && (
                    <span className="text-[8px] uppercase tracking-wider text-muted/70 w-14 truncate text-right">
                      {group.name.split(" ")[0]}
                    </span>
                  )}
                </li>
              );
            })}
            {summary.rows.length > 12 && (
              <li className="text-[9px] text-muted px-1 py-0.5">
                +{summary.rows.length - 12} more — open Details
              </li>
            )}
          </ul>
        )}
      </div>
    </div>
  );
}
