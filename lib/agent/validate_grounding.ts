// Strict grounding validator: match cited_mcp_calls against the real
// per-round MCP call ledger. Soft-fail only (sets grounding_warning).

import type { McpCallRecord, McpCitation, ProposalAction } from "@/lib/all_types";

export interface GroundingResult {
  ok: boolean;
  /** Human-readable reasons for each failed citation (empty when ok). */
  failures: string[];
}

function parcelIdFromParams(params: Record<string, unknown> | undefined): string | null {
  if (!params) return null;
  const raw = params.parcel_id ?? params.parcelId;
  return raw != null ? String(raw) : null;
}

function normalizeValue(v: unknown): string {
  if (v == null) return "";
  if (typeof v === "string") return v.trim().toLowerCase();
  if (typeof v === "number" || typeof v === "boolean") return String(v).toLowerCase();
  try {
    return JSON.stringify(v).toLowerCase();
  } catch {
    return String(v).toLowerCase();
  }
}

/**
 * True if the citation's returned_value appears in the ledger response
 * (as a substring of the normalized JSON/string form).
 *
 * LLMs often return numbers (40) or objects instead of strings — never call
 * .trim() on the raw value without coercing first.
 */
function valueMatchesResponse(
  returnedValue: unknown,
  response: unknown
): boolean {
  const asString =
    returnedValue == null
      ? ""
      : typeof returnedValue === "string"
        ? returnedValue
        : typeof returnedValue === "number" || typeof returnedValue === "boolean"
          ? String(returnedValue)
          : (() => {
              try {
                return JSON.stringify(returnedValue);
              } catch {
                return String(returnedValue);
              }
            })();

  const needle = normalizeValue(asString);
  if (!needle) return false;
  const hay = normalizeValue(response);
  if (hay.includes(needle)) return true;

  // Also accept numeric equality when citation is "40" and response has max_height: 40
  if (response && typeof response === "object" && !Array.isArray(response)) {
    for (const v of Object.values(response as Record<string, unknown>)) {
      if (normalizeValue(v) === needle) return true;
      if (typeof v === "number" && String(v) === asString.trim()) return true;
    }
  }
  return false;
}

/**
 * Match a single citation against ledger records for the same tool.
 * Prefers same parcel_id when both cite and record include it.
 */
export function matchCitation(
  citation: McpCitation,
  ledger: McpCallRecord[],
  /** When set, prefer records for this parcel (proposal target). */
  preferredParcelId?: string
): boolean {
  const tool = (citation.tool ?? "").trim();
  if (!tool) return false;

  const citeParcel =
    parcelIdFromParams(citation.parameters as Record<string, unknown>) ??
    preferredParcelId ??
    null;

  const sameTool = ledger.filter((r) => r.tool === tool);
  if (sameTool.length === 0) return false;

  const parcelScoped = citeParcel
    ? sameTool.filter((r) => {
        const rp = parcelIdFromParams(r.parameters as Record<string, unknown>);
        return rp == null || rp === citeParcel;
      })
    : sameTool;

  const pool = parcelScoped.length > 0 ? parcelScoped : sameTool;

  return pool.some((r) => valueMatchesResponse(citation.returned_value, r.response));
}

/**
 * Validate all citations on a proposal against the ledger.
 * - Empty citations + non-trivial rationale → not ok (ungrounded claim)
 * - Empty citations + empty/short rationale → ok (no claim to ground)
 * - Any citation that fails to match → not ok
 */
export function validateGrounding(
  action: Pick<ProposalAction, "rationale" | "cited_mcp_calls" | "parcel_id">,
  ledger: McpCallRecord[]
): GroundingResult {
  const cites = action.cited_mcp_calls ?? [];
  const rationale = (action.rationale ?? "").trim();

  if (cites.length === 0) {
    if (rationale.length > 10) {
      return {
        ok: false,
        failures: ["rationale present but cited_mcp_calls is empty"],
      };
    }
    return { ok: true, failures: [] };
  }

  const failures: string[] = [];
  for (const c of cites) {
    if (!matchCitation(c, ledger, action.parcel_id)) {
      failures.push(
        `no ledger match for tool=${c.tool} value=${String(c.returned_value).slice(0, 60)}`
      );
    }
  }

  return { ok: failures.length === 0, failures };
}

/**
 * Apply grounding flags to a list of proposals. Returns stats + updated list.
 */
export function applyGroundingToProposals(
  proposals: ProposalAction[],
  ledger: McpCallRecord[]
): {
  proposals: ProposalAction[];
  clean: number;
  warned: number;
} {
  let clean = 0;
  let warned = 0;
  const out = proposals.map((p) => {
    try {
      const result = validateGrounding(p, ledger);
      if (result.ok) {
        clean++;
        return { ...p, grounding_warning: false };
      }
      warned++;
      return { ...p, grounding_warning: true };
    } catch (err) {
      // Never let grounding crash a domain agent mid-session
      console.warn("[grounding] validate threw — marking warned", err);
      warned++;
      return { ...p, grounding_warning: true };
    }
  });
  return { proposals: out, clean, warned };
}
