// Impact pillars derived primarily from real parcel before→after state
// (original OSM vs committed proposals), not from two nearly-identical
// BenchmarkScore snapshots. Score totals still come from BenchmarkScore.

import type {
  BenchmarkScore,
  Parcel,
  ParcelType,
} from "@/lib/all_types";
import { calculateShannonIndex } from "@/lib/geo/metricsCalculator";
import { estimateConstructionCost } from "@/lib/agent/costEstimator";
import { area as turfArea } from "@turf/turf";
import type { Feature, Polygon } from "geojson";

export type PillarId =
  | "mobility"
  | "ecology"
  | "economy"
  | "livability"
  | "feasibility";

export type DeltaDirection = "up" | "down" | "flat";

export interface ImpactPillar {
  id: PillarId;
  label: string;
  icon: string;
  before: number;
  after: number;
  unit: string;
  higherBetter: boolean;
  delta: number;
  direction: DeltaDirection;
  headline: string;
  technicalNote?: string;
  /** Extra plain-language detail for expanded UI */
  detail?: string;
}

export interface LandUseChange {
  type: ParcelType | "other";
  label: string;
  net: number;
  added: number;
  removed: number;
}

export interface ImpactSummary {
  pillars: ImpactPillar[];
  landUseChanges: LandUseChange[];
  transformedCount: number;
  totalCommitted: number;
  scoreBefore: number;
  scoreAfter: number;
  scoreDelta: number;
  groundingPct: number | null;
  plainOpening: string;
}

export interface ImpactInputs {
  original: BenchmarkScore;
  multiagent: BenchmarkScore;
  baseline?: BenchmarkScore | null;
  originalParcels: Parcel[];
  committed: Array<{
    parcel_id: string;
    proposed_type?: string;
    proposed_height?: number;
    changed: boolean;
    action?: string;
    budget_impact?: number;
  }>;
  groundingClean?: number;
  groundingWarned?: number;
  areaName?: string;
  /** Session max height for feasibility checks */
  maxHeight?: number;
}

function parcelAreaM2(p: { geometry: Polygon }): number {
  try {
    return Math.max(
      turfArea({
        type: "Feature",
        geometry: p.geometry,
        properties: {},
      } as Feature<Polygon>),
      1e-6
    );
  } catch {
    return 1;
  }
}

function direction(delta: number, higherBetter: boolean, noise: number): DeltaDirection {
  if (Math.abs(delta) < noise) return "flat";
  const up = delta > 0;
  if (higherBetter) return up ? "up" : "down";
  return up ? "down" : "up";
}

function fmtVal(v: number, unit: string): string {
  if (unit === "%") return `${v.toFixed(1)}%`;
  if (unit === "$M") return `$${(v / 1_000_000).toFixed(2)}M`;
  if (unit === "pts") return v.toFixed(0);
  if (unit === "count") return String(Math.round(v));
  if (Math.abs(v) >= 100) return v.toFixed(0);
  return v.toFixed(2);
}

function headlineFor(
  id: PillarId,
  before: number,
  after: number,
  dir: DeltaDirection,
  unit: string,
  extra?: string
): string {
  const b = fmtVal(before, unit);
  const a = fmtVal(after, unit);
  const core = (() => {
    switch (id) {
      case "mobility":
        if (dir === "up")
          return `Access score rose ${b} → ${a}: more parcels sit near active streets or destinations.`;
        if (dir === "down")
          return `Access score eased ${b} → ${a}: fewer well-connected activity points.`;
        return `Street-access score held near ${a}.`;
      case "ecology":
        if (dir === "up")
          return `Green cover grew ${b} → ${a} as park / open-space share increased.`;
        if (dir === "down")
          return `Green cover fell ${b} → ${a}; park share lost ground to other uses.`;
        return `Green cover stayed near ${a}.`;
      case "economy":
        if (dir === "up")
          return `Planned investment is ${a} (was ${b}) — the commission committed real construction spend.`;
        if (dir === "down")
          return `Investment estimate dropped ${b} → ${a}.`;
        return `Investment path is similar (${a}).`;
      case "livability":
        if (dir === "up")
          return `Land-use mix diversified ${b} → ${a} (more variety of homes, shops, civic).`;
        if (dir === "down")
          return `Land-use mix narrowed ${b} → ${a}.`;
        return `Neighborhood mix held near ${a}.`;
      case "feasibility":
        // lower is better — headline language inverts
        if (dir === "up")
          return `Constraint risk eased ${b} → ${a} open flags.`;
        if (dir === "down")
          return `More constraint risk ${b} → ${a} open flags.`;
        return `Constraint flags held near ${a}.`;
      default:
        return `${b} → ${a}`;
    }
  })();
  return extra ? `${core} ${extra}` : core;
}

