// Persist a slim plan-results snapshot for /plan/[sessionId] and PDF export.
// Uses sessionStorage (same tab); no server schema change.

import type { BenchmarkScore, Parcel } from "@/lib/all_types";
import type { AccordSignatureData } from "@/lib/benchmark/accordSignature";
import type { CostSummaryPayload } from "@/components/map/useNegotiationSession";
import type { ImpactSummary } from "@/lib/benchmark/impactSummary";
import { buildImpactSummary } from "@/lib/benchmark/impactSummary";

const KEY_PREFIX = "cityloom-results:";
/** Durable browser archive (survives tab close). No server DB required for demos. */
const ARCHIVE_KEY = "cityloom-session-archive";

export interface CommittedSnap {
  agent: string;
  parcel_id: string;
  action: string;
  rationale: string;
  proposed_type?: string;
  proposed_height?: number;
  changed: boolean;
}

export interface CommissionEventSnap {
  id: string;
  kind: "start" | "conflict" | "resolution" | "commit" | "note";
  title: string;
  detail?: string;
  round?: number;
}

export interface PlanResultsSnapshot {
  sessionId: string;
  areaName: string;
  brief: string;
  createdAt: string;
  originalScore: BenchmarkScore | null;
  baselineScore: BenchmarkScore | null;
  multiagentScore: BenchmarkScore | null;
  costSummary: CostSummaryPayload | null;
  report: string | null;
  groundingClean: number;
  groundingWarned: number;
  revisionCycles: number;
  committed: CommittedSnap[];
  /** Minimal parcels for change gallery (id, type, height, centroid) */
  originalParcels: Array<{
    id: string;
    type: string;
    height: number;
    centroid: [number, number];
  }>;
  impact: ImpactSummary;
  commissionStory: CommissionEventSnap[];
  accordData: AccordSignatureData | null;
  citizenSupport: number;
  citizenTotal: number;
}

function slimSnapshot(snap: PlanResultsSnapshot): PlanResultsSnapshot {
  return {
    ...snap,
    report: snap.report ? snap.report.slice(0, 12000) : null,
    commissionStory: (snap.commissionStory ?? []).slice(0, 24),
    committed: (snap.committed ?? []).slice(0, 500),
    originalParcels: (snap.originalParcels ?? []).slice(0, 800),
  };
}

export function savePlanResults(snap: PlanResultsSnapshot): void {
  if (typeof window === "undefined") return;

  // Prefer a slim payload so hosted browsers don't hit quota and silently drop
  // the archive (plan story then shows "not found").
  const slim = slimSnapshot(snap);

  try {
    const raw = JSON.stringify(slim);
    sessionStorage.setItem(KEY_PREFIX + slim.sessionId, raw);
    sessionStorage.setItem(KEY_PREFIX + "latest", slim.sessionId);
  } catch (err) {
    console.warn("[plan-results] sessionStorage save failed", err);
  }

  // Also archive in localStorage so “New session” / new tabs can open the story
  try {
    const raw = JSON.stringify(slim);
    localStorage.setItem(KEY_PREFIX + slim.sessionId, raw);
    const list = listArchivedSessions();
    const next = [
      {
        sessionId: slim.sessionId,
        areaName: slim.areaName,
        brief: slim.brief.slice(0, 120),
        createdAt: slim.createdAt,
        scoreAfter:
          slim.impact?.scoreAfter ?? slim.multiagentScore?.total_score ?? null,
      },
      ...list.filter((e) => e.sessionId !== slim.sessionId),
    ].slice(0, 20);
    localStorage.setItem(ARCHIVE_KEY, JSON.stringify(next));
  } catch (err) {
    console.warn("[plan-results] localStorage save failed", err);
  }

  // Production-safe backup: Redis via API (best-effort; local still works offline)
  try {
    void fetch(`/api/cityloom/${encodeURIComponent(slim.sessionId)}/results`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(slim),
      keepalive: true,
    }).catch((err) => {
      console.warn("[plan-results] remote save failed", err);
    });
  } catch (err) {
    console.warn("[plan-results] remote save threw", err);
  }
}

/** Browser + server (Redis) load for plan story pages. */
export async function loadPlanResultsHybrid(
  sessionId: string
): Promise<PlanResultsSnapshot | null> {
  const local = loadPlanResultsAnywhere(sessionId);
  if (local) return local;

  if (typeof window === "undefined") return null;
  try {
    const res = await fetch(
      `/api/cityloom/${encodeURIComponent(sessionId)}/results`,
      { cache: "no-store" }
    );
    if (!res.ok) return loadLatestPlanResults();
    const remote = (await res.json()) as PlanResultsSnapshot;
    if (remote?.sessionId) {
      // Warm browser cache only (avoid re-POSTing to Redis)
      try {
        const raw = JSON.stringify(slimSnapshot(remote));
        sessionStorage.setItem(KEY_PREFIX + remote.sessionId, raw);
        sessionStorage.setItem(KEY_PREFIX + "latest", remote.sessionId);
        localStorage.setItem(KEY_PREFIX + remote.sessionId, raw);
      } catch {
        /* ignore */
      }
      return remote;
    }
  } catch (err) {
    console.warn("[plan-results] remote load failed", err);
  }
  return loadLatestPlanResults();
}

export interface ArchivedSessionMeta {
  sessionId: string;
  areaName: string;
  brief: string;
  createdAt: string;
  scoreAfter: number | null;
}

