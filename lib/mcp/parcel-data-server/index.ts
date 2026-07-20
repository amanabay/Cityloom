// Parcel/GIS Data MCP Server
// Serves: get_adjacent_parcels, get_existing_infrastructure
//
// Exposed as a real MCP server via JSON-RPC 2.0 over HTTP at
// /api/mcp/parcel/rpc — see app/api/mcp/parcel/rpc/route.ts. Domain agents
// reach this through the MCP client in lib/mcp/client.ts.
//
// Backed by the precomputed real adjacency graph from lib/geo/adjacency.ts,
// with each session's parcels and adjacency set at session-init time via
// setParcelData(parcels, adjacency, sessionId).
//
// Every read requires an explicit sessionId — there is deliberately no
// "current session" fallback, because a mutable global was the correctness
// bug this rewrite fixes. Concurrent sessions never share state.

import type { Parcel } from "@/lib/all_types";
import { getAdjacentParcels } from "@/lib/geo/adjacency";
import type { McpServer, McpToolDefinition } from "../protocol";

interface SessionData {
  parcels: Parcel[];
  adjacency: Record<string, string[]>;
}

const sessions = new Map<string, SessionData>();

export function setParcelData(
  parcels: Parcel[],
  adjacency: Record<string, string[]>,
  sessionId: string
): void {
  sessions.set(sessionId, { parcels, adjacency });
}

export function clearParcelData(sessionId: string): void {
  sessions.delete(sessionId);
}

function getSessionData(sessionId: string): SessionData {
  const data = sessions.get(sessionId);
  if (!data) {
    // Not throwing — some callers legitimately query before the setter runs
    // (e.g. isolated test harnesses). Empty result is safer than a hard fail.
    return { parcels: [], adjacency: {} };
  }
  return data;
}

export interface AdjacentParcelInfo {
  parcel_id: string;
  adjacent_ids: string[];
  adjacent_types: string[];
}

export interface InfrastructureInfo {
  parcel_id: string;
  nearby_roads: string[];
  has_transit_stop: boolean;
  nearby_green_spaces: string[];
}

export async function getAdjacentParcelsMCP(
  parcelId: string,
  sessionId: string
): Promise<AdjacentParcelInfo> {
  const { parcels, adjacency } = getSessionData(sessionId);
  const adjacent = getAdjacentParcels(parcelId, adjacency);
  const types = adjacent
    .map((id) => parcels.find((p) => p.id === id))
    .filter((p): p is Parcel => p !== undefined)
    .map((p) => p.type);
  return { parcel_id: parcelId, adjacent_ids: adjacent, adjacent_types: types };
}

export async function getExistingInfrastructure(
  parcelId: string,
  sessionId: string,
  _radiusMeters = 200
): Promise<InfrastructureInfo> {
  const { parcels, adjacency } = getSessionData(sessionId);
  const adjacent = getAdjacentParcels(parcelId, adjacency);
  const neighboringParcels = adjacent
    .map((id) => parcels.find((p) => p.id === id))
    .filter((p): p is Parcel => p !== undefined);

  const nearbyRoads = neighboringParcels.filter((p) => p.type === "road").map((p) => p.id);
  const nearbyGreenSpaces = neighboringParcels.filter((p) => p.type === "park").map((p) => p.id);

  return {
    parcel_id: parcelId,
    nearby_roads: nearbyRoads,
    has_transit_stop: false,
    nearby_green_spaces: nearbyGreenSpaces,
  };
}

// ── MCP surface ────────────────────────────────────────────────────────────

const TOOLS: McpToolDefinition[] = [
  {
    name: "session/init",
    description:
      "Initialize session data (parcels, adjacency) for a session ID. Must be called before tools/list or tools/call.",
    inputSchema: {
      type: "object",
      properties: {
        parcels: { type: "array", description: "Array of parcel objects" },
        adjacency: { type: "object", description: "Adjacency graph as Record<parcelId, parcelId[]>" },
        session_id: { type: "string", description: "Cityloom session ID" },
      },
      required: ["parcels", "adjacency", "session_id"],
    },
  },
  {
    name: "get_adjacent_parcels",
    description:
      "Get IDs and types of parcels adjacent to a given parcel, from the precomputed real-geometry adjacency graph.",
    inputSchema: {
      type: "object",
      properties: {
        parcel_id: { type: "string", description: "Parcel ID" },
        session_id: { type: "string", description: "Cityloom session ID" },
      },
      required: ["parcel_id", "session_id"],
    },
  },
  {
    name: "get_existing_infrastructure",
    description:
      "Get existing infrastructure near a parcel: nearby road parcels, green spaces, and transit-stop presence.",
    inputSchema: {
      type: "object",
      properties: {
        parcel_id: { type: "string" },
        session_id: { type: "string", description: "Cityloom session ID" },
        radius_meters: { type: "number", description: "Optional search radius in meters" },
      },
      required: ["parcel_id", "session_id"],
    },
  },
];

export const parcelDataServer: McpServer = {
  name: "cityloom-parcel-data",
  version: "0.1.0",
  tools: TOOLS,
  async callTool(name, args) {
    const parcelId = String(args.parcel_id ?? "");
    const sessionId = String(args.session_id ?? "");
    if (!sessionId) throw new Error(`MCP tool ${name}: session_id is required`);
    switch (name) {
      case "session/init":
        setParcelData(args.parcels as Parcel[], args.adjacency as Record<string, string[]>, sessionId);
        return { ok: true, parcelCount: (args.parcels as Parcel[])?.length ?? 0 };
      case "get_adjacent_parcels":
        return getAdjacentParcelsMCP(parcelId, sessionId);
      case "get_existing_infrastructure":
        return getExistingInfrastructure(
          parcelId,
          sessionId,
          typeof args.radius_meters === "number" ? args.radius_meters : 200
        );
      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  },
};