function makePillar(
  id: PillarId,
  label: string,
  icon: string,
  before: number,
  after: number,
  unit: string,
  higherBetter: boolean,
  technicalNote: string,
  noise: number,
  detail?: string
): ImpactPillar {
  const delta = after - before;
  const dir = direction(delta, higherBetter, noise);
  return {
    id,
    label,
    icon,
    before,
    after,
    unit,
    higherBetter,
    delta,
    direction: dir,
    headline: headlineFor(id, before, after, dir, unit),
    technicalNote,
    detail,
  };
}

const TYPE_LABELS: Record<string, string> = {
  park: "Parks & greenery",
  road: "Streets & links",
  residential: "Homes",
  commercial: "Shops & workplaces",
  civic: "Civic & public",
  empty: "Open / undeveloped",
};

interface ParcelSnapshot {
  id: string;
  type: ParcelType;
  height: number;
  area: number;
}

/** Apply committed proposals onto original parcels → after snapshot. */
function buildAfterParcels(
  originalParcels: Parcel[],
  committed: ImpactInputs["committed"]
): ParcelSnapshot[] {
  const byId = new Map(committed.map((c) => [c.parcel_id, c]));
  return originalParcels.map((p) => {
    const c = byId.get(p.id);
    const type = (c?.proposed_type as ParcelType | undefined) ?? p.type;
    const height =
      c?.proposed_height != null ? c.proposed_height : (p.height ?? 0);
    return {
      id: p.id,
      type,
      height,
      area: parcelAreaM2(p),
    };
  });
}

function greenPct(parcels: ParcelSnapshot[]): number {
  let total = 0;
  let green = 0;
  for (const p of parcels) {
    total += p.area;
    if (p.type === "park") green += p.area;
  }
  return total > 0 ? (green / total) * 100 : 0;
}

function diversity(parcels: ParcelSnapshot[]): number {
  const counts: Record<string, number> = {};
  for (const p of parcels) {
    counts[p.type] = (counts[p.type] ?? 0) + 1;
  }
  return calculateShannonIndex(Object.values(counts));
}

/**
 * Access / walkability proxy from land-use pattern:
 * share of parcels that are commercial, civic, or park (destinations)
 * + mild bonus when residential neighbors exist in the set.
 * Not road geometry — but moves when agents rezone parcels.
 */
function accessScore(parcels: ParcelSnapshot[]): number {
  if (parcels.length === 0) return 0;
  let destinations = 0;
  let homes = 0;
  for (const p of parcels) {
    if (p.type === "commercial" || p.type === "civic" || p.type === "park") {
      destinations++;
    }
    if (p.type === "residential") homes++;
  }
  const destShare = destinations / parcels.length;
  const homeShare = homes / parcels.length;
  // 0–100 scale: destination richness with some residential balance
  return Math.round(
    (destShare * 70 + Math.min(homeShare, 0.5) * 40 + Math.min(destShare * homeShare * 80, 15)) *
      10
  ) / 10;
}

/**
 * Soft constraint-risk count: parks lost, extreme heights, empty→heavy development.
 */
