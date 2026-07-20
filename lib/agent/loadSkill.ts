// Load domain agent SKILL.md files at runtime.
// Skills live under lib/skills/<role>-agent/SKILL.md and are the source of
// truth for domain behavior (not hard-coded stubs).

import fs from "node:fs";
import path from "node:path";

const skillCache = new Map<string, string>();

/** Minimal fallback if a SKILL.md is missing on disk. */
const FALLBACK_SKILLS: Record<string, string> = {
  zoning: `## Zoning Agent Skill
- Domain: land use, density, height
- MCP: get_zoning_rules, get_setback_requirements, get_height_limits, get_adjacent_parcels
- Cite every constraint via cited_mcp_calls.`,
  transportation: `## Transportation Agent Skill
- Domain: connectivity, roads, transit access
- MCP: get_adjacent_parcels, get_existing_infrastructure
- Cite every constraint via cited_mcp_calls.`,
  sustainability: `## Sustainability Agent Skill
- Domain: green space, parks, environmental protection
- MCP: get_adjacent_parcels, get_zoning_rules
- Enforce green_space_min_pct; cite MCP values.`,
  economic: `## Economic Agent Skill
- Domain: budget, commercial value, tax base
- MCP: get_zoning_rules, get_adjacent_parcels
- Respect budget_cap; cite MCP values.`,
};

/**
 * Load the skill markdown for a domain role (zoning | transportation | …).
 * Cached after first read. Safe to call from the Next.js server runtime.
 */
export function loadAgentSkill(role: string): string {
  const key = role.toLowerCase().trim();
  const cached = skillCache.get(key);
  if (cached) return cached;

  const filePath = path.join(
    process.cwd(),
    "lib",
    "skills",
    `${key}-agent`,
    "SKILL.md"
  );

  try {
    const content = fs.readFileSync(filePath, "utf8").trim();
    if (content.length > 0) {
      skillCache.set(key, content);
      return content;
    }
  } catch (err) {
    console.warn(
      `[loadSkill] Could not read ${filePath}:`,
      err instanceof Error ? err.message : err
    );
  }

  const fallback = FALLBACK_SKILLS[key] ?? `## ${role} Agent Skill\nDomain specialist for urban planning.`;
  skillCache.set(key, fallback);
  return fallback;
}

/** Clear skill cache (tests / hot-reload). */
export function clearSkillCache(): void {
  skillCache.clear();
}
