// Negotiation + MCP tool schemas for domain agents.
// Used for native Qwen/OpenAI-compatible function calling mid-turn.

import type OpenAI from "openai";

/** OpenAI-compatible tool definitions domain agents may call. */
export const DOMAIN_MCP_TOOLS: OpenAI.Chat.ChatCompletionTool[] = [
  {
    type: "function",
    function: {
      name: "get_zoning_rules",
      description:
        "Fetch zoning classification, permitted uses, and FAR for a parcel from the Zoning Code MCP server.",
      parameters: {
        type: "object",
        properties: {
          parcel_id: { type: "string", description: "Parcel ID" },
        },
        required: ["parcel_id"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_height_limits",
      description: "Fetch max height (meters) for a parcel from the Zoning Code MCP server.",
      parameters: {
        type: "object",
        properties: {
          parcel_id: { type: "string", description: "Parcel ID" },
        },
        required: ["parcel_id"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_setback_requirements",
      description: "Fetch front/rear/side setback requirements for a parcel.",
      parameters: {
        type: "object",
        properties: {
          parcel_id: { type: "string", description: "Parcel ID" },
        },
        required: ["parcel_id"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_adjacent_parcels",
      description:
        "Fetch adjacent parcel IDs and types from the Parcel/GIS MCP server (precomputed adjacency graph).",
      parameters: {
        type: "object",
        properties: {
          parcel_id: { type: "string", description: "Parcel ID" },
        },
        required: ["parcel_id"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_existing_infrastructure",
      description:
        "Fetch nearby roads and green spaces for a parcel from the Parcel/GIS MCP server.",
      parameters: {
        type: "object",
        properties: {
          parcel_id: { type: "string", description: "Parcel ID" },
          radius_meters: {
            type: "number",
            description: "Search radius in meters (default 200)",
          },
        },
        required: ["parcel_id"],
      },
    },
  },
];

export const ZONING_TOOLS = new Set([
  "get_zoning_rules",
  "get_height_limits",
  "get_setback_requirements",
]);

export const PARCEL_TOOLS = new Set([
  "get_adjacent_parcels",
  "get_existing_infrastructure",
]);

/** Tools preferred for each domain role (others still available). */
export function toolsForRole(role: string): OpenAI.Chat.ChatCompletionTool[] {
  const r = role.toLowerCase();
  if (r === "transportation") {
    return DOMAIN_MCP_TOOLS.filter((t) =>
      t.type === "function" && PARCEL_TOOLS.has(t.function.name)
    );
  }
  if (r === "sustainability") {
    return DOMAIN_MCP_TOOLS.filter(
      (t) =>
        t.type === "function" &&
        (PARCEL_TOOLS.has(t.function.name) ||
          t.function.name === "get_zoning_rules" ||
          t.function.name === "get_height_limits")
    );
  }
  // zoning + economic: full set
  return DOMAIN_MCP_TOOLS;
}
