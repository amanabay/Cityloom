"use client";

// Agent Territory Lens — recolors every committed parcel by which agent's
// proposal won (using AGENT_COLORS), instead of by land-use type.

import { useMemo } from "react";
import { GeoJsonLayer } from "@deck.gl/layers";
import type { Parcel } from "@/lib/all_types";
import { AGENT_COLORS, CHANGED_PARCEL_LIFT_M } from "./constants";
import {
  sanitizePolygonGeometry,
  safeElevation,
} from "@/lib/geo/sanitizeGeometry";

interface CommittedProposal {
  agent: string;
  parcel_id: string;
  action: string;
  rationale: string;
  proposed_type?: string;
  proposed_height?: number;
  changed: boolean;
}

function agentFillColor(agent: string): [number, number, number, number] {
  const c = AGENT_COLORS[agent.toLowerCase()];
  if (c) return [c[0], c[1], c[2], 200];
  return [160, 160, 160, 200];
}

export function useAgentTerritoryLayer(
  parcels: Parcel[] | undefined,
  committedProposals: CommittedProposal[]
) {
  const features = useMemo(() => {
    if (!parcels || parcels.length === 0 || committedProposals.length === 0) {
      return null;
    }

    const agentByParcel = new Map<string, string>();
    for (const cp of committedProposals) {
      agentByParcel.set(cp.parcel_id, cp.agent);
    }

    const changedByParcel = new Map<string, boolean>();
    for (const cp of committedProposals) {
      changedByParcel.set(cp.parcel_id, !!cp.changed);
    }

    const rationaleByParcel = new Map<string, string>();
    const actionByParcel = new Map<string, string>();
    const typeByParcel = new Map<string, string | undefined>();
    for (const cp of committedProposals) {
      rationaleByParcel.set(cp.parcel_id, cp.rationale);
      actionByParcel.set(cp.parcel_id, cp.action);
      typeByParcel.set(cp.parcel_id, cp.proposed_type);
    }

    const AGENT_LABEL: Record<string, string> = {
      zoning: "Zoning (Codes)",
      transportation: "Transportation (Transit)",
      sustainability: "Sustainability (Ecology)",
      economic: "Economic (Markets)",
      coordinator: "Coordinator (Chair)",
      user: "Human council",
    };

    const out = [];
    for (const p of parcels) {
      if (!agentByParcel.has(p.id)) continue;
      const geometry = sanitizePolygonGeometry(p.geometry);
      if (!geometry) continue;
      const agent = agentByParcel.get(p.id)!;
      const color = agentFillColor(agent);
      const changed = changedByParcel.get(p.id) ?? false;
      const agentKey = agent.toLowerCase();
      out.push({
        type: "Feature" as const,
        geometry,
        properties: {
          id: p.id,
          agent,
          agent_label: AGENT_LABEL[agentKey] ?? agent,
          color,
          height:
            safeElevation(p.height, 10) + (changed ? CHANGED_PARCEL_LIFT_M : 0),
          changed,
          kind: "agent_territory",
          rationale: rationaleByParcel.get(p.id) ?? "",
          action: actionByParcel.get(p.id) ?? "",
          proposed_type: typeByParcel.get(p.id),
        },
      });
    }
    return out.length > 0 ? out : null;
  }, [parcels, committedProposals]);

  const updateKey = useMemo(
    () =>
      committedProposals.map((c) => `${c.parcel_id}:${c.agent}`).join("|"),
    [committedProposals]
  );

  // Fresh Layer every call — never return a previously-finalized instance
  if (!features) return [];

  return [
    new GeoJsonLayer({
      id: "agent-territory",
      data: { type: "FeatureCollection", features },
      pickable: true,
      autoHighlight: true,
      highlightColor: [237, 235, 227, 80],
      extruded: true,
      wireframe: false,
      getElevation: (d: { properties: { height: number } }) =>
        Math.max(3, safeElevation(d.properties.height, 3)),
      getFillColor: (d: {
        properties: { color: [number, number, number, number] };
      }) => d.properties.color,
      getLineColor: (d: { properties: { agent: string } }) => {
        const c = AGENT_COLORS[d.properties.agent.toLowerCase()];
        return c ? [c[0], c[1], c[2], 220] : [160, 160, 160, 220];
      },
      getLineWidth: 1.5,
      lineWidthUnits: "pixels",
      updateTriggers: {
        getFillColor: [updateKey],
        getElevation: [updateKey],
      },
    }),
  ];
}
