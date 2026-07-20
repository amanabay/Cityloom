"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import {
  loadPlanResultsAnywhere,
  loadLatestPlanResults,
  type PlanResultsSnapshot,
} from "@/lib/results/sessionSnapshot";
import {
  markExpectMapRestore,
  saveCameraHint,
} from "@/lib/results/liveSessionPersist";
import AccordSignature from "@/components/map/AccordSignature";
import MarkdownBody from "@/components/map/MarkdownBody";
import { exportBenchmarkCSV } from "@/lib/benchmark/exportMetrics";
import type { BenchmarkRun } from "@/lib/all_types";
import { downloadPlanGeoJSON } from "@/lib/benchmark/exportPlan";
import {
  buildPlanPdfMetrics,
  downloadPlanPdf,
} from "@/lib/export/exportPlanPdf";
import ExpandablePillars from "@/components/map/ExpandablePillars";

function ScoreCell({
  label,
  value,
  emphasize,
}: {
  label: string;
  value: number | null | undefined;
  emphasize?: boolean;
}) {
  if (value == null || !Number.isFinite(value)) {
    return (
      <div className="text-center">
        <div className="text-[9px] uppercase tracking-wider text-muted">{label}</div>
        <div className="font-mono text-sm text-muted">—</div>
      </div>
    );
  }
  return (
    <div className="text-center">
      <div className="text-[9px] uppercase tracking-wider text-muted">{label}</div>
      <div
        className="font-mono text-lg font-semibold"
        style={{
          color: emphasize ? "var(--survey-green)" : "var(--foreground)",
        }}
      >
        {Math.round(value)}
      </div>
    </div>
  );
}

