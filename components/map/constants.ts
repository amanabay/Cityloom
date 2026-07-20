// Map viewport defaults and color ramps.
//
// THREE SEPARATE COLOR DIMENSIONS (must not share hues):
//
// 1. AGENT identity  — Okabe–Ito categorical (colorblind-safe), never
//    equal to state tokens. See AGENT_COLORS.
// 2. NEGOTIATION STATE — exclusive CSS tokens:
//      redline      #C1432B  conflict / counter
//      amber        #D6A24C  citation / grounding ONLY
//      survey-green #4C7A5E  resolved / transformed-commit
// 3. CHANGE detection — saturation/luminance (full land-use color vs
//    monochrome ink), not a fourth hue family competing with agents.
//
// Base tokens (RGB):
//   background       #16324F  → [ 22,  50,  79]
//   foreground       #EDEBE3  → [237, 235, 227]
//   accent (amber)   #D6A24C  → [214, 162,  76]  STATE only
//   redline          #C1432B  → [193,  67,  43]  STATE only
//   survey-green     #4C7A5E  → [ 76, 122,  94]  STATE only

// Default camera: Berlin Mitte (high OSM density demo core).
// Quick-picks override this on select.
export const INITIAL_VIEW_STATE = {
  latitude: 52.5205,
  longitude: 13.405,
  zoom: 14.8,
  pitch: 30,
  bearing: 0,
};

/** Negotiation-state RGB (exclusive — no agent may match these). */
export const STATE_COLORS = {
  redline: [193, 67, 43] as [number, number, number],
  amber: [214, 162, 76] as [number, number, number],
  surveyGreen: [76, 122, 94] as [number, number, number],
  ink: [22, 50, 79] as [number, number, number],
  paper: [237, 235, 227] as [number, number, number],
  muted: [138, 151, 168] as [number, number, number],
};

/**
 * Parcel type palette — muted substrate for Plan / Agents / Hotspots.
 * Kept moderate-sat so basemap + agent overlays stay readable.
 * Diff lens uses PARCEL_COLORS_VIVID via parcelFillDiff* helpers only.
 */
export const PARCEL_COLORS: Record<string, [number, number, number, number]> =
  {
    residential: [200, 180, 135, 200], // warm sand
    commercial: [124, 155, 184, 200], // blueprint steel
    park: [100, 140, 125, 200], // soft sage (NOT survey-green #4C7A5E)
    road: [85, 106, 128, 200], // dim blueprint
    civic: [160, 145, 120, 200], // stone (NOT amber)
    empty: [30, 58, 92, 150], // deep blueprint
  };

/** Diff-lens only — high chroma so changed land uses pop on the swipe map. */
export const PARCEL_COLORS_VIVID: Record<
  string,
  [number, number, number, number]
> = {
  residential: [255, 110, 50, 245],
  commercial: [30, 160, 255, 245],
  park: [20, 230, 120, 245],
  road: [255, 200, 40, 245],
  civic: [200, 90, 255, 245],
  empty: [100, 130, 180, 200],
};

/**
 * Agent identity — Okabe–Ito-inspired categorical palette, toned for dark
 * blueprint UI. Explicitly avoided:
 *   survey-green [76,122,94], amber [214,162,76], redline [193,67,43]
 *
 *   zoning         #CC79A7  reddish purple
 *   transportation #56B4E9  sky blue
 *   sustainability #0072B2  blue (not green — green reserved for resolved)
 *   economic       #D55E00  vermillion (warmer than redline)
 *   coordinator    #E69F00  orange-gold (distinct from amber #D6A24C)
 *   citizen        #999999  gray
 *   user           paper
 */
export const AGENT_COLORS: Record<string, [number, number, number, number]> = {
  zoning: [204, 121, 167, 220], // Okabe-Ito reddish purple
  transportation: [86, 180, 233, 220], // sky blue
  sustainability: [0, 114, 178, 220], // blue (ecology / water, not resolved-green)
  // Bright vermillion-orange — kept ≥55 RGB units from redline #C1432B
  economic: [255, 120, 30, 220],
  coordinator: [230, 159, 0, 220], // Okabe-Ito orange (not amber #D6A24C)
  citizen: [153, 153, 153, 220], // gray
  user: [237, 235, 227, 220], // paper
  baseline: [140, 140, 160, 220], // neutral for solo-agent viz
};