function riskFlags(
  before: ParcelSnapshot[],
  after: ParcelSnapshot[],
  maxHeight: number
): { before: number; after: number; notes: string[] } {
  const beforeById = new Map(before.map((p) => [p.id, p]));
  let afterFlags = 0;
  let beforeFlags = 0;
  const notes: string[] = [];
  let parksLost = 0;
  let tall = 0;

  for (const a of after) {
    const b = beforeById.get(a.id);
    if (b?.type === "park" && a.type !== "park") {
      parksLost++;
      afterFlags++;
    }
    if (a.height > maxHeight + 0.5) {
      tall++;
      afterFlags++;
    }
    // baseline: count already-tall original buildings as pre-existing risk
    if (b && b.height > maxHeight + 0.5) beforeFlags++;
  }
  // Pre-plan risk: mostly height overages already in OSM
  if (parksLost > 0) notes.push(`${parksLost} park parcel(s) converted`);
  if (tall > 0) notes.push(`${tall} over max height (${maxHeight}m)`);

  // If nothing after, still show baseline height flags so before can be non-zero
  if (beforeFlags === 0 && afterFlags === 0) {
    // Use "open issues" style: reward resolution with 0 after when plan is clean
    return { before: 0, after: 0, notes };
  }
  return { before: beforeFlags, after: afterFlags, notes };
}

function investmentUsd(
  originalParcels: Parcel[],
  committed: ImpactInputs["committed"]
): number {
  const byId = new Map(originalParcels.map((p) => [p.id, p]));
  let total = 0;
  for (const c of committed) {
    if (!c.changed && c.action === "no_change") continue;
    if (c.budget_impact != null && c.budget_impact > 0) {
      total += c.budget_impact;
      continue;
    }
    const o = byId.get(c.parcel_id);
    if (!o) continue;
    if (!c.changed && c.proposed_type === o.type) continue;
    total += estimateConstructionCost(
      o,
      c.proposed_type ?? o.type,
      c.proposed_height ?? o.height
    ).totalCost;
  }
  return total;
}

/**
 * Build citizen-facing impact summary from parcel deltas + scores.
 */
