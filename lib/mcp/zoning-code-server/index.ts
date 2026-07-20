// Zoning Code MCP Server
// Serves: get_zoning_rules, get_setback_requirements, get_height_limits
//
// Exposed via JSON-RPC 2.0 through the standalone MCP server process
// (scripts/mcp-server-zoning.ts), NOT a Next.js API route. Domain agents
// reach this via lib/mcp/client.ts.
//
// Session data is keyed by sessionId in a Map — there is no "current
// session" fallback. Concurrent sessions never share state. Every read
// requires an explicit sessionId; missing sessionId results in an empty
// result (deliberate: safer than silent cross-session leaks).
//
// Zone profile is derived from real OSM tags (landuse, building, amenity,
// tourism, shop, leisure, highway, industrial). Falls back to the
// parcel.type-based profile only when no OSM tag matches. Two parcels in
// the same drawn area now get materially different rules depending on
// what OSM says they actually are.

import type { McpServer, McpToolDefinition } from "../protocol";
import type { Parcel } from "@/lib/all_types";

export interface ZoningRules {
  parcel_id: string;
  zone_type: string;
  permitted_uses: string[];
  max_far: number; // floor area ratio
  min_lot_size: number; // square meters
}

export interface SetbackRequirements {
  parcel_id: string;
  front: number;
  rear: number;
  side: number;
}

export interface HeightLimit {
  parcel_id: string;
  max_height: number;
  notes?: string;
}

// ── Per-session parcel data ──────────────────────────────────────────────
const sessionParcelMaps = new Map<string, Map<string, Parcel>>();

function getParcelMap(sessionId: string): Map<string, Parcel> {
  return sessionParcelMaps.get(sessionId) ?? new Map();
}

// ── Zoning profiles ──────────────────────────────────────────────────────
interface ZoningProfile {
  zone_type: string;
  permitted_uses: string[];
  max_far: number;
  min_lot_size: number;
  max_height: number;
  setbacks: { front: number; rear: number; side: number };
}

const ZONING_PROFILES: Record<string, ZoningProfile> = {
  residential: {
    zone_type: "residential",
    permitted_uses: ["residential", "civic"],
    max_far: 2.0,
    min_lot_size: 250,
    max_height: 35,
    setbacks: { front: 6, rear: 4, side: 3 },
  },
  residential_high_density: {
    zone_type: "residential-high-density",
    permitted_uses: ["residential", "civic", "commercial"],
    max_far: 3.5,
    min_lot_size: 200,
    max_height: 55,
    setbacks: { front: 4, rear: 3, side: 2 },
  },
  commercial: {
    zone_type: "commercial",
    permitted_uses: ["commercial", "residential", "civic"],
    max_far: 4.0,
    min_lot_size: 150,
    max_height: 60,
    setbacks: { front: 3, rear: 2, side: 1 },
  },
  retail: {
    zone_type: "retail",
    permitted_uses: ["commercial", "residential"],
    max_far: 3.0,
    min_lot_size: 100,
    max_height: 30,
    setbacks: { front: 2, rear: 1, side: 1 },
  },
  industrial: {
    zone_type: "industrial",
    permitted_uses: ["commercial"],
    max_far: 1.5,
    min_lot_size: 500,
    max_height: 25,
    setbacks: { front: 8, rear: 5, side: 5 },
  },
  civic: {
    zone_type: "civic",
    permitted_uses: ["civic", "park", "residential"],
    max_far: 2.5,
    min_lot_size: 300,
    max_height: 45,
    setbacks: { front: 5, rear: 3, side: 2 },
  },
  education: {
    zone_type: "education",
    permitted_uses: ["civic", "park"],
    max_far: 2.0,
    min_lot_size: 1000,
    max_height: 30,
    setbacks: { front: 10, rear: 6, side: 6 },
  },
  healthcare: {
    zone_type: "healthcare",
    permitted_uses: ["civic", "commercial"],
    max_far: 3.0,
    min_lot_size: 500,
    max_height: 50,
    setbacks: { front: 8, rear: 5, side: 5 },
  },
  park: {
    zone_type: "open-space",
    permitted_uses: ["park", "civic"],
    max_far: 0.5,
    min_lot_size: 100,
    max_height: 10,
    setbacks: { front: 10, rear: 10, side: 10 },
  },
  road: {
    zone_type: "transportation",
    permitted_uses: ["road"],
    max_far: 0.1,
    min_lot_size: 50,
    max_height: 5,
    setbacks: { front: 0, rear: 0, side: 0 },
  },
  hotel: {
    zone_type: "hospitality",
    permitted_uses: ["commercial", "residential"],
    max_far: 4.5,
    min_lot_size: 300,
    max_height: 70,
    setbacks: { front: 5, rear: 3, side: 3 },
  },
};

