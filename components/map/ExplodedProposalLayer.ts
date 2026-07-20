"use client";

// Exploded volumetric conflict visualization.
//
// Competing proposals for a contested parcel render as a VERTICAL STACK
// (exploded layers) above the same footprint — each agent at a distinct
// elevation in AGENT_COLORS with additive blending so the fight is readable
// from any camera angle. This is the pitch demo mechanic.
//
// Grounding confidence (grounding_warning) desaturates uncertain proposals.
// On resolution: layers collapse toward the ground; losers fade; winner
// saturates; a shockwave ring expands from the parcel centroid.
//
// Rationale / tension text is NOT drawn as a TextLayer on the map. It lives
// in feature properties for hover/click HTML tooltips (MapRenderer) and ChatPanel.

import { useMemo, useRef, useState, useEffect } from "react";
import { GeoJsonLayer, ScatterplotLayer } from "@deck.gl/layers";
import type { Conflict, Parcel } from "@/lib/all_types";
import {
  AGENT_COLORS,
  CONFLICT_HIGHLIGHT_COLOR,
  EASE_OUT_CUBIC,
} from "./constants";

export interface ConflictProposal {
  agent: string;
  parcel: Parcel;
  rationale: string;
  /** From grounding validation — true = desaturated / uncertain fill. */
  grounding_warning?: boolean;
}

// ── Animation constants (held longer so judges can read the fight) ───────
const RESOLVE_DURATION_MS = 2400;
const SHOCKWAVE_DURATION_MS = 1800;
const SHOCKWAVE_MAX_RADIUS_M = 120;

const PAPER_RGB: [number, number, number] = [237, 235, 227];

/**
 * Meters above parcel substrate height so blend volumes clear extruded
 * base parcels / OSM buildings (those often sit at 8–30m+).
 * Larger explode step = obvious vertical stack for the pitch.
 */
const BLEND_CLEARANCE_M = 32;
const WINNER_EXTRA_M = 10;
/** Vertical spacing between competing agent layers (exploded stack). */
const EXPLODE_STEP_M = 28;
const AGENT_ORDER = [
  "zoning",
  "transportation",
  "sustainability",
  "economic",
  "user",
  "coordinator",
  "baseline",
];

function agentStackIndex(agent: string): number {
  const i = AGENT_ORDER.indexOf(agent.toLowerCase());
  return i >= 0 ? i : 3;
}

/**
 * deck.gl 9 / luma.gl additive blend (string factors — NOT WebGL1 blendFunc).
 * depthWriteEnabled:false so coplanar agent fills mix instead of z-fighting.
 */
const ADDITIVE_BLEND = {
  blend: true,
  blendColorOperation: "add" as const,
  blendColorSrcFactor: "one" as const,
  blendColorDstFactor: "one" as const,
  blendAlphaOperation: "add" as const,
  blendAlphaSrcFactor: "one" as const,
  blendAlphaDstFactor: "one" as const,
  depthWriteEnabled: false,
  depthCompare: "less-equal" as const,
};

/** Contour outline — always readable above substrate */
const CONTOUR_PARAMS = {
  depthWriteEnabled: false,
  depthCompare: "less-equal" as const,
};

function agentBaseColor(agent: string): [number, number, number, number] {
  return (AGENT_COLORS[agent.toLowerCase()] ?? [160, 160, 160, 220]) as [
    number,
    number,
    number,
    number,
  ];
}

/**
 * Map grounding confidence → fill color.
 * Well-grounded: saturated agent color, higher alpha.
 * grounding_warning: desaturated toward paper-gray, lower alpha.
 */
function proposalFillColor(
  agent: string,
  groundingWarning: boolean | undefined,
  opacityMul: number
): [number, number, number, number] {
  const base = agentBaseColor(agent);
  const sat = groundingWarning ? 0.35 : 1.0;
  const gray = 140;
  const r = Math.round(base[0] * sat + gray * (1 - sat));
  const g = Math.round(base[1] * sat + gray * (1 - sat));
  const b = Math.round(base[2] * sat + gray * (1 - sat));
  // Higher alpha so stacked slabs read clearly even with additive mix
  const baseAlpha = groundingWarning ? 120 : 190;
  const a = Math.round(Math.min(255, baseAlpha * opacityMul));
  return [r, g, b, a];
}

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Elevation that clears substrate + explodes agent layers vertically.
 * collapseT: 0 = full stack, 1 = collapsed to ground (resolution).
 */