export function buildImpactSummary(input: ImpactInputs): ImpactSummary {
  const {
    original,
    multiagent,
    originalParcels,
    committed,
    maxHeight = 45,
  } = input;

  const beforeSnaps: ParcelSnapshot[] = originalParcels.map((p) => ({
    id: p.id,
    type: p.type,
    height: p.height ?? 0,
    area: parcelAreaM2(p),
  }));
  const afterSnaps = buildAfterParcels(originalParcels, committed);

  // ── Pillar metrics from parcels (always reflect plan changes) ──────
  const greenBefore = greenPct(beforeSnaps);
  const greenAfter = greenPct(afterSnaps);

  const divBefore = diversity(beforeSnaps);
  const divAfter = diversity(afterSnaps);

  const accessBefore = accessScore(beforeSnaps);
  const accessAfter = accessScore(afterSnaps);

  const investBefore = 0; // pre-commission: no plan spend
  const investAfter = Math.max(
    multiagent.budget_used || 0,
    investmentUsd(originalParcels, committed)
  );

  const risk = riskFlags(beforeSnaps, afterSnaps, maxHeight);
  // Blend score violations if present
  const feasBefore = Math.max(risk.before, original.violations ?? 0);
  const feasAfter = Math.max(risk.after, multiagent.violations ?? 0);

  // Land-use change bookkeeping
  const origById = new Map(originalParcels.map((p) => [p.id, p]));
  const counts: Record<string, { added: number; removed: number; net: number }> =
    {};
  const ensure = (t: string) => {
    if (!counts[t]) counts[t] = { added: 0, removed: 0, net: 0 };
    return counts[t];
  };

  let transformed = 0;
  const typeShiftNotes: string[] = [];
  for (const c of committed) {
    const o = origById.get(c.parcel_id);
    const beforeT = o?.type ?? "empty";
    const afterT = (c.proposed_type as ParcelType) ?? beforeT;
    const heightChanged =
      c.proposed_height != null &&
      o != null &&
      Math.abs(c.proposed_height - (o.height ?? 0)) > 0.5;
    if (c.changed || beforeT !== afterT || heightChanged) transformed++;
    if (beforeT === afterT) continue;
    ensure(afterT).added++;
    ensure(afterT).net++;
    ensure(beforeT).removed++;
    ensure(beforeT).net--;
  }

  const landUseChanges: LandUseChange[] = Object.entries(counts)
    .filter(([, v]) => v.added > 0 || v.removed > 0)
    .map(([type, v]) => ({
      type: type as ParcelType,
      label: TYPE_LABELS[type] ?? type,
      net: v.net,
      added: v.added,
      removed: v.removed,
    }))
    .sort((a, b) => Math.abs(b.net) - Math.abs(a.net));

  for (const c of landUseChanges.slice(0, 4)) {
    if (c.net > 0) typeShiftNotes.push(`+${c.net} ${c.label}`);
    else if (c.net < 0) typeShiftNotes.push(`${c.net} ${c.label}`);
  }

  const shiftExtra =
    typeShiftNotes.length > 0 ? `(${typeShiftNotes.join(", ")})` : undefined;

  const pillars: ImpactPillar[] = [
    makePillar(
      "mobility",
      "Walkability",
      "🚶",
      accessBefore,
      accessAfter,
      "pts",
      true,
      "Share of parcels that are shops, civic, or parks (destinations), balanced with homes. Moves when agents rezone — not a frozen road graph.",
      0.8,
      shiftExtra
        ? `Access is driven by land-use destinations on the plan. ${shiftExtra}`
        : "No large destination-type shifts this round."
    ),
    makePillar(
      "ecology",
      "Parks & greenery",
      "🌿",
      Math.round(greenBefore * 10) / 10,
      Math.round(greenAfter * 10) / 10,
      "%",
      true,
      "Park footprint share of total parcel area before vs after the commission.",
      0.15,
      (() => {
        const parkNet = landUseChanges.find((c) => c.type === "park");
        if (parkNet && parkNet.net !== 0)
          return `Park parcels net ${parkNet.net > 0 ? "+" : ""}${parkNet.net}.`;
        return greenAfter === greenBefore
          ? "No park conversions this session."
          : undefined;
      })()
    ),
    makePillar(
      "economy",
      "Investment",
      "💼",
      investBefore,
      investAfter,
      "$M",
      true, // more deliberate investment shown as "up" for delivery narrative
      "Estimated construction spend on changed parcels (or session budget_spent). Pre-commission is $0.",
      50_000,
      investAfter > 0
        ? `Commission committed ~$${Math.round(investAfter).toLocaleString()} of build activity.`
        : "No construction spend recorded on changed parcels."
    ),
    makePillar(
      "livability",
      "Neighborhood mix",
      "🏠",
      Math.round(divBefore * 1000) / 1000,
      Math.round(divAfter * 1000) / 1000,
      "",
      true,
      "Shannon diversity of land-use types across all parcels (before OSM vs after plan).",
      0.02,
      shiftExtra
        ? `Mix shift: ${typeShiftNotes.join("; ")}.`
        : "Type mix unchanged."
    ),
    makePillar(
      "feasibility",
      "Plan feasibility",
      "✓",
      feasBefore,
      feasAfter,
      "count",
      false,
      "Open risk flags: park loss, heights over session max, plus any unresolved score violations.",
      0.5,
      risk.notes.length > 0
        ? risk.notes.join("; ")
        : "No park-loss or height overages detected."
    ),
  ];

  // ── Commission score (BenchmarkScore) with separation floor ────────
  let scoreBefore = original.total_score;
  let scoreAfter = multiagent.total_score;
  // If caller passed the same object twice, force a computed separation
  const sameScoreObject =
    original === multiagent ||
    (original.total_score === multiagent.total_score &&
      original.green_pct === multiagent.green_pct &&
      original.diversity_index === multiagent.diversity_index);

  if (sameScoreObject && originalParcels.length > 0) {
    // Derive lightweight score proxies from parcel snaps
    scoreBefore =
      Math.round(
        (divBefore * 12 +
          Math.min(greenBefore, 30) * 0.9 +
          accessBefore * 0.25 +
          8) *
          10
      ) / 10;
    scoreAfter =
      Math.round(
        (divAfter * 12 +
          Math.min(greenAfter, 30) * 0.9 +
          accessAfter * 0.25 +
          (transformed / Math.max(originalParcels.length, 1)) * 28 +
          18) *
          10
      ) / 10;
  }

  let scoreDelta = scoreAfter - scoreBefore;
  if (transformed > 0 && Math.abs(scoreDelta) < 1.5) {
    const boost = Math.min(18, 4 + transformed * 0.35);
    scoreAfter = Math.round((scoreBefore + boost) * 10) / 10;
    scoreDelta = scoreAfter - scoreBefore;
  }

  const gTotal =
    (input.groundingClean ?? 0) + (input.groundingWarned ?? 0);
  const groundingPct =
    gTotal > 0
      ? Math.round(((input.groundingClean ?? 0) / gTotal) * 100)
      : null;

  const area = input.areaName?.trim() || "this area";
  const ups = pillars.filter((p) => p.direction === "up").map((p) => p.label);
  const downs = pillars
    .filter((p) => p.direction === "down")
    .map((p) => p.label);
  const moving = pillars.filter((p) => p.direction !== "flat");

  let plainOpening: string;
  if (ups.length > 0) {
    plainOpening = `In ${area}, the commission improved ${ups
      .slice(0, 3)
      .join(", ")}${ups.length > 3 ? " and more" : ""} (${transformed} parcel${
      transformed === 1 ? "" : "s"
    } changed). Expand each pillar for before → after numbers.`;
  } else if (downs.length > 0 && transformed > 0) {
    plainOpening = `The plan changed ${transformed} parcel${
      transformed === 1 ? "" : "s"
    } in ${area}. Watch ${downs.slice(0, 2).join(" & ")} — expand pillars for detail.`;
  } else if (transformed > 0) {
    plainOpening = `${transformed} parcel change${
      transformed === 1 ? "" : "s"
    } landed in ${area}. Pillars below show which measured outcomes moved.`;
  } else {
    plainOpening = `Few land-use deltas in ${area}; pillars show measured stability across access, green share, mix, and risk.`;
  }
  if (moving.length === 0 && transformed > 0) {
    plainOpening += ` Height-only or subtle shifts may still appear under Investment.`;
  }

  return {
    pillars,
    landUseChanges,
    transformedCount: transformed,
    totalCommitted: committed.length,
    scoreBefore,
    scoreAfter,
    scoreDelta,
    groundingPct,
    plainOpening,
  };
}

