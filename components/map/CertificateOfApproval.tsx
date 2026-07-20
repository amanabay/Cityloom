"use client";

// Capstone "Certificate of Plan Approval" — shown at full session completion.
// Supplements (replaces in MapRenderer) the lighter CompletionOverlay with a
// unified civic certificate: Accord Signature, headline metrics, report blurb,
// grounding %, and export actions. Dismissible back to the working map.

import { useCallback, useMemo, useState } from "react";
import type { BenchmarkScore } from "@/lib/all_types";
import type { AccordSignatureData } from "@/lib/benchmark/accordSignature";
import type { CostSummaryPayload } from "@/components/map/useNegotiationSession";
import type { CommittedProposalLite } from "@/lib/benchmark/exportPlan";
import type { CityState } from "@/lib/all_types";
import AccordSignature from "./AccordSignature";
import { exportBenchmarkCSV } from "@/lib/benchmark/exportMetrics";
import { downloadPlanGeoJSON } from "@/lib/benchmark/exportPlan";
import type { BenchmarkRun } from "@/lib/all_types";
import { Z } from "./constants";
import Link from "next/link";
import { markExpectMapRestore } from "@/lib/results/liveSessionPersist";

export interface CertificateOfApprovalProps {
  areaName?: string;
  brief?: string;
  score: BenchmarkScore | null;
  baselineScore: BenchmarkScore | null;
  costSummary?: CostSummaryPayload | null;
  accordData: AccordSignatureData | null;
  report: string | null;
  groundingClean: number;
  groundingWarned: number;
  revisionCycles: number;
  proposals: number;
  citizenSupport: number;
  citizenTotal: number;
  planState?: CityState | null;
  committedProposals?: CommittedProposalLite[];
  sessionId?: string | null;
  onClose: () => void;
  onViewReport: () => void;
  onNewAnalysis: () => void;
  /** Optional: open Baseline vs Negotiated lens */
  onOpenBaselineLens?: () => void;
  baselineLensReady?: boolean;
  /** One-click plan PDF download */
  onDownloadPdf?: () => void;
}