function blendElevation(
  parcel: Parcel,
  isWinner: boolean,
  agent: string,
  collapseT = 0
): number {
  const substrate = Math.max(0, Number(parcel.height) || 0);
  const stack =
    BLEND_CLEARANCE_M + agentStackIndex(agent) * EXPLODE_STEP_M;
  const winnerBoost = isWinner ? WINNER_EXTRA_M : 0;
  // Collapse toward substrate + clearance during resolution
  const exploded = substrate + stack + winnerBoost;
  const collapsed =
    substrate + BLEND_CLEARANCE_M + (isWinner ? WINNER_EXTRA_M : 0);
  const t = Math.min(1, Math.max(0, collapseT));
  return exploded + (collapsed - exploded) * t;
}

function geomIsDrawable(geometry: Parcel["geometry"] | undefined | null): boolean {
  if (!geometry) return false;
  if (geometry.type === "Polygon") {
    const ring = geometry.coordinates?.[0];
    return Array.isArray(ring) && ring.length >= 4;
  }
  if (geometry.type === "MultiPolygon") {
    const ring = geometry.coordinates?.[0]?.[0];
    return Array.isArray(ring) && ring.length >= 4;
  }
  return false;
}

interface Shockwave {
  conflictId: string;
  centroid: [number, number];
  startTime: number;
  method: string;
}

interface FadeState {
  key: string;
  conflictId: string;
  agent: string;
  parcel: Parcel;
  grounding_warning?: boolean;
  startTime: number;
  isWinner: boolean;
  rationale: string;
}

/**
 * Volumetric conflict-blend layers (additive multi-agent fills + shockwave).
 */