export function listArchivedSessions(): ArchivedSessionMeta[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(ARCHIVE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as ArchivedSessionMeta[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function loadPlanResults(
  sessionId: string
): PlanResultsSnapshot | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(KEY_PREFIX + sessionId);
    if (!raw) return null;
    return JSON.parse(raw) as PlanResultsSnapshot;
  } catch {
    return null;
  }
}

/** Load from sessionStorage first, then localStorage archive. */
export function loadPlanResultsAnywhere(
  sessionId: string
): PlanResultsSnapshot | null {
  const fromSession = loadPlanResults(sessionId);
  if (fromSession) return fromSession;
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(KEY_PREFIX + sessionId);
    if (!raw) return null;
    return JSON.parse(raw) as PlanResultsSnapshot;
  } catch {
    return null;
  }
}

export function loadLatestPlanResults(): PlanResultsSnapshot | null {
  if (typeof window === "undefined") return null;
  const id = sessionStorage.getItem(KEY_PREFIX + "latest");
  if (!id) return null;
  return loadPlanResults(id);
}

/** Build snapshot from live UI state pieces. */
export function buildPlanResultsSnapshot(args: {
  sessionId: string;
  areaName?: string;
  brief?: string;
  originalScore: BenchmarkScore | null;
  baselineScore: BenchmarkScore | null;
  multiagentScore: BenchmarkScore | null;
  costSummary: CostSummaryPayload | null;
  report: string | null;
  groundingClean: number;
  groundingWarned: number;
  revisionCycles: number;
  committed: CommittedSnap[];
  originalParcels: Parcel[];
  accordData: AccordSignatureData | null;
  citizenSupport: number;
  citizenTotal: number;
  eventLog?: Array<{
    type: string;
    agent: string;
    payload: Record<string, unknown>;
    round: number;
  }>;
}): PlanResultsSnapshot {
  const multi =
    args.multiagentScore ??
    ({
      total_score: 0,
      violations: 0,
      green_pct: 0,
      budget_used: 0,
      diversity_index: 0,
      coverage_score: 0,
      street_connectivity: 0,
      building_density: 0,
    } satisfies BenchmarkScore);
  const orig = args.originalScore ?? multi;

  const impact = buildImpactSummary({
    original: orig,
    multiagent: multi,
    baseline: args.baselineScore,
    originalParcels: args.originalParcels,
    committed: args.committed,
    groundingClean: args.groundingClean,
    groundingWarned: args.groundingWarned,
    areaName: args.areaName,
  });

  const commissionStory = buildCommissionStory(args.eventLog ?? []);

  return {
    sessionId: args.sessionId,
    areaName: args.areaName?.trim() || "Selected area",
    brief: args.brief?.trim() || "",
    createdAt: new Date().toISOString(),
    originalScore: args.originalScore,
    baselineScore: args.baselineScore,
    multiagentScore: args.multiagentScore,
    costSummary: args.costSummary,
    report: args.report,
    groundingClean: args.groundingClean,
    groundingWarned: args.groundingWarned,
    revisionCycles: args.revisionCycles,
    committed: args.committed,
    originalParcels: args.originalParcels.map((p) => ({
      id: p.id,
      type: p.type,
      height: p.height,
      centroid: p.centroid,
    })),
    impact,
    commissionStory,
    accordData: args.accordData,
    citizenSupport: args.citizenSupport,
    citizenTotal: args.citizenTotal,
  };
}

/** Live + post-commit commission story from event log (or feed-shaped events). */
export function buildCommissionStory(
  log: Array<{
    type: string;
    agent: string;
    payload?: Record<string, unknown>;
    summary?: string;
    round: number;
  }>
): CommissionEventSnap[] {
  const out: CommissionEventSnap[] = [];
  let i = 0;
  out.push({
    id: `s-${i++}`,
    kind: "start",
    title: "Commission opens",
    detail: "Specialists begin proposals on the shared map.",
  });

  for (const e of log) {
    const payload = e.payload ?? {};
    if (e.type === "conflict_raised") {
      const agents = (payload.agents_involved as string[]) ?? [];
      const ctype = String(payload.conflict_type ?? "disagreement");
      out.push({
        id: `c-${i++}`,
        kind: "conflict",
        title: "Disagreement on the map",
        detail: `${agents.join(" vs ") || e.agent} · ${ctype.replace(/_/g, " ")}`,
        round: e.round,
      });
    } else if (e.type === "resolution") {
      const method = String(payload.method ?? "decision");
      const winner = String(payload.winner ?? e.agent);
      out.push({
        id: `r-${i++}`,
        kind: "resolution",
        title: "Conflict settled",
        detail: `${winner} · via ${method.replace(/_/g, " ")}`,
        round: e.round,
      });
    } else if (e.type === "commit") {
      out.push({
        id: `k-${i++}`,
        kind: "commit",
        title: "Parcel locked into the plan",
        detail:
          String(payload.rationale ?? e.summary ?? "").slice(0, 120) ||
          undefined,
        round: e.round,
      });
    } else if (e.type === "negotiation_round") {
      out.push({
        id: `n-${i++}`,
        kind: "note",
        title: `Round ${e.round}`,
        detail: e.summary?.slice(0, 120),
        round: e.round,
      });
    }
  }

  // Cap story length for UI
  if (out.length > 14) {
    return [
      out[0],
      ...out.slice(1, 12),
      {
        id: "more",
        kind: "note",
        title: `…and ${out.length - 13} more steps`,
        detail: "Open the full transcript for every proposal.",
      },
    ];
  }
  return out;
}