const DEFAULT_PROFILE: ZoningProfile = {
  zone_type: "mixed-use",
  permitted_uses: ["residential", "commercial", "civic"],
  max_far: 3.0,
  min_lot_size: 100,
  max_height: 45,
  setbacks: { front: 5, rear: 3, side: 2 },
};

// ── OSM-tag → profile derivation ─────────────────────────────────────────
// Reads the parcel's raw OSM tags and picks the most specific matching
// profile. Check tags in order of specificity: amenity > tourism > shop >
// industrial > landuse > leisure > building > highway. This is the layer
// that turns synthetic type-based rules into rules derived from the drawn
// area's actual mapped features.
function tagBasedProfile(parcel: Parcel): ZoningProfile {
  const tags = parcel.osm_tags ?? {};

  const amenity = tags["amenity"];
  if (amenity === "school" || amenity === "university" || amenity === "college" || amenity === "kindergarten") return ZONING_PROFILES.education;
  if (amenity === "hospital" || amenity === "clinic" || amenity === "doctors") return ZONING_PROFILES.healthcare;
  if (amenity === "restaurant" || amenity === "cafe" || amenity === "bar" || amenity === "pub" || amenity === "fast_food") return ZONING_PROFILES.retail;
  if (amenity === "townhall" || amenity === "courthouse" || amenity === "library" || amenity === "police" || amenity === "fire_station") return ZONING_PROFILES.civic;

  const tourism = tags["tourism"];
  if (tourism === "hotel" || tourism === "hostel" || tourism === "motel" || tourism === "guest_house") return ZONING_PROFILES.hotel;

  if (tags["shop"]) return ZONING_PROFILES.retail;

  if (tags["industrial"] || tags["landuse"] === "industrial") return ZONING_PROFILES.industrial;

  const landuse = tags["landuse"];
  if (landuse === "residential") {
    const levels = parseInt(tags["building:levels"] ?? tags["levels"] ?? "0", 10);
    return levels >= 5 ? ZONING_PROFILES.residential_high_density : ZONING_PROFILES.residential;
  }
  if (landuse === "commercial" || landuse === "retail") return ZONING_PROFILES.commercial;
  if (landuse === "civic" || landuse === "religious" || landuse === "education") return ZONING_PROFILES.civic;
  if (landuse === "grass" || landuse === "forest" || landuse === "meadow" || landuse === "recreation_ground") return ZONING_PROFILES.park;

  const leisure = tags["leisure"];
  if (leisure === "park" || leisure === "garden" || leisure === "playground") return ZONING_PROFILES.park;

  const building = tags["building"];
  if (building === "apartments" || building === "residential" || building === "house" || building === "detached" || building === "terrace") {
    const levels = parseInt(tags["building:levels"] ?? tags["levels"] ?? "0", 10);
    return levels >= 5 ? ZONING_PROFILES.residential_high_density : ZONING_PROFILES.residential;
  }
  if (building === "commercial" || building === "retail" || building === "supermarket" || building === "office") return ZONING_PROFILES.commercial;
  if (building === "industrial" || building === "warehouse" || building === "factory") return ZONING_PROFILES.industrial;
  if (building === "school" || building === "university" || building === "kindergarten") return ZONING_PROFILES.education;
  if (building === "hospital" || building === "clinic") return ZONING_PROFILES.healthcare;
  if (building === "hotel") return ZONING_PROFILES.hotel;
  if (building === "civic" || building === "public" || building === "government" || building === "church" || building === "cathedral") return ZONING_PROFILES.civic;

  if (tags["highway"]) return ZONING_PROFILES.road;

  // Fallback: parcel.type-based profile
  return ZONING_PROFILES[parcel.type] ?? DEFAULT_PROFILE;
}

