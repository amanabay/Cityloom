// Offline benchmark API — returns mean±min/max tables + CSV for n runs.
// Does not call Qwen (fast, deterministic given seed). For live LLM scoring
// use the interactive session pipeline instead.

import { NextRequest, NextResponse } from "next/server";
import { runOfflineHarness } from "@/lib/benchmark/runHarness";

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json().catch(() => ({}))) as {
      n?: number;
      brief_ids?: string[];
      seed?: number;
    };

    const result = runOfflineHarness({
      n: body.n ?? 3,
      briefIds: body.brief_ids,
      seed: body.seed ?? 42,
    });

    return NextResponse.json({
      n_runs_total: result.runs.length,
      summaries: result.summaries,
      markdown: result.markdown,
      csv: result.csv,
      runs: result.runs,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : "Benchmark failed",
      },
      { status: 500 }
    );
  }
}

export async function GET() {
  const result = runOfflineHarness({ n: 3 });
  return NextResponse.json({
    n_runs_total: result.runs.length,
    summaries: result.summaries,
    markdown: result.markdown,
    csv: result.csv,
  });
}
