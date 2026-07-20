/**
 * Cityloom plan PDF canvas composer.
 * Map snapshot + title + metric strip + narrative for downloadable reports.
 */

import type { PosterTheme } from "./posterThemes";

const MAX_DIMENSION = 4096;

export interface PosterAspect {
  id: string;
  name: string;
  hint: string;
  width: number;
  height: number;
}

export const posterAspects: PosterAspect[] = [
  { id: "portrait", name: "Portrait", hint: "A-series · print", width: 1414, height: 2000 },
  { id: "square", name: "Square", hint: "1:1 · social", width: 1600, height: 1600 },
  { id: "phone", name: "Phone", hint: "9:16 · wallpaper", width: 1080, height: 1920 },
];

export function getPosterAspect(id: string): PosterAspect {
  return posterAspects.find((a) => a.id === id) ?? posterAspects[0];
}

export interface PosterMetric {
  value: string;
  label: string;
}

export interface ComposePosterParams {
  /** Map capture; may be empty/placeholder when capture fails. */
  sourceCanvas: HTMLCanvasElement | null;
  theme: PosterTheme;
  aspect: PosterAspect;
  title: string;
  subtitle: string;
  metrics: PosterMetric[];
  /** Optional plain-language body (also drawn under the map when map present). */
  narrative?: string;
  /**
   * Extra report body (decision rationale, insights). Drawn below the map
   * so the PDF matches the plan story page.
   */
  reportBody?: string;
}

const FONT_FALLBACK =
  '"Helvetica Neue", "Segoe UI", system-ui, -apple-system, sans-serif';
const TITLE_FONT = `"Big Shoulders", "IBM Plex Sans", ${FONT_FALLBACK}`;
const BODY_FONT = `"IBM Plex Sans", ${FONT_FALLBACK}`;

const ATTRIBUTION = "© OpenStreetMap contributors · Cityloom";