/** Pull first ~2–3 sentences / short paragraph from markdown report. */
export function condenseReportSummary(report: string | null): string {
  if (!report?.trim()) {
    return "The multi-agent commission negotiated a committed parcel plan under shared constraints. Open the full decision report for conflict history and metric detail.";
  }
  // Prefer Executive Summary section if present
  const exec = report.match(
    /##\s*Executive Summary\s*\n+([\s\S]*?)(?=\n##|\n#|$)/i
  );
  let body = (exec?.[1] ?? report).replace(/[#*_`>|]/g, " ").replace(/\s+/g, " ").trim();
  // Sentence split
  const sentences = body.match(/[^.!?]+[.!?]+/g) ?? [body];
  const take = sentences.slice(0, 3).join(" ").trim();
  if (take.length > 420) return take.slice(0, 400).trimEnd() + "…";
  return take || body.slice(0, 400);
}

export default function CertificateOfApproval({
  areaName,
  brief,
  score,
  baselineScore,
  costSummary,
  accordData,
  report,
  groundingClean,
  groundingWarned,
  revisionCycles,
  proposals,
  citizenSupport,
  citizenTotal,
  planState,
  committedProposals,
  sessionId,
  onClose,
  onViewReport,
  onNewAnalysis,
  onOpenBaselineLens,
  baselineLensReady,
  onDownloadPdf,
}: CertificateOfApprovalProps) {
  const [exiting, setExiting] = useState(false);
  const issuedAt = useMemo(() => new Date().toLocaleString(), []);
  const summary = useMemo(() => condenseReportSummary(report), [report]);

  const groundingTotal = groundingClean + groundingWarned;
  const groundingPct =
    groundingTotal > 0
      ? Math.round((groundingClean / groundingTotal) * 100)
      : null;

  const scoreDelta =
    score && baselineScore
      ? score.total_score - baselineScore.total_score
      : null;
  const violationsDelta =
    score && baselineScore
      ? score.violations - baselineScore.violations
      : null;

  const handleExit = useCallback(
    (action: () => void) => {
      if (exiting) return;
      setExiting(true);
      setTimeout(action, 200);
    },
    [exiting]
  );

  const handleExportCsv = () => {
    if (!score) return;
    const run: BenchmarkRun = {
      brief_id: brief?.slice(0, 40) || sessionId || "session",
      baseline: baselineScore ?? score,
      multiagent: score,
      revision_cycles: revisionCycles,
      violations_diff:
        baselineScore != null
          ? baselineScore.violations - score.violations
          : 0,
      baseline_cost: {
        tokens: costSummary?.baseline.tokens ?? 0,
        api_calls: costSummary?.baseline.api_calls ?? 0,
      },
      multiagent_cost: {
        tokens: costSummary?.multiagent.tokens ?? 0,
        api_calls: costSummary?.multiagent.api_calls ?? 0,
      },
    };
    exportBenchmarkCSV([run]);
  };

  const handleExportGeoJSON = () => {
    downloadPlanGeoJSON({
      state: planState ?? null,
      committedProposals: committedProposals ?? [],
      sessionId: sessionId ?? undefined,
      brief,
    });
  };

  const supportPct =
    citizenTotal > 0
      ? Math.round((citizenSupport / citizenTotal) * 100)
      : null;

  return (
    <div
      className={`absolute inset-0 flex items-center justify-center transition-all duration-200 ${
        exiting ? "bg-black/0 backdrop-blur-0" : "bg-black/70 backdrop-blur-sm"
      }`}
      style={{ zIndex: Z.OVERLAY_DIALOG }}
    >
      <div
        className={`w-full max-w-3xl mx-3 max-h-[92vh] overflow-y-auto bg-surface-1 border-2 rounded-sm shadow-2xl transition-all duration-200 ${
          exiting ? "scale-95 opacity-0" : "scale-100 opacity-100"
        }`}
        style={{
          borderColor: "rgba(76, 122, 94, 0.65)",
          boxShadow: "0 0 0 1px rgba(214,162,76,0.25), 0 24px 48px rgba(0,0,0,0.45)",
        }}
      >
        {/* Certificate header */}
        <div
          className="px-6 py-5 border-b relative overflow-hidden"
          style={{
            borderColor: "rgba(76, 122, 94, 0.45)",
            background:
              "linear-gradient(135deg, rgba(76,122,94,0.18) 0%, rgba(22,50,79,0.4) 55%, rgba(214,162,76,0.12) 100%)",
          }}
        >
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <p className="font-mono text-[9px] uppercase tracking-[0.2em] text-muted mb-1">
                Cityloom · Parcel Arbitration Protocol
              </p>
              <h2
                className="font-display text-2xl sm:text-3xl font-bold tracking-wider uppercase leading-tight"
                style={{ color: "var(--survey-green)" }}
              >
                Plan Approved
              </h2>
              <p className="font-display text-sm text-foreground/90 mt-1 tracking-wide">
                Cityloom Planning Summary
              </p>
              <p className="font-mono text-[10px] text-muted mt-2">
                {areaName ? `Area: ${areaName}` : "Area: selected district"}
                {" · "}
                Issued {issuedAt}
              </p>
              {brief && (
                <p className="text-[11px] text-muted mt-1 line-clamp-2 max-w-xl">
                  Brief: {brief}
                </p>
              )}
            </div>
            {/* Stamp / seal */}
            <div
              className="shrink-0 w-20 h-20 rounded-full border-2 flex flex-col items-center justify-center rotate-[-8deg]"
              style={{
                borderColor: "var(--accent)",
                color: "var(--accent)",
                background: "rgba(214,162,76,0.08)",
              }}
            >
              <span className="font-display text-[10px] uppercase tracking-widest">
                Seal
              </span>
              <span className="font-display text-lg font-bold leading-none">
                ✓
              </span>
              <span className="font-mono text-[7px] uppercase">Committed</span>
            </div>
          </div>
        </div>

        <div className="px-6 py-5 grid grid-cols-1 md:grid-cols-[1fr_auto] gap-6">
          {/* Narrative + metrics */}
          <div className="space-y-4 min-w-0">
            <div>
              <h3 className="font-display text-[10px] uppercase tracking-widest text-muted mb-1.5">
                Commission finding
              </h3>
              <p className="text-[12px] leading-relaxed text-foreground">
                {summary}
              </p>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <Metric
                label="Score Δ vs base"
                value={
                  scoreDelta != null
                    ? `${scoreDelta >= 0 ? "+" : ""}${scoreDelta.toFixed(0)}`
                    : score
                      ? score.total_score.toFixed(0)
                      : "—"
                }
                sub={
                  score && baselineScore
                    ? `${score.total_score.toFixed(0)} vs ${baselineScore.total_score.toFixed(0)}`
                    : "multi-agent"
                }
                good={scoreDelta == null || scoreDelta >= 0}
              />
              <Metric
                label="Violations"
                value={
                  score
                    ? String(score.violations)
                    : "—"
                }
                sub={
                  violationsDelta != null
                    ? `${violationsDelta <= 0 ? "" : "+"}${violationsDelta} vs base`
                    : "rules engine"
                }
                good={score != null && score.violations === 0}
              />
              <Metric
                label="Revision cycles"
                value={String(revisionCycles)}
                sub="negotiation rounds"
              />
              <Metric
                label="Est. cost"
                value={
                  costSummary
                    ? `$${costSummary.multiagent.estimated_usd.toFixed(3)}`
                    : "—"
                }
                sub={
                  costSummary
                    ? `${costSummary.multiagent.tokens.toLocaleString()} tok`
                    : "session"
                }
              />
            </div>

            <div className="flex flex-wrap gap-3 text-[11px]">
              {groundingPct != null && (
                <div
                  className="px-3 py-2 rounded border"
                  style={{
                    borderColor: "rgba(76,122,94,0.5)",
                    background: "rgba(76,122,94,0.12)",
                  }}
                >
                  <span className="font-display text-[9px] uppercase tracking-widest text-muted block">
                    Grounding confidence
                  </span>
                  <span
                    className="font-mono text-xl font-semibold"
                    style={{ color: "var(--survey-green)" }}
                  >
                    {groundingPct}%
                  </span>
                  <span className="font-mono text-[9px] text-muted ml-1">
                    ({groundingClean}/{groundingTotal} verified citations)
                  </span>
                </div>
              )}
              <div className="px-3 py-2 rounded border border-border bg-surface-2/50">
                <span className="font-display text-[9px] uppercase tracking-widest text-muted block">
                  Proposals committed
                </span>
                <span className="font-mono text-xl font-semibold text-foreground">
                  {proposals}
                </span>
              </div>
              {supportPct != null && (
                <div className="px-3 py-2 rounded border border-border bg-surface-2/50">
                  <span className="font-display text-[9px] uppercase tracking-widest text-muted block">
                    Citizen support
                  </span>
                  <span className="font-mono text-xl font-semibold text-foreground">
                    {supportPct}%
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Large Accord Signature */}
          <div className="flex flex-col items-center justify-center">
            {accordData ? (
              <>
                <p className="font-display text-[9px] uppercase tracking-widest text-muted mb-1">
                  Accord Signature
                </p>
                <AccordSignature data={accordData} width={300} />
              </>
            ) : (
              <div className="w-[280px] h-[280px] flex items-center justify-center border border-dashed border-border text-[10px] text-muted font-mono">
                Signature computing…
              </div>
            )}
          </div>
        </div>

        {/* Exports + actions */}
        <div
          className="px-6 py-4 border-t flex flex-col sm:flex-row flex-wrap gap-2 items-stretch sm:items-center"
          style={{ borderColor: "var(--border)" }}
        >
          {sessionId && (
            <Link
              href={`/plan/${sessionId}`}
              className="px-3 py-2 text-[11px] font-display uppercase tracking-wider rounded text-center text-accent-foreground"
              style={{ background: "var(--survey-green)" }}
              onClick={() => {
                markExpectMapRestore();
                onClose();
              }}
            >
              Full plan story
            </Link>
          )}
          {onDownloadPdf && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onDownloadPdf();
              }}
              className="px-3 py-2 text-[11px] font-display uppercase tracking-wider rounded border transition-colors"
              style={{
                borderColor: "var(--accent)",
                color: "var(--accent)",
                background: "rgba(214,162,76,0.1)",
              }}
            >
              Download PDF
            </button>
          )}
          <button
            type="button"
            onClick={handleExportGeoJSON}
            disabled={!committedProposals?.length}
            className="px-3 py-2 text-[11px] font-display uppercase tracking-wider rounded border transition-colors disabled:opacity-40 border-border text-foreground"
          >
            Export GeoJSON
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={!score}
            className="px-3 py-2 text-[11px] font-display uppercase tracking-wider rounded border border-border text-foreground bg-surface-2 hover:bg-surface-3 disabled:opacity-40"
          >
            Export CSV
          </button>
          {baselineLensReady && onOpenBaselineLens && (
            <button
              type="button"
              onClick={() =>
                handleExit(() => {
                  onClose();
                  onOpenBaselineLens();
                })
              }
              className="px-3 py-2 text-[11px] font-display uppercase tracking-wider rounded border border-border text-muted hover:text-foreground"
            >
              Open Base↔Neg lens
            </button>
          )}
          <div className="flex-1" />
          {report && (
            <button
              type="button"
              onClick={() => handleExit(onViewReport)}
              className="px-4 py-2 text-[11px] font-display uppercase tracking-wider rounded text-foreground"
              style={{ background: "var(--survey-green)" }}
            >
              Full report
            </button>
          )}
          <button
            type="button"
            onClick={() => handleExit(onNewAnalysis)}
            className="px-3 py-2 text-[11px] font-display uppercase tracking-wider rounded border border-border bg-surface-2 text-foreground"
          >
            New analysis
          </button>
          <button
            type="button"
            onClick={() => handleExit(onClose)}
            className="px-3 py-2 text-[11px] font-display uppercase tracking-wider text-muted hover:text-foreground"
          >
            Return to map
          </button>
        </div>
      </div>
    </div>
  );
}

function Metric({
  label,
  value,
  sub,
  good,
}: {
  label: string;
  value: string;
  sub: string;
  good?: boolean;
}) {
  return (
    <div className="rounded border border-border bg-surface-2/60 px-2.5 py-2">
      <div className="font-display text-[8px] uppercase tracking-widest text-muted">
        {label}
      </div>
      <div
        className="font-mono text-lg font-semibold leading-tight"
        style={{
          color: good === false ? "var(--redline)" : good ? "var(--survey-green)" : "var(--foreground)",
        }}
      >
        {value}
      </div>
      <div className="font-mono text-[9px] text-muted">{sub}</div>
    </div>
  );
}