export default function PlanOutcomesPage() {
  const params = useParams();
  const router = useRouter();
  const sessionId = String(params.sessionId ?? "");
  const [snap, setSnap] = useState<PlanResultsSnapshot | null>(null);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);

  useEffect(() => {
    let found = loadPlanResultsAnywhere(sessionId);
    // Hosted: user may open /plan from another tab after archive settled
    if (!found) {
      found = loadLatestPlanResults();
      if (found && found.sessionId !== sessionId) {
        // Prefer exact id; only fall back when exact miss (stale URL)
        found = loadPlanResultsAnywhere(sessionId) ?? found;
      }
    }
    setSnap(found);
  }, [sessionId]);

  /** Return to map with camera/session restore (not default city). */
  const goBackToMap = useCallback(() => {
    markExpectMapRestore();
    const parcels = snap?.originalParcels ?? [];
    if (parcels.length > 0) {
      let minLng = Infinity;
      let minLat = Infinity;
      let maxLng = -Infinity;
      let maxLat = -Infinity;
      for (const p of parcels) {
        const [lng, lat] = p.centroid ?? [NaN, NaN];
        if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
        minLng = Math.min(minLng, lng);
        maxLng = Math.max(maxLng, lng);
        minLat = Math.min(minLat, lat);
        maxLat = Math.max(maxLat, lat);
      }
      if (Number.isFinite(minLng) && maxLng >= minLng) {
        saveCameraHint({
          longitude: (minLng + maxLng) / 2,
          latitude: (minLat + maxLat) / 2,
          zoom: 15.2,
        });
      }
    }
    router.push("/");
  }, [router, snap?.originalParcels]);

  const impact = snap?.impact;

  const pdfMetrics = useMemo(
    () =>
      buildPlanPdfMetrics({
        scoreAfter: impact?.scoreAfter ?? snap?.multiagentScore?.total_score,
        greenAfter: snap?.multiagentScore?.green_pct,
        scoreDelta: impact?.scoreDelta,
        groundingPct: impact?.groundingPct,
        transformedCount: impact?.transformedCount,
      }),
    [impact, snap]
  );

  const metricRows = useMemo(() => {
    if (!snap) return [];
    const o = snap.originalScore;
    const b = snap.baselineScore;
    const m = snap.multiagentScore;
    if (!m) return [];
    const rows: Array<{
      label: string;
      before: number | null;
      baseline: number | null;
      after: number;
      higherBetter: boolean;
    }> = [
      {
        label: "Total score",
        before: o?.total_score ?? null,
        baseline: b?.total_score ?? null,
        after: m.total_score,
        higherBetter: true,
      },
      {
        label: "Green space %",
        before: o?.green_pct ?? null,
        baseline: b?.green_pct ?? null,
        after: m.green_pct,
        higherBetter: true,
      },
      {
        label: "Walk / streets",
        before: o?.street_connectivity ?? null,
        baseline: b?.street_connectivity ?? null,
        after: m.street_connectivity,
        higherBetter: true,
      },
      {
        label: "Diversity",
        before: o?.diversity_index ?? null,
        baseline: b?.diversity_index ?? null,
        after: m.diversity_index,
        higherBetter: true,
      },
      {
        label: "Violations",
        before: o?.violations ?? null,
        baseline: b?.violations ?? null,
        after: m.violations,
        higherBetter: false,
      },
    ];
    return rows;
  }, [snap]);

  const exportCsv = () => {
    if (!snap?.multiagentScore) return;
    const run: BenchmarkRun = {
      brief_id: snap.brief.slice(0, 40) || snap.sessionId,
      baseline: snap.baselineScore ?? snap.originalScore ?? snap.multiagentScore,
      multiagent: snap.multiagentScore,
      revision_cycles: snap.revisionCycles,
      violations_diff:
        (snap.baselineScore ?? snap.originalScore)?.violations != null
          ? (snap.baselineScore ?? snap.originalScore)!.violations -
            snap.multiagentScore.violations
          : 0,
      baseline_cost: {
        tokens: snap.costSummary?.baseline.tokens ?? 0,
        api_calls: snap.costSummary?.baseline.api_calls ?? 0,
      },
      multiagent_cost: {
        tokens: snap.costSummary?.multiagent.tokens ?? 0,
        api_calls: snap.costSummary?.multiagent.api_calls ?? 0,
      },
    };
    exportBenchmarkCSV([run]);
  };

  const handleDownloadPdf = useCallback(async () => {
    if (!snap || !impact) return;
    setPdfBusy(true);
    setPdfError(null);
    const parcels = snap.originalParcels.map((p) => ({
      geometry: {
        type: "Polygon" as const,
        // centroid-only archive — PDF uses mini-map from committed types when possible
        coordinates: [
          [
            [p.centroid[0] - 0.00015, p.centroid[1] - 0.00012],
            [p.centroid[0] + 0.00015, p.centroid[1] - 0.00012],
            [p.centroid[0] + 0.00015, p.centroid[1] + 0.00012],
            [p.centroid[0] - 0.00015, p.centroid[1] + 0.00012],
            [p.centroid[0] - 0.00015, p.centroid[1] - 0.00012],
          ],
        ],
      },
      type: p.type,
      height: p.height,
      id: p.id,
    }));
    // Prefer committed type for after-state coloring
    const byId = new Map(snap.committed.map((c) => [c.parcel_id, c]));
    const afterParcels = parcels.map((p) => {
      const c = byId.get(p.id);
      return {
        ...p,
        type: c?.proposed_type ?? p.type,
        height: c?.proposed_height ?? p.height,
        changed: !!c?.changed,
      };
    });

    const { buildScoreStory } = await import("@/lib/benchmark/impactSummary");
    const scoreBits = [
      impact.plainOpening,
      buildScoreStory(impact),
      snap.baselineScore
        ? `Solo planner scored ${Math.round(snap.baselineScore.total_score)}.`
        : null,
      `${impact.transformedCount} parcels changed on the map.`,
    ]
      .filter(Boolean)
      .join(" ");

    const reportBits: string[] = [];
    if (impact.landUseChanges.length > 0) {
      reportBits.push(
        "Land use shifts: " +
          impact.landUseChanges
            .slice(0, 8)
            .map((c) =>
              c.added > 0
                ? `${c.label} +${c.added}`
                : `${c.label} −${c.removed}`
            )
            .join("; ")
      );
    }
    for (const p of impact.pillars.slice(0, 5)) {
      reportBits.push(`${p.label}: ${p.headline}`);
    }
    if (snap.report) {
      reportBits.push(String(snap.report).slice(0, 1200));
    }
    if (snap.commissionStory?.length) {
      reportBits.push(
        "Commission: " +
          snap.commissionStory
            .slice(0, 6)
            .map((e) => e.title + (e.detail ? ` — ${e.detail}` : ""))
            .filter(Boolean)
            .join(" · ")
      );
    }

    const result = await downloadPlanPdf({
      title: `Plan for ${snap.areaName}`,
      subtitle: [
        new Date(snap.createdAt).toLocaleDateString(),
        snap.brief?.slice(0, 100),
        "Cityloom commission",
      ]
        .filter(Boolean)
        .join(" · "),
      metrics: pdfMetrics,
      narrative: scoreBits,
      reportBody: reportBits.join("\n\n"),
      sourceCanvas: null,
      parcels: afterParcels,
      scoreBefore: impact.scoreBefore,
      scoreAfter: impact.scoreAfter,
    });
    if (!result.ok) setPdfError(result.error ?? "Export failed");
    setPdfBusy(false);
  }, [snap, impact, pdfMetrics]);

  if (!snap || !impact) {
    return (
      <div className="h-screen bg-background text-foreground flex flex-col items-center justify-center gap-4 p-6">
        <h1 className="font-display text-xl uppercase tracking-wider">
          Plan story not found
        </h1>
        <p className="text-sm text-muted max-w-md text-center">
          Results are saved in this browser after a commission finishes (and
          archived for later). Run a planning session on the map, then open this
          page from the certificate or Outcomes panel.
        </p>
        <button
          type="button"
          onClick={goBackToMap}
          className="px-4 py-2 rounded font-display text-xs uppercase tracking-wider text-accent-foreground"
          style={{ background: "var(--survey-green)" }}
        >
          Back to map
        </button>
      </div>
    );
  }

  const story = snap.commissionStory.slice(0, 5);
  const landUse = impact.landUseChanges.slice(0, 5);
  const pillars = impact.pillars;

  return (
    <div className="h-screen max-h-screen overflow-hidden bg-background text-foreground flex flex-col">
      <header className="shrink-0 border-b border-border px-4 py-2.5 flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1">
          <p className="font-mono text-[9px] uppercase tracking-[0.2em] text-muted">
            Cityloom · Plan summary
          </p>
          <h1
            className="font-display text-lg sm:text-xl font-bold uppercase tracking-wider truncate"
            style={{ color: "var(--survey-green)" }}
          >
            {snap.areaName}
          </h1>
          <p className="text-[11px] text-muted truncate max-w-2xl">
            {new Date(snap.createdAt).toLocaleString()}
            {snap.brief ? ` · ${snap.brief}` : ""}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 print:hidden">
          <button
            type="button"
            onClick={goBackToMap}
            className="px-2.5 py-1.5 text-[10px] font-display uppercase tracking-wider border border-border rounded text-muted hover:text-foreground"
          >
            ← Map
          </button>
          <button
            type="button"
            disabled={pdfBusy}
            onClick={handleDownloadPdf}
            className="px-2.5 py-1.5 text-[10px] font-display uppercase tracking-wider rounded text-accent-foreground disabled:opacity-50"
            style={{ background: "var(--survey-green)" }}
          >
            {pdfBusy ? "Preparing…" : "Download PDF"}
          </button>
          <button
            type="button"
            onClick={exportCsv}
            className="px-2.5 py-1.5 text-[10px] font-display uppercase tracking-wider border border-border rounded"
          >
            CSV
          </button>
          <button
            type="button"
            onClick={() =>
              downloadPlanGeoJSON({
                state: null,
                committedProposals: snap.committed,
                sessionId: snap.sessionId,
                brief: snap.brief,
              })
            }
            className="px-2.5 py-1.5 text-[10px] font-display uppercase tracking-wider border border-border rounded"
            style={{ borderColor: "var(--accent)", color: "var(--accent)" }}
          >
            GeoJSON
          </button>
        </div>
        {pdfError && (
          <p className="w-full text-[10px]" style={{ color: "var(--redline)" }}>
            {pdfError}
          </p>
        )}
      </header>

      <div className="flex-1 min-h-0 p-3 grid grid-cols-1 lg:grid-cols-12 gap-3 overflow-hidden">
        {/* Left: scores + narrative */}
        <div className="lg:col-span-5 flex flex-col gap-2 min-h-0 overflow-hidden">
          <section className="glass-panel rounded-lg p-3 shrink-0">
            <h2 className="font-display text-[10px] uppercase tracking-widest text-muted mb-2">
              Before → after scores
            </h2>
            <div className="grid grid-cols-3 gap-2 mb-3">
              <ScoreCell label="Before" value={impact.scoreBefore} />
              <ScoreCell
                label="Solo planner"
                value={snap.baselineScore?.total_score}
              />
              <ScoreCell
                label="Commission"
                value={impact.scoreAfter}
                emphasize
              />
            </div>
            <div className="overflow-hidden rounded border border-border">
              <table className="w-full text-[10px]">
                <thead>
                  <tr className="bg-surface-2/60 text-muted font-display uppercase tracking-wider">
                    <th className="text-left px-2 py-1 font-medium">Metric</th>
                    <th className="text-right px-2 py-1 font-medium">Before</th>
                    <th className="text-right px-2 py-1 font-medium">Solo</th>
                    <th className="text-right px-2 py-1 font-medium">After</th>
                    <th className="text-right px-2 py-1 font-medium">Δ</th>
                  </tr>
                </thead>
                <tbody>
                  {metricRows.map((row) => {
                    const delta =
                      row.before != null ? row.after - row.before : null;
                    const good =
                      delta == null
                        ? null
                        : row.higherBetter
                          ? delta >= 0
                          : delta <= 0;
                    return (
                      <tr key={row.label} className="border-t border-border/60">
                        <td className="px-2 py-1 text-muted">{row.label}</td>
                        <td className="px-2 py-1 text-right font-mono">
                          {row.before != null
                            ? Number(row.before).toFixed(
                                row.label.includes("%") ||
                                  row.label === "Diversity"
                                  ? 1
                                  : 0
                              )
                            : "—"}
                        </td>
                        <td className="px-2 py-1 text-right font-mono text-muted">
                          {row.baseline != null
                            ? Number(row.baseline).toFixed(
                                row.label.includes("%") ||
                                  row.label === "Diversity"
                                  ? 1
                                  : 0
                              )
                            : "—"}
                        </td>
                        <td className="px-2 py-1 text-right font-mono text-foreground">
                          {Number(row.after).toFixed(
                            row.label.includes("%") || row.label === "Diversity"
                              ? 1
                              : 0
                          )}
                        </td>
                        <td
                          className="px-2 py-1 text-right font-mono"
                          style={{
                            color:
                              good == null
                                ? "var(--muted)"
                                : good
                                  ? "var(--survey-green)"
                                  : "var(--redline)",
                          }}
                        >
                          {delta == null
                            ? "—"
                            : `${delta >= 0 ? "+" : ""}${delta.toFixed(1)}`}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          <section className="glass-panel rounded-lg p-3 flex-1 min-h-0 overflow-hidden flex flex-col">
            <h2 className="font-display text-[10px] uppercase tracking-widest text-muted mb-1">
              In plain language
            </h2>
            <p className="text-[12px] leading-snug">
              {impact.plainOpening}
            </p>
            <p className="text-[10px] text-muted mt-1 mb-0.5">
              Click a pillar to expand before → after numbers and what shifted.
            </p>
            <ExpandablePillars pillars={pillars} />
          </section>
        </div>

        {/* Center: changes + story */}
        <div className="lg:col-span-4 flex flex-col gap-2 min-h-0 overflow-hidden">
          <section className="glass-panel rounded-lg p-3 flex-1 min-h-0 overflow-hidden flex flex-col">
            <h2 className="font-display text-[10px] uppercase tracking-widest text-muted mb-1 shrink-0">
              What was added
            </h2>
            <p className="text-[10px] text-muted mb-1.5 shrink-0">
              {impact.transformedCount} of {impact.totalCommitted} parcels
              changed
            </p>
            <ul className="space-y-1 overflow-hidden">
              {landUse.length === 0 && (
                <li className="text-[11px] text-muted">
                  Land uses mostly reconfirmed.
                </li>
              )}
              {landUse.map((c) => (
                <li
                  key={c.type}
                  className="flex justify-between border-b border-border/60 py-1 font-mono text-[11px]"
                >
                  <span className="truncate">{c.label}</span>
                  <span
                    className="shrink-0 ml-2"
                    style={{
                      color:
                        c.net > 0
                          ? "var(--survey-green)"
                          : c.net < 0
                            ? "var(--redline)"
                            : "var(--muted)",
                    }}
                  >
                    {c.added > 0 ? `+${c.added}` : ""}
                    {c.added > 0 && c.removed > 0 ? " / " : ""}
                    {c.removed > 0 ? `−${c.removed}` : c.net === 0 ? "0" : ""}
                  </span>
                </li>
              ))}
            </ul>
          </section>

          <section className="glass-panel rounded-lg p-3 flex-1 min-h-0 overflow-hidden flex flex-col">
            <h2 className="font-display text-[10px] uppercase tracking-widest text-muted mb-1.5 shrink-0">
              Commission story
            </h2>
            <ol
              className="space-y-1.5 border-l-2 pl-2.5 overflow-hidden"
              style={{ borderColor: "var(--border)" }}
            >
              {story.map((e) => (
                <li key={e.id} className="min-w-0">
                  <div className="font-display text-[10px] uppercase tracking-wide text-foreground truncate">
                    {e.title}
                  </div>
                  {e.detail && (
                    <p className="text-[10px] text-muted leading-snug line-clamp-2">
                      {e.detail}
                    </p>
                  )}
                </li>
              ))}
            </ol>
          </section>
        </div>

        {/* Right: signature + decision note */}
        <div className="lg:col-span-3 flex flex-col gap-2 min-h-0 overflow-hidden">
          <section className="glass-panel rounded-lg p-2 flex flex-col items-center shrink-0 overflow-hidden">
            <h2 className="font-display text-[10px] uppercase tracking-widest text-muted mb-1">
              Accord signature
            </h2>
            {snap.accordData?.axes?.length ? (
              <AccordSignature data={snap.accordData} width={240} />
            ) : (
              <p className="text-[10px] text-muted py-8">
                Signature not available for this run
              </p>
            )}
            {impact.groundingPct != null && (
              <p className="font-mono text-[10px] text-muted mt-1 text-center">
                Evidence{" "}
                <span style={{ color: "var(--survey-green)" }}>
                  {impact.groundingPct}%
                </span>
              </p>
            )}
          </section>

          {snap.report && (
            <section className="glass-panel rounded-lg p-3 flex-1 min-h-0 overflow-hidden flex flex-col">
              <h2 className="font-display text-[10px] uppercase tracking-widest text-muted mb-1 shrink-0">
                Decision note
              </h2>
              <div className="flex-1 min-h-0 overflow-y-auto text-muted">
                <MarkdownBody
                  content={
                    snap.report.length > 1600
                      ? `${snap.report.slice(0, 1600)}\n\n…`
                      : snap.report
                  }
                  compact
                />
              </div>
            </section>
          )}

          <p className="text-[9px] font-mono text-muted shrink-0 px-1">
            Session {snap.sessionId.slice(0, 8)}… · saved in this browser
          </p>
        </div>
      </div>
    </div>
  );
}