export function useVolumetricConflictLayers(
  conflicts: Conflict[],
  proposals: Record<string, ConflictProposal[]>,
  resolved: Record<string, string>,
  resolvedMethods: Record<string, string> = {}
) {
  const [fading, setFading] = useState<FadeState[]>([]);
  const [shockwaves, setShockwaves] = useState<Shockwave[]>([]);
  const [tick, setTick] = useState(0);

  const prevResolved = useRef(resolved);
  const animateRef = useRef<number | null>(null);

  useEffect(() => {
    const prev = prevResolved.current;
    const newFades: FadeState[] = [];
    const newWaves: Shockwave[] = [];
    const now = performance.now();

    for (const [conflictId, winner] of Object.entries(resolved)) {
      if (prev[conflictId] || !winner) continue;

      const conflictProposals = proposals[conflictId] ?? [];
      for (const prop of conflictProposals) {
        newFades.push({
          key: `${conflictId}-${prop.agent}`,
          conflictId,
          agent: prop.agent,
          parcel: prop.parcel,
          grounding_warning: prop.grounding_warning,
          startTime: now,
          isWinner: prop.agent === winner,
          rationale: prop.rationale,
        });
      }

      const parcel = conflictProposals[0]?.parcel;
      if (parcel?.centroid) {
        newWaves.push({
          conflictId,
          centroid: parcel.centroid,
          startTime: now,
          method: resolvedMethods[conflictId] ?? "resolved",
        });
      }
    }

    if (newFades.length > 0) {
      setFading((prevF) => [...prevF, ...newFades]);
    }
    if (newWaves.length > 0) {
      setShockwaves((prevS) => [...prevS, ...newWaves]);
    }

    prevResolved.current = resolved;
  }, [resolved, proposals, resolvedMethods]);

  useEffect(() => {
    if (fading.length === 0 && shockwaves.length === 0) {
      if (animateRef.current) {
        cancelAnimationFrame(animateRef.current);
        animateRef.current = null;
      }
      return;
    }

    let alive = true;
    const loop = () => {
      if (!alive) return;
      const now = performance.now();
      setTick((t) => t + 1);
      setFading((prev) =>
        prev.filter((f) => now - f.startTime < RESOLVE_DURATION_MS)
      );
      setShockwaves((prev) =>
        prev.filter((s) => now - s.startTime < SHOCKWAVE_DURATION_MS)
      );
      animateRef.current = requestAnimationFrame(loop);
    };
    animateRef.current = requestAnimationFrame(loop);
    return () => {
      alive = false;
      if (animateRef.current) {
        cancelAnimationFrame(animateRef.current);
        animateRef.current = null;
      }
    };
  }, [fading.length > 0 || shockwaves.length > 0]);

  return useMemo(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const layers: any[] = [];
    const now = performance.now();

    for (const conflict of conflicts) {
      const conflictProposals = proposals[conflict.id] ?? [];
      if (conflictProposals.length === 0) continue;

      const { parcel } = conflictProposals[0];
      if (!geomIsDrawable(parcel.geometry) || !parcel.centroid) continue;

      const winner = resolved[conflict.id];

      // Gold/redline contour — parcel is contested
      layers.push(
        new GeoJsonLayer({
          id: `conflict-highlight-${conflict.id}`,
          data: {
            type: "Feature",
            geometry: parcel.geometry,
            properties: {
              id: parcel.id,
              conflict_id: conflict.id,
              tension_narration: conflict.tension_narration ?? "",
              kind: "conflict_base",
            },
          },
          filled: false,
          stroked: true,
          getLineColor: [
            CONFLICT_HIGHLIGHT_COLOR[0],
            CONFLICT_HIGHLIGHT_COLOR[1],
            CONFLICT_HIGHLIGHT_COLOR[2],
            255,
          ],
          getLineWidth: 6,
          lineWidthUnits: "pixels",
          lineWidthMinPixels: 4,
          extruded: true,
          getElevation: blendElevation(parcel, false, "zoning", 0) + 1,
          pickable: true,
          autoHighlight: true,
          parameters: CONTOUR_PARAMS as unknown as Record<string, unknown>,
        })
      );

      // Competing proposals — same footprint, agent colors, additive mix
      for (const prop of conflictProposals) {
        if (!geomIsDrawable(prop.parcel.geometry)) continue;
        const isWinner = winner === prop.agent;
        const fadeKey = `${conflict.id}-${prop.agent}`;
        const fadeEntry = fading.find((f) => f.key === fadeKey);

        if (winner && !isWinner && !fadeEntry) continue;

        let opacityMul = 1;
        if (fadeEntry) {
          const progress = Math.min(
            (now - fadeEntry.startTime) / RESOLVE_DURATION_MS,
            1
          );
          const ease = EASE_OUT_CUBIC(progress);
          opacityMul = fadeEntry.isWinner
            ? 0.7 + ease * 0.6
            : 1 - ease;
        } else if (isWinner) {
          opacityMul = 1.25;
        }

        const fill = proposalFillColor(
          prop.agent,
          prop.grounding_warning,
          opacityMul
        );
        let collapseT = 0;
        if (fadeEntry) {
          collapseT = Math.min(
            1,
            (now - fadeEntry.startTime) / RESOLVE_DURATION_MS
          );
        } else if (winner && isWinner) {
          collapseT = 1; // already settled
        }
        const elev = blendElevation(
          prop.parcel,
          isWinner,
          prop.agent,
          collapseT
        );

        layers.push(
          new GeoJsonLayer({
            id: `blend-${conflict.id}-${prop.agent}`,
            data: {
              type: "Feature",
              geometry: prop.parcel.geometry,
              properties: {
                id: prop.parcel.id,
                conflict_id: conflict.id,
                agent: prop.agent,
                rationale: prop.rationale,
                grounding_warning: !!prop.grounding_warning,
                tension_narration: conflict.tension_narration ?? "",
                conflict_type: conflict.conflict_type,
                kind: "conflict_proposal",
                is_winner: isWinner,
              },
            },
            extruded: true,
            wireframe: false,
            getElevation: elev,
            getFillColor: fill,
            getLineColor: (() => {
              const c = agentBaseColor(prop.agent);
              return [
                c[0],
                c[1],
                c[2],
                Math.round((isWinner ? 255 : 220) * Math.min(1, opacityMul)),
              ] as [number, number, number, number];
            })(),
            getLineWidth: isWinner ? 4 : 2.5,
            lineWidthUnits: "pixels",
            pickable: true,
            autoHighlight: true,
            highlightColor: [PAPER_RGB[0], PAPER_RGB[1], PAPER_RGB[2], 100],
            parameters: ADDITIVE_BLEND as unknown as Record<string, unknown>,
            updateTriggers: {
              getFillColor: [opacityMul, prop.grounding_warning, winner, tick],
              getElevation: [
                elev,
                isWinner,
                prop.parcel.height,
                prop.agent,
                fadeEntry,
                collapseT,
                tick,
              ],
            },
          })
        );

        // Bright agent marker on each slab (no text)
        if (prop.parcel.centroid && !winner) {
          layers.push(
            new ScatterplotLayer({
              id: `blend-dot-${conflict.id}-${prop.agent}`,
              data: [
                {
                  position: [
                    prop.parcel.centroid[0],
                    prop.parcel.centroid[1],
                    elev + 4,
                  ],
                  color: agentBaseColor(prop.agent),
                },
              ],
              getPosition: (d: {
                position: [number, number, number];
              }) => d.position,
              getRadius: 10,
              radiusUnits: "meters",
              getFillColor: (d: {
                color: [number, number, number, number];
              }) => [
                d.color[0],
                d.color[1],
                d.color[2],
                Math.round(240 * opacityMul),
              ],
              getLineColor: [255, 255, 255, 200],
              stroked: true,
              lineWidthMinPixels: 2,
              pickable: false,
              parameters: {
                depthWriteEnabled: false,
              } as unknown as Record<string, unknown>,
              updateTriggers: { getPosition: [elev, tick] },
            })
          );
        }
      }
    }

    if (shockwaves.length > 0) {
      layers.push(
        new ScatterplotLayer({
          id: "resolution-shockwaves",
          data: shockwaves.map((s) => {
            if (prefersReducedMotion()) {
              return {
                position: s.centroid,
                radius: 0,
                color: [0, 0, 0, 0] as [number, number, number, number],
              };
            }
            const progress = Math.min(
              (now - s.startTime) / SHOCKWAVE_DURATION_MS,
              1
            );
            const ease = EASE_OUT_CUBIC(progress);
            const radius = 8 + ease * SHOCKWAVE_MAX_RADIUS_M;
            const alpha = Math.round(220 * (1 - ease));
            return {
              position: s.centroid,
              radius,
              color: [76, 122, 94, alpha] as [number, number, number, number],
              method: s.method,
              conflict_id: s.conflictId,
            };
          }),
          getPosition: (d: { position: [number, number] }) => d.position,
          getRadius: (d: { radius: number }) => d.radius,
          getFillColor: [0, 0, 0, 0],
          getLineColor: (d: { color: [number, number, number, number] }) =>
            d.color,
          lineWidthMinPixels: 2,
          lineWidthMaxPixels: 4,
          stroked: true,
          filled: false,
          radiusUnits: "meters",
          pickable: false,
          parameters: {
            depthWriteEnabled: false,
          } as unknown as Record<string, unknown>,
          updateTriggers: {
            getRadius: tick,
            getLineColor: tick,
          },
        })
      );
    }

    return layers;
  }, [conflicts, proposals, resolved, fading, shockwaves, tick]);
}

