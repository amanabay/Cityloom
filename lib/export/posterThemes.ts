/**
 * Plan PDF layout themes (internal).
 * Source adapted under Apache-2.0 — see NOTICE. Not shown in product UI.
 */

export interface PosterThemeStyle {
  fill: [number, number, number, number];
  stroke: [number, number, number, number];
}

export interface PosterTypography {
  title: string;
  subtitle: string;
  metricValue: string;
  metricLabel: string;
  accent: string;
}

export interface PosterTheme {
  id: string;
  name: string;
  description: string;
  background: string;
  frame: [number, number, number];
  groups: Partial<Record<string, PosterThemeStyle>>;
  defaultStyle: PosterThemeStyle;
  platform: { fillAlpha: number; strokeAlpha: number };
  typography: PosterTypography;
}

const paperInk: [number, number, number] = [232, 236, 244];
const monoInk: [number, number, number] = [32, 29, 26];
const amber: [number, number, number] = [214, 162, 76];

export const posterThemes: PosterTheme[] = [
  {
    id: "cityloom-ink",
    name: "Cityloom Ink",
    description: "Near-black night glass with amber civic accent",
    background: "#070B12",
    frame: amber,
    groups: {},
    defaultStyle: {
      fill: [...paperInk, 28],
      stroke: [...amber, 255],
    },
    platform: { fillAlpha: 14, strokeAlpha: 120 },
    typography: {
      title: "rgb(232, 236, 244)",
      subtitle: "rgba(232, 236, 244, 0.58)",
      metricValue: "rgb(214, 162, 76)",
      metricLabel: "rgba(232, 236, 244, 0.5)",
      accent: "rgba(214, 162, 76, 0.75)",
    },
  },
  {
    id: "neon-noir",
    name: "Neon Noir",
    description: "Saturated glows over near-black — city at 2am",
    background: "#0B0B14",
    frame: [220, 230, 255],
    groups: {
      environment: { fill: [57, 255, 173, 45], stroke: [57, 255, 173, 255] },
      usage: { fill: [255, 64, 160, 45], stroke: [255, 64, 160, 255] },
      infrastructure: { fill: [64, 220, 255, 45], stroke: [64, 220, 255, 255] },
      access: { fill: [255, 230, 64, 45], stroke: [255, 230, 64, 255] },
      traffic: { fill: [255, 80, 80, 45], stroke: [255, 80, 80, 255] },
      amenities: { fill: [255, 150, 50, 45], stroke: [255, 150, 50, 255] },
    },
    defaultStyle: {
      fill: [190, 110, 255, 45],
      stroke: [190, 110, 255, 255],
    },
    platform: { fillAlpha: 18, strokeAlpha: 110 },
    typography: {
      title: "rgb(236, 240, 255)",
      subtitle: "rgba(236, 240, 255, 0.58)",
      metricValue: "rgb(64, 220, 255)",
      metricLabel: "rgba(236, 240, 255, 0.5)",
      accent: "rgba(255, 64, 160, 0.7)",
    },
  },
  {
    id: "mono",
    name: "Mono",
    description: "Ink on warm paper — print-friendly light poster",
    background: "#F4EFE6",
    frame: monoInk,
    groups: {},
    defaultStyle: {
      fill: [...monoInk, 26],
      stroke: [...monoInk, 255],
    },
    platform: { fillAlpha: 10, strokeAlpha: 80 },
    typography: {
      title: "rgb(32, 29, 26)",
      subtitle: "rgba(32, 29, 26, 0.6)",
      metricValue: "rgb(32, 29, 26)",
      metricLabel: "rgba(32, 29, 26, 0.55)",
      accent: "rgba(32, 29, 26, 0.32)",
    },
  },
];

export function getPosterTheme(id: string | null | undefined): PosterTheme {
  if (!id) return posterThemes[0];
  return posterThemes.find((t) => t.id === id) ?? posterThemes[0];
}
