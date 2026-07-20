// DataInspector — shows ingested OSM data in a structured panel.
// Displays per-layer stats grouped by category, POI metrics, and data source info.

"use client";

import { useMemo, useState, useEffect, useRef } from "react";
import { useCityStore } from "@/lib/cityStore";
import { layerManifest, getGroupById } from "@/lib/geo/layerManifest";
import type { LayerData } from "@/lib/geo/types";
import { calculatePOIMetrics } from "@/lib/geo/metricsCalculator";
import { calculatePolygonArea } from "@/lib/geo/geometryUtils";

// ── Helpers ───────────────────────────────────────────────────────────────

function formatArea(areaKm2: number): string {
  const ha = areaKm2 * 100;
  if (areaKm2 < 0.01) return `${(areaKm2 * 1_000_000).toFixed(0)} m²`;
  if (areaKm2 < 1) return `${ha.toFixed(2)} ha`;
  return `${areaKm2.toFixed(3)} km²`;
}

function formatLength(totalLength: number): string {
  if (totalLength < 1000) return `${totalLength.toFixed(0)} m`;
  return `${(totalLength / 1000).toFixed(2)} km`;
}

function formatTimestamp(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" });
  } catch { return iso; }
}

function formatCount(v: number): string {
  if (v >= 1000) return `${(v / 1000).toFixed(1)}k`;
  return v.toLocaleString();
}

// ── DataInspector ─────────────────────────────────────────────────────────

interface DataInspectorProps {
  areaId: string | null;
}

