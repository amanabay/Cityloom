// Lightweight keyword check: Transportation proposals must describe building-level
// actions with transport *rationale*, not claims that modify road/path geometry.
// Flagged proposals are kept for audit (grounding_warning-style) — not silently dropped.

/** Phrases that imply modifying infrastructure geometry (not a building action). */
const ROAD_GEOMETRY_PATTERNS: RegExp[] = [
  /\bwiden(ing)?\b/i,
  /\badd(ing)?\s+(a\s+)?bike\s+lane/i,
  /\bnew\s+road\b/i,
  /\badd(ing)?\s+(a\s+)?(bus\s+)?stop\b/i,
  /\bbuild\s+(a\s+)?(new\s+)?road\b/i,
  /\bextend(ing)?\s+(the\s+)?road\b/i,
  /\badd(ing)?\s+(a\s+)?lane\b/i,
  /\broad\s+widening\b/i,
  /\bnew\s+transit\s+stop\b/i,
  /\bpave\s+(a\s+)?(new\s+)?(road|street)\b/i,
  /\binfrastructure\s+geometry\b/i,
];

export function flagsRoadGeometryRationale(rationale: string): boolean {
  if (!rationale || typeof rationale !== "string") return false;
  return ROAD_GEOMETRY_PATTERNS.some((re) => re.test(rationale));
}

export function transportRationaleFlagMessage(rationale: string): string {
  return (
    `[transport-vocab] Rationale implies road/path geometry modification ` +
    `rather than a building-level action: "${rationale.slice(0, 120)}"`
  );
}