function getProfileForParcel(parcelId: string, sessionId: string): ZoningProfile {
  const parcel = getParcelMap(sessionId).get(parcelId);
  if (!parcel) return DEFAULT_PROFILE;
  return tagBasedProfile(parcel);
}

/**
 * Inject per-parcel zoning data at session-init time. Must be called
 * before any tool call that references this sessionId.
 */
export function setZoningData(parcels: Parcel[], sessionId: string): void {
  sessionParcelMaps.set(sessionId, new Map(parcels.map((p) => [p.id, p])));
}

export function clearZoningData(sessionId: string): void {
  sessionParcelMaps.delete(sessionId);
}

export async function getZoningRules(parcelId: string, sessionId: string): Promise<ZoningRules> {
  const profile = getProfileForParcel(parcelId, sessionId);
  return {
    parcel_id: parcelId,
    zone_type: profile.zone_type,
    permitted_uses: [...profile.permitted_uses],
    max_far: profile.max_far,
    min_lot_size: profile.min_lot_size,
  };
}

export async function getSetbackRequirements(
  parcelId: string,
  sessionId: string,
  _zoneType?: string
): Promise<SetbackRequirements> {
  const profile = getProfileForParcel(parcelId, sessionId);
  return {
    parcel_id: parcelId,
    front: profile.setbacks.front,
    rear: profile.setbacks.rear,
    side: profile.setbacks.side,
  };
}

export async function getHeightLimits(
  parcelId: string,
  sessionId: string,
  _zoneType?: string
): Promise<HeightLimit> {
  const profile = getProfileForParcel(parcelId, sessionId);
  return {
    parcel_id: parcelId,
    max_height: profile.max_height,
    notes: `Based on ${profile.zone_type} zoning derived from OSM tags. Use get_zoning_rules for full details.`,
  };
}

// ── MCP surface ────────────────────────────────────────────────────────────

const TOOLS: McpToolDefinition[] = [
  {
    name: "session/init",
    description:
      "Initialize session data (parcels) for a session ID. Must be called before other tool calls.",
    inputSchema: {
      type: "object",
      properties: {
        parcels: { type: "array", description: "Array of parcel objects" },
        session_id: { type: "string", description: "Cityloom session ID" },
      },
      required: ["parcels", "session_id"],
    },
  },
  {
    name: "get_zoning_rules",
    description: "Get zoning rules (zone type, permitted uses, FAR, min lot size) for a parcel.",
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
    name: "get_setback_requirements",
    description: "Get front/rear/side setback requirements in meters for a parcel.",
    inputSchema: {
      type: "object",
      properties: {
        parcel_id: { type: "string" },
        session_id: { type: "string", description: "Cityloom session ID" },
        zone_type: { type: "string", description: "Optional zone type override" },
      },
      required: ["parcel_id", "session_id"],
    },
  },
  {
    name: "get_height_limits",
    description: "Get the maximum building height allowed on a parcel, in meters.",
    inputSchema: {
      type: "object",
      properties: {
        parcel_id: { type: "string" },
        session_id: { type: "string", description: "Cityloom session ID" },
        zone_type: { type: "string" },
      },
      required: ["parcel_id", "session_id"],
    },
  },
];

export const zoningCodeServer: McpServer = {
  name: "cityloom-zoning-code",
  version: "0.1.0",
  tools: TOOLS,
  async callTool(name, args) {
    const parcelId = String(args.parcel_id ?? "");
    const sessionId = String(args.session_id ?? "");
    if (!sessionId) throw new Error(`MCP tool ${name}: session_id is required`);
    const zoneType = args.zone_type as string | undefined;
    switch (name) {
      case "session/init":
        setZoningData(args.parcels as Parcel[], sessionId);
        return { ok: true, parcelCount: (args.parcels as Parcel[])?.length ?? 0 };
      case "get_zoning_rules":
        return getZoningRules(parcelId, sessionId);
      case "get_setback_requirements":
        return getSetbackRequirements(parcelId, sessionId, zoneType);
      case "get_height_limits":
        return getHeightLimits(parcelId, sessionId, zoneType);
      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  },
};