/** Euclidean RGB distance (for palette audits / tests). */
export function rgbDistance(
  a: [number, number, number] | number[],
  b: [number, number, number] | number[]
): number {
  const dr = a[0] - b[0];
  const dg = a[1] - b[1];
  const db = a[2] - b[2];
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

/** Minimum allowed RGB distance between any agent and a state token. */
export const MIN_AGENT_STATE_RGB_DISTANCE = 55;

/**
 * Desaturate a land-use color toward blueprint ink/paper (unchanged parcels).
 * sat 0 = mono ink wash, 1 = full land-use color.
 */
export function desaturateTowardInk(
  rgba: [number, number, number, number] | number[],
  sat: number,
  alpha = 160
): [number, number, number, number] {
  const ink = STATE_COLORS.ink;
  const s = Math.max(0, Math.min(1, sat));
  // Mix toward a lifted ink (readable on dark basemap)
  const wash: [number, number, number] = [
    Math.round(ink[0] * 0.55 + 90 * 0.45),
    Math.round(ink[1] * 0.55 + 100 * 0.45),
    Math.round(ink[2] * 0.55 + 120 * 0.45),
  ];
  return [
    Math.round(rgba[0] * s + wash[0] * (1 - s)),
    Math.round(rgba[1] * s + wash[1] * (1 - s)),
    Math.round(rgba[2] * s + wash[2] * (1 - s)),
    alpha,
  ];
}

/** Standard plan-mode land-use fill (muted palette). */
export function parcelFillSaturated(
  type: string,
  alpha = 220
): [number, number, number, number] {
  const base = PARCEL_COLORS[type] ?? [66, 66, 66, 150];
  return [base[0], base[1], base[2], alpha];
}

/** Muted fill for unchanged / background parcels (plan mode). */
export function parcelFillMuted(
  type: string,
  alpha = 140
): [number, number, number, number] {
  const base = PARCEL_COLORS[type] ?? [66, 66, 66, 150];
  return desaturateTowardInk(base, 0.22, alpha);
}

/** Diff lens — vivid fill for *changed* parcels only. */
export function parcelFillDiffChanged(
  type: string,
  alpha = 250
): [number, number, number, number] {
  const base =
    PARCEL_COLORS_VIVID[type] ?? PARCEL_COLORS[type] ?? [66, 66, 66, 150];
  return [base[0], base[1], base[2], alpha];
}

/** Diff lens — soft type-tinted fill for unchanged silhouettes. */
export function parcelFillDiffUnchanged(
  type: string,
  alpha = 155
): [number, number, number, number] {
  const base = PARCEL_COLORS[type] ?? [66, 66, 66, 150];
  return desaturateTowardInk(base, 0.4, alpha);
}

// Easing shared by commit height-growth and volumetric resolve
export const EASE_OUT_CUBIC = (t: number) => 1 - Math.pow(1 - t, 3);
/** Overshoot ease (commit height bounce) — same family as resolve motion. */
export const EASE_OUT_BACK = (t: number) => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};

/** Persistent lift (meters) for changed parcels after commit. */
export const CHANGED_PARCEL_LIFT_M = 6;
/** Commit height animation duration. */
export const COMMIT_HEIGHT_ANIM_MS = 900;

/** @deprecated Vertical explode offset unused — viz is volumetric blend. */
export const EXPLODED_LAYER_OFFSET = 50;
export const VOLUMETRIC_BLEND = true;

// Conflict contour uses redline (conflict state), NOT amber (citations).
export const CONFLICT_HIGHLIGHT_COLOR: [number, number, number, number] = [
  STATE_COLORS.redline[0],
  STATE_COLORS.redline[1],
  STATE_COLORS.redline[2],
  180,
];

export const CONFLICT_CAMERA_PITCH = 55;
export const CONFLICT_CAMERA_BEARING = -25;

export const MAP_STYLE = {
  width: "100%",
  height: "100%",
};

export const BASEMAP_STYLE_URL =
  "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json";
export const BASEMAP_LIGHT_URL =
  "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json";

export const Z = {
  BASE: 0,
  LAYERS_ABOVE: 1,
  OVERLAY_LEGEND: 10,
  OVERLAY_MODAL: 20,
  OVERLAY_TOAST: 30,
  OVERLAY_DIALOG: 40,
} as const;

export const PIPELINE_STAGES = [
  "draw",
  "ingest",
  "brief",
  "negotiate",
  "commit",
  "score",
  "report",
] as const;
export type PipelineStage = (typeof PIPELINE_STAGES)[number];

export function computePipelineStage(opts: {
  hasArea: boolean;
  isIngesting: boolean;
  hasSession: boolean;
  isProcessing: boolean;
  isCommitted: boolean;
  hasReport: boolean;
  hasScore: boolean;
}): PipelineStage {
  if (!opts.hasArea) return "draw";
  if (opts.isIngesting) return "ingest";
  if (!opts.hasSession && !opts.isProcessing) return "brief";
  if (opts.isProcessing && !opts.isCommitted) return "negotiate";
  if (opts.isCommitted && opts.hasScore && opts.hasReport) return "report";
  if (opts.isCommitted && opts.hasScore) return "score";
  if (opts.isCommitted) return "commit";
  return "brief";
}
