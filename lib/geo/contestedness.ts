// Contestedness scoring — shared by the server priority-parcel selector
// and the client conflict heatmap layer.
//
// Scores every parcel by redevelopment contestedness:
//   adjacency score   (adjacent to ≥1 amenity/transit → higher)
//   centrality score  (close to the area centre → higher)
//   density score     (low current height relative to area average → higher)
//   type bonus        (empty / road parcels have maximum redevelopment potential)
//
// Used by:
//   lib/server/negotiationRunner.ts  — selectPriorityParcels
//   components/map/ConflictHeatmapLayer.ts — predictive base intensity

import type { Parcel } from "@/lib/all_types";

/** Top fraction of parcels all agents must hit — more overlap = more visible fights. */
export const CONTESTED_TOP_PCT = 0.2;
/** Hard cap on priority parcels (dense OSM areas otherwise explode prompts). */
export const MAX_PRIORITY_PARCELS = 12;

/**
 * Score a single parcel's redevelopment contestedness.
 * Higher = more likely to attract competing agent proposals.
 */
export function scoreContestedness(
  parcel: Parcel,
  allParcels: Parcel[],
  adjacency: Record<string, string[]>
): number {
  if (allParcels.length === 0) return 0;

  let score = 0;

  // 1. Adjacency to amenities / transit (any non-road, non-empty neighbour)
  const neighbours = adjacency[parcel.id] ?? [];
  const amenityNeighbours = neighbours.filter((nid) => {
    const n = allParcels.find((p) => p.id === nid);
    return n && n.type !== "road" && n.type !== "empty";
  });
  score += Math.min(amenityNeighbours.length * 0.4, 2.0);

  // 2. Centrality — distance from centroid of all parcels (inverted)
  const sumLng = allParcels.reduce((s, p) => s + p.centroid[0], 0) / allParcels.length;
  const sumLat = allParcels.reduce((s, p) => s + p.centroid[1], 0) / allParcels.length;
  const dx = (parcel.centroid[0] - sumLng) * Math.cos((sumLat * Math.PI) / 180) * 111_320;
  const dy = (parcel.centroid[1] - sumLat) * 111_320;
  const dist = Math.sqrt(dx * dx + dy * dy);
  // score 2 at distance 0, tapers to 0 at ~500m+
  score += Math.max(0, 2.0 - dist / 250);

  // 3. Redevelopment potential — low current height vs area average
  const avgHeight = allParcels.reduce((s, p) => s + p.height, 0) / allParcels.length;
  if (parcel.height < avgHeight * 0.6) score += 1.5;
  else if (parcel.height < avgHeight) score += 0.75;

  // 4. Bonus for "empty" or "road" parcels — maximum redevelopment potential
  if (parcel.type === "empty" || parcel.type === "road") score += 1.0;

  return score;
}

export interface ContestednessEntry {
  id: string;
  score: number;
  /** 0–1 relative to the max score in this batch. */
  normalized: number;
}

/**
 * Score every unlocked parcel and return sorted descending by score,
 * with normalized 0–1 values for visualization.
 */
export function scoreAllParcels(
  parcels: Parcel[],
  adjacency: Record<string, string[]>
): ContestednessEntry[] {
  if (parcels.length === 0) return [];

  const candidates = parcels.filter((p) => !p.locked);
  if (candidates.length === 0) return [];

  const raw = candidates.map((p) => ({
    id: p.id,
    score: scoreContestedness(p, parcels, adjacency),
  }));

  const maxScore = Math.max(...raw.map((r) => r.score), 1e-6);
  return raw
    .map((r) => ({
      id: r.id,
      score: r.score,
      normalized: r.score / maxScore,
    }))
    .sort((a, b) => b.score - a.score);
}

/**
 * Select the top CONTESTED_TOP_PCT% of parcels by contestedness score.
 * All domain agents are required to propose on these priority parcels.
 */
export function selectPriorityParcels(
  parcels: Parcel[],
  adjacency: Record<string, string[]>,
  topPct: number = CONTESTED_TOP_PCT
): string[] {
  const scored = scoreAllParcels(parcels, adjacency);
  if (scored.length === 0) return [];
  const topN = Math.min(
    MAX_PRIORITY_PARCELS,
    Math.max(1, Math.ceil(scored.length * topPct))
  );
  return scored.slice(0, topN).map((s) => s.id);
}

/**
 * Build a Map parcel_id → intensity (0–1) for the conflict heatmap.
 *
 * Combines:
 *   - Predictive contestedness (base, weight 0.4 when live conflicts exist)
 *   - Accumulated conflict hit counts from negotiation rounds
 *   - Multi-agent proposal contention (distinct agents proposing on same parcel)
 *
 * When no live conflicts yet, returns pure contestedness so the map still
 * previews "where the fight will be" after ingestion / session start.
 */
export function buildConflictIntensityMap(
  parcels: Parcel[],
  adjacency: Record<string, string[]>,
  conflictHits: Map<string, number> = new Map(),
  proposalAgentCounts: Map<string, number> = new Map()
): Map<string, number> {
  const contested = scoreAllParcels(parcels, adjacency);
  const baseById = new Map(contested.map((c) => [c.id, c.normalized]));

  const maxHits = Math.max(0, ...conflictHits.values());
  const maxAgents = Math.max(0, ...proposalAgentCounts.values());
  const hasLiveSignal = maxHits > 0 || maxAgents > 1;

  const out = new Map<string, number>();

  for (const p of parcels) {
    if (p.locked) continue;
    const base = baseById.get(p.id) ?? 0;
    const hitNorm = maxHits > 0 ? (conflictHits.get(p.id) ?? 0) / maxHits : 0;
    // Only count multi-agent contention (2+ agents on same parcel)
    const agentCount = proposalAgentCounts.get(p.id) ?? 0;
    const agentNorm =
      maxAgents > 1 ? Math.max(0, (agentCount - 1) / (maxAgents - 1)) : 0;

    let intensity: number;
    if (hasLiveSignal) {
      // Live negotiation: conflicts dominate, contention + base as secondary
      intensity = Math.min(1, 0.55 * hitNorm + 0.3 * agentNorm + 0.15 * base);
    } else {
      // Pre-negotiation: pure contestedness preview
      intensity = base;
    }

    // Drop near-zero noise so the layer stays clean
    if (intensity >= 0.05) {
      out.set(p.id, intensity);
    }
  }

  return out;
}
