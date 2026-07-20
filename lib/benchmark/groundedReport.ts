// Deterministic report sections so the Report tab is never empty fluff.
// Prepend when LLM report lacks score markers.

import type { BenchmarkScore, Conflict } from "@/lib/all_types";

export function buildGroundedReportPrefix(args: {
  areaName?: string;
  brief?: string;
  original?: BenchmarkScore | null;
  baseline?: BenchmarkScore | null;
  multiagent?: BenchmarkScore | null;
  groundingClean?: number;
  groundingWarned?: number;
  conflicts?: Conflict[];
  revisionCycles?: number;
}): string {
  const o = args.original;
  const b = args.baseline;
  const m = args.multiagent;
  const totalG =
    (args.groundingClean ?? 0) + (args.groundingWarned ?? 0);
  const gPct =
    totalG > 0
      ? Math.round(((args.groundingClean ?? 0) / totalG) * 100)
      : null;

  const lines: string[] = [
    "# Decision record (grounded)",
    "",
    args.areaName ? `**Area:** ${args.areaName}` : "",
    args.brief ? `**Brief:** ${args.brief}` : "",
    "",
    "## Score comparison",
    "",
    "| Metric | Before (OSM) | Solo planner | Commission |",
    "|--------|-------------:|-------------:|-----------:|",
  ];

  const row = (
    label: string,
    key: keyof BenchmarkScore,
    digits = 0
  ) => {
    const fmt = (s: BenchmarkScore | null | undefined) =>
      s && typeof s[key] === "number"
        ? Number(s[key]).toFixed(digits)
        : "—";
    lines.push(
      `| ${label} | ${fmt(o)} | ${fmt(b)} | ${fmt(m)} |`
    );
  };

  row("Total score", "total_score", 0);
  row("Green %", "green_pct", 1);
  row("Street connectivity", "street_connectivity", 0);
  row("Diversity", "diversity_index", 2);
  row("Violations", "violations", 0);
  row("Budget used", "budget_used", 0);

  lines.push(
    "",
    "## Evidence",
    "",
    gPct != null
      ? `- Grounding: **${gPct}%** clean (${args.groundingClean} clean / ${args.groundingWarned} warned)`
      : "- Grounding: not yet scored",
    args.revisionCycles != null
      ? `- Negotiation rounds: ${args.revisionCycles}`
      : "",
    "",
    "## Conflicts observed",
    ""
  );

  const conflicts = args.conflicts ?? [];
  if (conflicts.length === 0) {
    lines.push("_No open conflicts in final state snapshot._");
  } else {
    for (const c of conflicts.slice(0, 12)) {
      lines.push(
        `- **${c.conflict_type.replace(/_/g, " ")}** · ${c.agents_involved.join(" vs ")} · parcel \`${c.parcel_id.slice(0, 20)}\`${c.tension_narration ? ` — ${c.tension_narration}` : ""}`
      );
    }
  }

  lines.push(
    "",
    "---",
    "",
    "_Metrics use the same `scorePlan` / derived OSM formulas as the live map. Agent rationales below are additional narrative._",
    "",
    ""
  );

  return lines.filter((l) => l !== undefined).join("\n");
}

/** Prepend grounded prefix if report lacks a score table. */
export function ensureGroundedReport(
  report: string | null | undefined,
  args: Parameters<typeof buildGroundedReportPrefix>[0]
): string {
  const body = (report ?? "").trim();
  if (
    body.includes("Score comparison") ||
    body.includes("Decision record (grounded)")
  ) {
    return body || buildGroundedReportPrefix(args);
  }
  return buildGroundedReportPrefix(args) + body;
}