export function composePoster(params: ComposePosterParams): HTMLCanvasElement {
  const {
    sourceCanvas,
    theme,
    aspect,
    title,
    subtitle,
    metrics,
    narrative,
    reportBody,
  } = params;

  const width = Math.min(aspect.width, MAX_DIMENSION);
  const height = Math.min(aspect.height, MAX_DIMENSION);
  const type = theme.typography;
  const s = Math.min(width, height) / 1600;

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.textBaseline = "alphabetic";

  ctx.fillStyle = theme.background;
  ctx.fillRect(0, 0, width, height);

  const margin = Math.round(64 * s);
  const contentX = margin;
  const contentW = width - margin * 2;

  const footerH = Math.round(44 * s);
  drawFooter(ctx, width, height, footerH, type, s);

  const stripMetrics = metrics.slice(0, 3);
  const stripH = stripMetrics.length > 0 ? Math.round(110 * s) : 0;
  const stripTop = height - footerH - stripH;
  if (stripMetrics.length > 0) {
    drawMetricStrip(ctx, contentX, stripTop, contentW, stripMetrics, type, s);
  }

  // Compact header so the map keeps the majority of the page
  const titleTop = margin;
  const titleSize = Math.round(48 * s);
  const subtitleSize = Math.round(22 * s);
  ctx.textAlign = "left";

  ctx.font = `700 ${titleSize}px ${TITLE_FONT}`;
  ctx.fillStyle = type.title;
  const titleLines = wrapText(ctx, title || "Untitled plan", contentW, 2);
  let ty = titleTop + titleSize;
  const titleLineGap = Math.round(titleSize * 1.08);
  for (const line of titleLines) {
    ctx.fillText(line, contentX, ty);
    ty += titleLineGap;
  }

  const ruleY = ty - titleLineGap + Math.round(16 * s);
  ctx.strokeStyle = type.accent;
  ctx.lineWidth = Math.max(1, Math.round(2.5 * s));
  ctx.beginPath();
  ctx.moveTo(contentX, ruleY);
  ctx.lineTo(contentX + Math.round(100 * s), ruleY);
  ctx.stroke();

  let subtitleBottom = ruleY;
  if (subtitle) {
    ctx.font = `500 ${subtitleSize}px ${BODY_FONT}`;
    ctx.fillStyle = type.subtitle;
    const subLines = wrapText(ctx, subtitle, contentW, 2);
    let subY = ruleY + Math.round(16 * s) + subtitleSize;
    for (const line of subLines) {
      ctx.fillText(line, contentX, subY);
      subY += Math.round(subtitleSize * 1.28);
    }
    subtitleBottom = subY;
  }

  const hasReport = !!(reportBody?.trim() || narrative?.trim());
  // Map gets ~55–60% of page; report strip is readable below
  const reportReserve = hasReport ? Math.round(height * 0.18) : 0;
  const viewTop = subtitleBottom + Math.round(20 * s);
  const viewBottom = stripTop - Math.round(16 * s) - reportReserve;
  const viewRegion = {
    x: contentX,
    y: viewTop,
    w: contentW,
    h: Math.max(120, viewBottom - viewTop),
  };

  const hasMap =
    sourceCanvas != null &&
    sourceCanvas.width > 0 &&
    sourceCanvas.height > 0;

  if (hasMap && sourceCanvas) {
    drawViewCover(ctx, sourceCanvas, viewRegion);
  } else {
    drawNarrativeFallback(ctx, viewRegion, narrative, type, s);
  }

  if (hasReport && reportReserve > 0) {
    // Keep narrative (score line) and report body as separate paragraphs —
    // never flatten with " · " (that produced the jumbled PDF text).
    const parts = [narrative?.trim(), reportBody?.trim()].filter(
      (p): p is string => !!p
    );
    const reportTop = viewRegion.y + viewRegion.h + Math.round(14 * s);
    const reportH = stripTop - reportTop - Math.round(10 * s);
    if (reportH > 36 && parts.length > 0) {
      drawReportBody(
        ctx,
        { x: contentX, y: reportTop, w: contentW, h: reportH },
        parts.join("\n\n"),
        type,
        s
      );
    }
  }

  return canvas;
}

/** Fill region cropping source to cover (max map detail on the page). */
function drawViewCover(
  ctx: CanvasRenderingContext2D,
  source: HTMLCanvasElement,
  region: { x: number; y: number; w: number; h: number }
): void {
  if (source.width === 0 || source.height === 0 || region.w <= 0 || region.h <= 0) {
    return;
  }
  const srcAspect = source.width / source.height;
  const regionAspect = region.w / region.h;

  let sx = 0;
  let sy = 0;
  let sw = source.width;
  let sh = source.height;
  if (srcAspect > regionAspect) {
    // Source wider — crop sides
    sw = Math.round(source.height * regionAspect);
    sx = Math.round((source.width - sw) / 2);
  } else {
    sh = Math.round(source.width / regionAspect);
    sy = Math.round((source.height - sh) / 2);
  }

  // Rounded clip
  ctx.save();
  roundRect(ctx, region.x, region.y, region.w, region.h, Math.round(10));
  ctx.clip();
  ctx.drawImage(
    source,
    sx,
    sy,
    sw,
    sh,
    region.x,
    region.y,
    region.w,
    region.h
  );
  ctx.restore();

  ctx.strokeStyle = "rgba(76,122,94,0.45)";
  ctx.lineWidth = 2;
  roundRect(ctx, region.x, region.y, region.w, region.h, Math.round(10));
  ctx.stroke();
}

