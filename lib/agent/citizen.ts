// Citizen Persona (Living Phase)
// LLM-powered one-shot critiques of the committed plan.
// Each persona gets a structured LLM call with the final plan as context.

import type { CityState } from "@/lib/all_types";
import { callLLMJson } from "@/lib/llm/client";

export interface CitizenCritique {
  persona: string;
  sentiment: "support" | "neutral" | "oppose";
  concerns: string[];
  suggestions: string[];
}

const PERSONAS = [
  {
    name: "Local Resident",
    perspective:
      "Lives in the neighborhood, cares about quality of life, noise, green space, and property values.",
  },
  {
    name: "Small Business Owner",
    perspective:
      "Runs a local shop, cares about foot traffic, parking, and commercial zoning.",
  },
  {
    name: "Environmental Advocate",
    perspective:
      "Prioritizes parks, tree cover, air quality, and sustainable development.",
  },
  {
    name: "Transit Commuter",
    perspective:
      "Relies on public transit, cares about walkability, bike lanes, and road connectivity.",
  },
  {
    name: "Property Developer",
    perspective:
      "Interested in height allowances, density bonuses, and commercial opportunities.",
  },
];

/**
 * Generate citizen critiques for the committed plan using LLM.
 * Each persona gets a structured one-shot critique call via Qwen Cloud.
 */
export async function generateCitizenCritiques(
  state: CityState,
  brief?: string
): Promise<CitizenCritique[]> {
  const critiques: CitizenCritique[] = [];
  const errors: string[] = [];

  // Build plan summary
  const typeCounts: Record<string, number> = {};
  for (const p of state.parcels) {
    typeCounts[p.type] = (typeCounts[p.type] || 0) + 1;
  }
  const parcelSummary = Object.entries(typeCounts)
    .map(([type, count]) => `${count} ${type}`)
    .join(", ");

  const eventSummary = state.event_log
    .slice(-20)
    .map((e) => `- [${e.type}] ${e.agent}: ${JSON.stringify(e.payload)}`)
    .join("\n");

  const planContext = [
    brief ? `Original brief: "${brief}"` : "",
    `Total parcels: ${state.parcels.length}`,
    `Parcel mix: ${parcelSummary}`,
    `Budget used: $${state.constraints.budget_spent.toLocaleString()} / $${state.constraints.budget_cap.toLocaleString()}`,
    `Green space min: ${state.constraints.green_space_min_pct}%`,
    `Max height: ${state.constraints.max_height}m`,
    `Negotiation rounds: ${state.round}`,
    `\nRecent events:\n${eventSummary}`,
  ]
    .filter(Boolean)
    .join("\n");

  // Run all persona critiques in parallel
  const personaResults = await Promise.all(
    PERSONAS.map(async (persona) => {
      const systemPrompt = `You are simulating a citizen persona in an urban planning consultation.
Your role: ${persona.name}
Your perspective: ${persona.perspective}

Review the proposed urban plan and provide:
1. A sentiment: "support" | "neutral" | "oppose"
2. 1-3 specific concerns from your persona's perspective
3. 1-3 constructive suggestions

Respond with JSON:
{
  "sentiment": "support" | "neutral" | "oppose",
  "concerns": string[],
  "suggestions": string[]
}

Be specific and grounded in the actual plan data. A well-balanced plan with green space, mixed use, and transit access should earn "support" or "neutral". A plan lacking your persona's priorities should earn "oppose".`;

      try {
        const result = await callLLMJson<{
          sentiment: "support" | "neutral" | "oppose";
          concerns: string[];
          suggestions: string[];
        }>(systemPrompt, planContext, {
          temperature: 0.6,
          maxTokens: 1024,
        });

        return {
          persona: persona.name,
          sentiment: result.sentiment,
          concerns: result.concerns.slice(0, 3),
          suggestions: result.suggestions.slice(0, 3),
        };
      } catch (error) {
        errors.push(`${persona.name}: ${error instanceof Error ? error.message : "unknown error"}`);
        return {
          persona: persona.name,
          sentiment: "neutral" as const,
          concerns: ["Unable to fully analyze the plan details"],
          suggestions: ["Ensure the plan considers all community perspectives"],
        };
      }
    })
  );

  critiques.push(...personaResults);

  if (errors.length > 0) {
    console.warn("Citizen critique errors:", errors);
  }

  return critiques;
}
