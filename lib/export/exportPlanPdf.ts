// Plan PDF export — one-click download.
// Prefer a high-resolution parcel plan map (full footprint detail) and
// include report-page narrative (score story, insights, decision text).

import {
  composePoster,
  type PosterMetric,
  captureMapCanvas,
} from "./posterComposer";
import { getPosterAspect } from "./posterComposer";
import { getPosterTheme } from "./posterThemes";
import { loadPosterFonts } from "./posterFonts";
import {
  canvasToPdfBlob,
  downloadBlob,
  planPdfFilename,
} from "./canvasToPdf";
import { drawParcelMiniMap } from "./drawParcelMiniMap";
import type { Parcel } from "@/lib/all_types";

export { printPlanPoster } from "./printPlanPoster";
export { captureMapCanvas };

export type PlanPdfMetric = PosterMetric;

export interface DownloadPlanPdfArgs {
  title: string;
  subtitle: string;
  metrics: PlanPdfMetric[];
  narrative?: string;
  /** Decision rationale / report page body (insights, land-use story). */
  reportBody?: string;
  /** Live map canvas; used when high quality; else high-res parcel map. */
  sourceCanvas?: HTMLCanvasElement | null;
  /** Used for high-detail plan drawing (preferred for print fidelity). */
  parcels?: Array<{
    geometry: Parcel["geometry"];
    type?: string;
    height?: number;
    id?: string;
    changed?: boolean;
  }> | null;
  scoreBefore?: number | null;
  scoreAfter?: number | null;
  returnBlobOnly?: boolean;
}

export type DownloadPlanPdfResult = {
  ok: boolean;
  error?: string;
  blob?: Blob;
};

function isUsableCanvas(c: HTMLCanvasElement | null | undefined): boolean {
  if (!c || c.width < 64 || c.height < 64) return false;
  try {
    const ctx = c.getContext("2d");
    if (!ctx) return c.width > 200 && c.height > 200;
    const sample = ctx.getImageData(
      Math.floor(c.width / 2),
      Math.floor(c.height / 2),
      1,
      1
    ).data;
    if (sample[0] + sample[1] + sample[2] + sample[3] > 0) return true;
    for (const [x, y] of [
      [20, 20],
      [c.width - 20, 20],
      [20, c.height - 20],
    ] as const) {
      const px = ctx.getImageData(x, y, 1, 1).data;
      if (px[0] + px[1] + px[2] > 15) return true;
    }
    return false;
  } catch {
    return c.width > 200 && c.height > 200;
  }
}

/**
 * Build the best available map surface for the PDF:
 * always generate a high-res parcel plan; prefer WebGL capture only when
 * it is large enough to be useful (else parcel plan wins for detail).
 */
function resolveMapCanvas(args: DownloadPlanPdfArgs): HTMLCanvasElement | null {
  const detailMap =
    args.parcels && args.parcels.length > 0
      ? drawParcelMiniMap(args.parcels, {
          width: 2200,
          height: 1650,
          title: `${args.parcels.length} parcels · Cityloom plan`,
          emphasizeChanged: args.parcels.some((p) => p.changed),
        })
      : null;

  const live =
    args.sourceCanvas && isUsableCanvas(args.sourceCanvas)
      ? args.sourceCanvas
      : null;

  // Prefer live map only when it has substantial resolution; otherwise
  // the vector parcel plan is sharper in print.
  if (live && live.width >= 900 && live.height >= 600) {
    return live;
  }
  return detailMap ?? live;
}

/**
 * Compose the plan page and download as PDF (one click, no dialog).
 */
export async function downloadPlanPdf(
  args: DownloadPlanPdfArgs
): Promise<DownloadPlanPdfResult> {
  if (typeof window === "undefined") {
    return { ok: false, error: "Not in browser" };
  }

  try {
    await loadPosterFonts();
    const theme = getPosterTheme("mono");
    // Taller portrait so map + report body both fit
    const aspect = {
      ...getPosterAspect("portrait"),
      width: 1414,
      height: 2200,
    };

    const mapCanvas = resolveMapCanvas(args);

    let narrative = args.narrative ?? "";
    if (
      args.scoreBefore != null &&
      args.scoreAfter != null &&
      Number.isFinite(args.scoreBefore) &&
      Number.isFinite(args.scoreAfter)
    ) {
      const d = args.scoreAfter - args.scoreBefore;
      const scoreLine = `Score ${Math.round(args.scoreBefore)} → ${Math.round(args.scoreAfter)} (${d >= 0 ? "+" : ""}${Math.round(d)} pts).`;
      narrative = narrative ? `${scoreLine} ${narrative}` : scoreLine;
    }

    const canvas = composePoster({
      sourceCanvas: mapCanvas,
      theme,
      aspect,
      title: args.title,
      subtitle: args.subtitle,
      metrics: args.metrics,
      narrative,
      reportBody: args.reportBody,
    });
    const blob = canvasToPdfBlob(canvas);
    if (args.returnBlobOnly) {
      return { ok: true, blob };
    }
    downloadBlob(blob, planPdfFilename(args.title));
    return { ok: true, blob };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : "PDF export failed",
    };
  }
}

/** @deprecated use downloadPlanPdf */
export async function downloadPlanPoster(args: DownloadPlanPdfArgs) {
  return downloadPlanPdf(args);
}

/** Build the default 3-metric strip for the PDF header band. */
export function buildPosterMetrics(input: {
  scoreAfter?: number | null;
  greenAfter?: number | null;
  scoreDelta?: number | null;
  groundingPct?: number | null;
  transformedCount?: number | null;
}): PlanPdfMetric[] {
  const metrics: PlanPdfMetric[] = [];

  if (input.scoreAfter != null && Number.isFinite(input.scoreAfter)) {
    metrics.push({
      value: String(Math.round(input.scoreAfter)),
      label: "Plan score",
    });
  }
  if (input.greenAfter != null && Number.isFinite(input.greenAfter)) {
    const g = input.greenAfter;
    const pct = g <= 1 ? g * 100 : g;
    metrics.push({
      value: `${pct.toFixed(1)}%`,
      label: "Green space",
    });
  }
  if (
    metrics.length < 3 &&
    input.scoreDelta != null &&
    Number.isFinite(input.scoreDelta)
  ) {
    const d = input.scoreDelta;
    metrics.push({
      value: `${d >= 0 ? "+" : ""}${Math.round(d)}`,
      label: "Score change",
    });
  }
  if (metrics.length < 3 && input.groundingPct != null) {
    metrics.push({
      value: `${Math.round(input.groundingPct)}%`,
      label: "Evidence",
    });
  }
  if (metrics.length < 3 && input.transformedCount != null) {
    metrics.push({
      value: String(input.transformedCount),
      label: "Parcels changed",
    });
  }
  while (metrics.length < 3) {
    metrics.push({ value: "—", label: "—" });
  }
  return metrics.slice(0, 3);
}

export const buildPlanPdfMetrics = buildPosterMetrics;