function drawReportBody(
  ctx: CanvasRenderingContext2D,
  region: { x: number; y: number; w: number; h: number },
  body: string,
  type: PosterTheme["typography"],
  s: number
): void {
  if (!body.trim() || region.h <= 0) return;
  const fontSize = Math.round(18 * s);
  const gap = Math.round(fontSize * 1.38);
  const paraGap = Math.round(fontSize * 0.55);
  ctx.font = `500 ${fontSize}px ${BODY_FONT}`;
  ctx.fillStyle = type.subtitle;
  ctx.textAlign = "left";

  // Split on blank lines / markdown headers into paragraphs, then wrap each
  const paragraphs = body
    .replace(/\r\n/g, "\n")
    .split(/\n{2,}/)
    .map((p) =>
      p
        .replace(/^#+\s*/gm, "")
        .replace(/^[-*]\s+/gm, "• ")
        .replace(/\n+/g, " ")
        .replace(/\s+/g, " ")
        .trim()
    )
    .filter(Boolean);

  const maxLines = Math.max(3, Math.floor(region.h / gap));
  let ly = region.y + fontSize;
  let linesDrawn = 0;

  for (let pi = 0; pi < paragraphs.length; pi++) {
    if (linesDrawn >= maxLines || ly > region.y + region.h) break;
    const remaining = maxLines - linesDrawn;
    const wrapped = wrapText(ctx, paragraphs[pi], region.w, remaining);
    for (const line of wrapped) {
      if (ly > region.y + region.h || linesDrawn >= maxLines) break;
      ctx.fillText(line, region.x, ly);
      ly += gap;
      linesDrawn++;
    }
    if (pi < paragraphs.length - 1) ly += paraGap;
  }
}

/** Placeholder map region when WebGL capture is unavailable. */
function drawNarrativeFallback(
  ctx: CanvasRenderingContext2D,
  region: { x: number; y: number; w: number; h: number },
  narrative: string | undefined,
  type: PosterTheme["typography"],
  s: number
): void {
  if (region.w <= 0 || region.h <= 0) return;

  ctx.fillStyle = "rgba(255,255,255,0.04)";
  ctx.strokeStyle = type.accent;
  ctx.lineWidth = Math.max(1, Math.round(2 * s));
  roundRect(ctx, region.x, region.y, region.w, region.h, Math.round(12 * s));
  ctx.fill();
  ctx.stroke();

  const body = narrative?.trim() ||
    "Plan metrics below. Open Cityloom to view the live map.";
  const fontSize = Math.round(28 * s);
  ctx.font = `500 ${fontSize}px ${BODY_FONT}`;
  ctx.fillStyle = type.subtitle;
  ctx.textAlign = "left";

  const pad = Math.round(40 * s);
  const lines = wrapText(ctx, body, region.w - pad * 2, 8);
  let ly = region.y + pad + fontSize;
  const gap = Math.round(fontSize * 1.35);
  for (const line of lines) {
    if (ly > region.y + region.h - pad) break;
    ctx.fillText(line, region.x + pad, ly);
    ly += gap;
  }
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawViewContained(
  ctx: CanvasRenderingContext2D,
  source: HTMLCanvasElement,
  region: { x: number; y: number; w: number; h: number }
): void {
  if (source.width === 0 || source.height === 0 || region.w <= 0 || region.h <= 0) {
    return;
  }
  const srcAspect = source.width / source.height;
  const regionAspect = region.w / region.h;

  let drawW = region.w;
  let drawH = region.h;
  if (srcAspect > regionAspect) {
    drawH = region.w / srcAspect;
  } else {
    drawW = region.h * srcAspect;
  }
  const dx = region.x + (region.w - drawW) / 2;
  const dy = region.y + (region.h - drawH) / 2;
  ctx.drawImage(source, 0, 0, source.width, source.height, dx, dy, drawW, drawH);
}

function drawMetricStrip(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  metrics: PosterMetric[],
  type: PosterTheme["typography"],
  s: number
): void {
  const n = metrics.length;
  const colW = width / n;
  const valueSize = Math.round(56 * s);
  const labelSize = Math.round(22 * s);

  ctx.strokeStyle = type.accent;
  ctx.lineWidth = Math.max(1, Math.round(2 * s));
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + width, y);
  ctx.stroke();

  ctx.textAlign = "left";
  for (let i = 0; i < n; i++) {
    const cx = x + colW * i;
    const m = metrics[i];

    ctx.font = `700 ${valueSize}px ${TITLE_FONT}`;
    ctx.fillStyle = type.metricValue;
    ctx.fillText(m.value, cx, y + Math.round(36 * s) + valueSize);

    ctx.font = `500 ${labelSize}px ${BODY_FONT}`;
    ctx.fillStyle = type.metricLabel;
    ctx.fillText(
      m.label.toUpperCase(),
      cx,
      y + Math.round(36 * s) + valueSize + Math.round(30 * s)
    );
  }
}

function drawFooter(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  footerH: number,
  type: PosterTheme["typography"],
  s: number
): void {
  const margin = Math.round(96 * s);
  const fontSize = Math.round(22 * s);
  const baselineY = height - Math.round(footerH / 2) + Math.round(fontSize / 3);

  ctx.font = `600 ${fontSize}px ${BODY_FONT}`;
  ctx.fillStyle = type.subtitle;
  ctx.textAlign = "left";
  ctx.fillText("Cityloom", margin, baselineY);

  ctx.font = `500 ${fontSize}px ${BODY_FONT}`;
  ctx.fillStyle = type.metricLabel;
  ctx.textAlign = "right";
  ctx.fillText(ATTRIBUTION, width - margin, baselineY);
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [text];

  const lines: string[] = [];
  let current = "";

  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const candidate = current ? `${current} ${word}` : word;

    if (current && ctx.measureText(candidate).width > maxWidth) {
      lines.push(current);
      current = word;
      if (lines.length === maxLines) {
        current = words.slice(i).join(" ");
        break;
      }
    } else {
      current = candidate;
    }
  }

  if (lines.length < maxLines) {
    lines.push(current);
  } else {
    lines[maxLines - 1] = current;
  }

  const last = lines.length - 1;
  if (ctx.measureText(lines[last]).width > maxWidth) {
    let truncated = lines[last];
    while (
      truncated.length > 1 &&
      ctx.measureText(`${truncated}…`).width > maxWidth
    ) {
      truncated = truncated.slice(0, -1);
    }
    lines[last] = `${truncated.trimEnd()}…`;
  }

  return lines;
}