/** @deprecated Prefer useVolumetricConflictLayers — same implementation. */
export const useExplodedProposalLayers = useVolumetricConflictLayers;

// ── Force-test helpers (isolation from live negotiation) ─────────────────

/**
 * Build concurrent multi-parcel conflict fixtures for visual QA.
 * Two parcels × 2–3 agents so stacked fights don't collide.
 */
export function buildForcedConflictFixture(
  parcels: Parcel | Parcel[]
): {
  conflicts: Conflict[];
  proposals: Record<string, ConflictProposal[]>;
  resolved: Record<string, string>;
} {
  const list = Array.isArray(parcels) ? parcels : [parcels];
  const primary = list[0];
  if (!primary) {
    return { conflicts: [], proposals: {}, resolved: {} };
  }
  return buildForcedMultiConflictFixture(list.slice(0, 3));
}

export function buildForcedMultiConflictFixture(parcels: Parcel[]): {
  conflicts: Conflict[];
  proposals: Record<string, ConflictProposal[]>;
  resolved: Record<string, string>;
} {
  const conflicts: Conflict[] = [];
  const proposals: Record<string, ConflictProposal[]> = {};
  const agentSets: Array<[string, string, string?]> = [
    ["zoning", "economic", "sustainability"],
    ["transportation", "sustainability"],
    ["economic", "zoning"],
  ];

  for (let i = 0; i < Math.min(parcels.length, 3); i++) {
    const parcel = parcels[i];
    const agents = agentSets[i] ?? agentSets[0];
    const conflictId = `force-conflict-${parcel.id}`;
    conflicts.push({
      id: conflictId,
      parcel_id: parcel.id,
      agents_involved: agents.filter(Boolean) as string[],
      conflict_type: "same_parcel",
      round: 1,
      tension_narration: `${agents[0]} vs ${agents[1]} over parcel ${parcel.id.slice(0, 8)}`,
    });
    proposals[conflictId] = (agents.filter(Boolean) as string[]).map(
      (agent) => ({
        agent,
        parcel,
        rationale: `${agent} sample claim on ${parcel.type}`,
        grounding_warning: agent === "economic",
      })
    );
  }

  return { conflicts, proposals, resolved: {} };
}
