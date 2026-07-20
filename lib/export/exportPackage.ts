// Bundle PDF + CSV + GeoJSON into one zip (fflate).

import { zipSync, strToU8 } from "fflate";
import { downloadBlob, planPdfFilename } from "./canvasToPdf";

export interface ExportPackageFiles {
  baseName: string;
  pdfBlob?: Blob | null;
  csvText?: string | null;
  geojsonText?: string | null;
}

export async function downloadExportPackage(
  files: ExportPackageFiles
): Promise<{ ok: boolean; error?: string }> {
  if (typeof window === "undefined") {
    return { ok: false, error: "Not in browser" };
  }

  const entries: Record<string, Uint8Array> = {};
  const base =
    files.baseName.replace(/[^a-z0-9-_]+/gi, "-").replace(/^-+|-+$/g, "") ||
    "cityloom-plan";

  if (files.pdfBlob) {
    entries[`${base}.pdf`] = new Uint8Array(await files.pdfBlob.arrayBuffer());
  }
  if (files.csvText) {
    entries[`${base}.csv`] = strToU8(files.csvText);
  }
  if (files.geojsonText) {
    entries[`${base}.geojson`] = strToU8(files.geojsonText);
  }

  if (Object.keys(entries).length === 0) {
    return { ok: false, error: "Nothing to export" };
  }

  try {
    const zipped = zipSync(entries, { level: 6 });
    // Copy into a fresh ArrayBuffer-backed view for Blob (avoids SharedArrayBuffer typing)
    const copy = new Uint8Array(zipped.byteLength);
    copy.set(zipped);
    downloadBlob(
      new Blob([copy], { type: "application/zip" }),
      `${base}-package.zip`
    );
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : "Zip failed",
    };
  }
}

export function slugPlanName(title: string): string {
  return planPdfFilename(title).replace(/\.pdf$/i, "") || "cityloom-plan";
}