export function posterToBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), "image/png");
  });
}

export function posterFilename(title: string, themeId: string): string {
  const slug =
    (title || "poster")
      .replace(/[^a-z0-9]+/gi, "-")
      .replace(/^-+|-+$/g, "")
      .toLowerCase() || "poster";
  return `cityloom-plan-${slug}-${themeId}.png`;
}

export function downloadPoster(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/**
 * Capture the largest canvas under a container (deck.gl often has multiple).
 * Composites maplibre + deck when both exist.
 */
export function captureMapCanvas(
  container: HTMLElement | null
): HTMLCanvasElement | null {
  if (!container) return null;
  const canvases = Array.from(container.querySelectorAll("canvas")).filter(
    (c) => c.width > 8 && c.height > 8
  );
  if (canvases.length === 0) return null;

  // Prefer the largest pixel area (usually the WebGL deck canvas)
  canvases.sort((a, b) => b.width * b.height - a.width * a.height);
  try {
    const base = canvases[0];
    const copy = document.createElement("canvas");
    copy.width = base.width;
    copy.height = base.height;
    const cctx = copy.getContext("2d");
    if (!cctx) return null;
    // Draw all canvases back-to-front (DOM order) scaled to base size
    const ordered = Array.from(container.querySelectorAll("canvas")).filter(
      (c) => c.width > 8 && c.height > 8
    );
    for (const c of ordered) {
      try {
        cctx.drawImage(c, 0, 0, copy.width, copy.height);
      } catch {
        /* skip tainted/cross-origin */
      }
    }
    return copy;
  } catch {
    return null;
  }
}