export default function DataInspector({ areaId }: DataInspectorProps) {
  const areas = useCityStore((s) => s.areas);
  const hiddenLayerIds = useCityStore((s) => s.hiddenLayerIds);
  const toggleLayerHidden = useCityStore((s) => s.toggleLayerHidden);
  const area = areas.find((a) => a.id === areaId);
  const [showAllLayers, setShowAllLayers] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
  const autoExpandedRef = useRef(false);

  // Compute stats from layer data
  const groupStats = useMemo(() => {
    if (!area) return null;

    const layerData = area.layerData;
    const areaKm2 = calculatePolygonArea(area.polygon);

    // Group layers by their manifest group
    const groups: Record<
      string,
      {
        name: string;
        color: [number, number, number];
        layers: { id: string; name: string; color: [number, number, number]; data: LayerData }[];
        totalFeatures: number;
      }
    > = {};

    for (const layer of layerManifest.layers) {
      const data = layerData.get(layer.id);
      if (!data || !data.features?.features?.length) continue;

      const group = getGroupById(layer.group);
      if (!group) continue;

      if (!groups[layer.group]) {
        groups[layer.group] = {
          name: group.name,
          color: group.color,
          layers: [],
          totalFeatures: 0,
        };
      }

      groups[layer.group].layers.push({
        id: layer.id,
        name: layer.name,
        color: layer.color,
        data,
      });
      groups[layer.group].totalFeatures += data.features.features.length;
    }

    // Compute POI metrics
    const activeLayerData = new Map<string, LayerData>();
    for (const layer of layerManifest.layers) {
      const d = layerData.get(layer.id);
      if (d) activeLayerData.set(layer.id, d);
    }
    const poiMetrics = calculatePOIMetrics(activeLayerData, areaKm2);

    const totalFeatures = Array.from(layerData.values()).reduce(
      (sum, ld) => sum + (ld.features?.features?.length ?? 0),
      0
    );
    return { groups, areaKm2, poiMetrics, layerCount: activeLayerData.size, groupEntries: Object.entries(groups), totalFeatures };
  }, [area]);

  // Auto-expand the group with the most features (via useEffect, not in-memo mutation)
  useEffect(() => {
    if (!groupStats || autoExpandedRef.current) return;
    const { groupEntries: entries } = groupStats;
    if (entries.length === 0) return;
    const bestId = entries.sort(([, a], [, b]) => b.totalFeatures - a.totalFeatures)[0][0];
    setExpandedGroups(new Set([bestId]));
    autoExpandedRef.current = true;
  }, [groupStats]);

  if (!area || !groupStats) {
    return (
      <div className="p-4 text-xs text-muted text-center">
        No ingested data to display.
      </div>
    );
  }

  const { groups, areaKm2, poiMetrics, layerCount, groupEntries, totalFeatures } = groupStats;
  const visibleGroups = showAllLayers ? groupEntries : groupEntries.slice(0, 4);

  const toggleGroup = (groupId: string) => {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  };

  return (
    <div className="flex flex-col h-full bg-surface-1/95 border-l border-border text-xs overflow-y-auto text-foreground">
      {/* Header */}
      <div className="px-4 py-3 border-b border-border flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="font-display text-base font-semibold text-foreground tracking-wider uppercase">
            Data Inspector
          </h2>
          <p className="font-mono text-[10px] text-muted mt-0.5 truncate">
            {layerCount} layers · {formatCount(totalFeatures)} features · {formatArea(areaKm2)}
          </p>
        </div>
        <button
          onClick={() => {
            useCityStore.getState().removeArea(areaId!);
          }}
          title="Clear this area"
          className="shrink-0 px-2 py-1 text-[10px] font-medium rounded border transition-colors"
          style={{
            background: "rgba(193, 67, 43, 0.15)",
            color: "var(--redline)",
            borderColor: "rgba(193, 67, 43, 0.55)",
          }}
        >
          Clear
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-3 space-y-5">
        {/* ── POI Metrics Summary ── */}
        <section>
          <h3 className="font-display text-[11px] font-semibold text-foreground mb-2 uppercase tracking-widest">
            POI Analysis
          </h3>
          <div className="grid grid-cols-2 gap-2">
            <MetricCard label="Total POIs" value={formatCount(poiMetrics.totalCount)} />
            <MetricCard
              label="Density"
              value={`${poiMetrics.density.toFixed(1)}/km²`}
              sub={poiMetrics.density > 100 ? "Dense" : poiMetrics.density > 30 ? "Moderate" : "Sparse"}
            />
            <MetricCard
              label="Diversity Index"
              value={poiMetrics.diversityIndex.toFixed(2)}
              sub={poiMetrics.diversityLabel}
            />
            <MetricCard
              label="Coverage"
              value={`${poiMetrics.coverageScore.toFixed(0)}%`}
              sub={poiMetrics.coverageLabel}
            />
          </div>
        </section>

        {/* ── POI Category Breakdown ── */}
        {poiMetrics.categoryBreakdown.some((c) => c.count > 0) && (
          <section>
            <h3 className="font-display text-[11px] font-semibold text-foreground mb-2 uppercase tracking-widest">
              Categories
            </h3>
            <div className="space-y-2">
              {poiMetrics.categoryBreakdown
                .filter((c) => c.count > 0)
                .slice(0, 8)
                .map((cat) => {
                  const maxCount = Math.max(
                    ...poiMetrics.categoryBreakdown.map((c) => c.count)
                  );
                  const barPct = maxCount > 0 ? (cat.count / maxCount) * 100 : 0;
                  return (
                    <div key={cat.id}>
                      <div className="flex justify-between items-center mb-1">
                        <div className="flex items-center gap-2">
                          <div
                            className="w-2 h-2 rounded-sm shrink-0"
                            style={{
                              backgroundColor: `rgb(${cat.color.join(",")})`,
                            }}
                          />
                          <span className="text-[11px] text-foreground">{cat.name}</span>
                        </div>
                        <span className="font-mono text-[10px] text-muted">
                          {cat.count} ({cat.share.toFixed(0)}%)
                        </span>
                      </div>
                      <div className="h-2 bg-surface-2 rounded-full overflow-hidden">
                        <div
                          className="h-full rounded-full transition-all duration-300"
                          style={{
                            width: `${barPct}%`,
                            backgroundColor: `rgb(${cat.color.join(",")})`,
                            opacity: 0.7,
                          }}
                        />
                      </div>
                    </div>
                  );
                })}
            </div>
          </section>
        )}

        {/* ── Layer Stats by Group ── */}
        {visibleGroups.length > 0 && (
          <section>
            <h3 className="font-display text-[11px] font-semibold text-foreground mb-2 uppercase tracking-widest">
              Layers
            </h3>
            <div className="space-y-3">
              {visibleGroups.map(([groupId, group]) => (
                <div key={groupId}>
                  {/* Group header */}
                  <button
                    onClick={() => toggleGroup(groupId)}
                    className="flex items-center gap-2 w-full text-left mb-1"
                  >
                    <div
                      className="w-2.5 h-2.5 rounded-sm shrink-0"
                      style={{
                        backgroundColor: `rgb(${group.color.join(",")})`,
                      }}
                    />
                    <span className="font-display text-[11px] font-medium text-foreground tracking-wide">
                      {group.name}
                    </span>
                    <span className="font-mono text-[9px] text-muted ml-auto">
                      {group.layers.length} layers
                    </span>
                    <span className="text-[9px] text-muted">
                      {expandedGroups.has(groupId) ? "▼" : "▶"}
                    </span>
                  </button>

                  {/* Layer rows */}
                  {expandedGroups.has(groupId) && (
                    <div className="ml-4 space-y-1.5 border-l border-border pl-3">
                      {group.layers.map((layer) => {
                        const s = layer.data.stats;
                        const isVisible = !hiddenLayerIds.includes(layer.id);
                        return (
                          <div key={layer.id} className="py-1">
                            <label className="flex items-center gap-2 cursor-pointer select-none">
                              <input
                                type="checkbox"
                                checked={isVisible}
                                onChange={() => toggleLayerHidden(layer.id)}
                                className="w-3 h-3 rounded border-border bg-surface-2 cursor-pointer"
                                style={{ accentColor: "var(--accent)" }}
                              />
                              <div
                                className="w-1.5 h-1.5 rounded-full shrink-0"
                                style={{
                                  backgroundColor: `rgb(${layer.color.join(",")})`,
                                  opacity: isVisible ? 1 : 0.4,
                                }}
                              />
                              <span className={`text-[10px] ${isVisible ? "text-foreground" : "text-muted"}`}>
                                {layer.name}
                              </span>
                            </label>
                            <div className="flex gap-3 mt-0.5 font-mono text-[10px] text-muted pl-3.5">
                              {s && (
                                <>
                                  <span>
                                    Count:{" "}
                                    <span className="text-foreground">
                                      {formatCount(s.featureCount ?? 0)}
                                    </span>
                                  </span>
                                  {s.density !== undefined && (
                                    <span>
                                      Density:{" "}
                                      <span className="text-foreground">
                                        {s.density.toFixed(1)}/km²
                                      </span>
                                    </span>
                                  )}
                                  {s.totalLength !== undefined && (
                                    <span>
                                      Length:{" "}
                                      <span className="text-foreground">
                                        {formatLength(s.totalLength)}
                                      </span>
                                    </span>
                                  )}
                                  {s.coveredArea > 0 && (
                                    <span>
                                      Area:{" "}
                                      <span className="text-foreground">
                                        {formatArea(s.coveredArea / 1_000_000)}
                                      </span>
                                    </span>
                                  )}
                                </>
                              )}
                              {!s && <span className="text-muted">No stats</span>}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              ))}
            </div>

            {/* Show more/less toggle */}
            {groupEntries.length > 4 && (
              <button
                onClick={() => setShowAllLayers(!showAllLayers)}
                className="text-[10px] hover:underline mt-2"
                style={{ color: "var(--accent)" }}
              >
                {showAllLayers ? "Show fewer layers" : `Show all ${groupEntries.length} groups`}
              </button>
            )}
          </section>
        )}

        {/* ── Data Attribution ── */}
        <section className="border-t border-border pt-3 pb-2">
          <div className="font-mono text-[9px] text-muted leading-relaxed">
            <p>
              <span>Data Source:</span>{" "}
              <a
                href="https://www.openstreetmap.org/copyright"
                target="_blank"
                rel="noopener noreferrer"
                className="hover:underline"
                style={{ color: "var(--accent)" }}
              >
                OpenStreetMap
              </a>{" "}
              (Overpass API)
            </p>
            <p>
              <span>©</span> OpenStreetMap contributors
            </p>
            <p className="mt-1">
              <span>Queried:</span> {formatTimestamp(poiMetrics.timestamp)}
            </p>
          </div>
        </section>
      </div>
    </div>
  );
}

// ── Metric Card ───────────────────────────────────────────────────────────

function MetricCard({
  label,
  value,
  sub,
}: {
  label: string;
  value: string;
  sub?: string;
}) {
  return (
    <div className="bg-surface-2/60 rounded-md px-3 py-2 border border-border">
      <p className="font-display text-[9px] text-muted uppercase tracking-widest">{label}</p>
      <p className="font-mono text-sm font-semibold text-foreground mt-0.5">{value}</p>
      {sub && <p className="text-[9px] text-muted mt-0.5">{sub}</p>}
    </div>
  );
}