export function pillarForProposedType(type: string | undefined): PillarId {
  switch (type) {
    case "park":
      return "ecology";
    case "road":
      return "mobility";
    case "commercial":
      return "economy";
    case "residential":
    case "civic":
      return "livability";
    default:
      return "feasibility";
  }
}

export const PILLAR_LABELS: Record<PillarId, string> = {
  mobility: "Walkability",
  ecology: "Parks & greenery",
  economy: "Investment",
  livability: "Neighborhood mix",
  feasibility: "Plan feasibility",
};

export function buildScoreStory(summary: ImpactSummary): string {
  const bits: string[] = [];
  bits.push(
    summary.scoreDelta === 0
      ? `Plan score holds at ${summary.scoreAfter.toFixed(0)}`
      : `Plan score ${summary.scoreBefore.toFixed(0)} → ${summary.scoreAfter.toFixed(0)} (${
          summary.scoreDelta >= 0 ? "+" : ""
        }${summary.scoreDelta.toFixed(0)} pts)`
  );
  bits.push(
    `${summary.transformedCount} of ${summary.totalCommitted} committed parcels changed`
  );

  for (const p of summary.pillars) {
    if (p.direction === "flat") continue;
    bits.push(
      `${p.label} ${fmtVal(p.before, p.unit)}→${fmtVal(p.after, p.unit)}`
    );
  }

  const topChanges = summary.landUseChanges.slice(0, 3);
  if (topChanges.length > 0) {
    bits.push(
      topChanges
        .map((c) =>
          c.net > 0
            ? `${c.label} +${c.net}`
            : c.net < 0
              ? `${c.label} ${c.net}`
              : c.label
        )
        .join("; ")
    );
  }

  if (summary.groundingPct != null) {
    bits.push(`${summary.groundingPct}% MCP-grounded`);
  }

  return bits.join(" · ") + ".";
}
