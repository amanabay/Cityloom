"use client";

// AccordSignature — SVG radar chart with three overlaid traces.
// Layout is padded so axis labels and legend are never clipped.

import type { AccordSignatureData } from "@/lib/benchmark/accordSignature";

const T = {
  ink: "#070B12",
  paper: "#E8ECF4",
  muted: "#8B95A8",
  amber: "#D6A24C",
  green: "#4C7A5E",
  border: "rgba(120,160,220,0.28)",
  coord: "rgb(230,159,0)",
};

/** Full SVG canvas — chart sits in the center with margin for labels + legend */
const VIEW_W = 360;
const VIEW_H = 400;
const CX = VIEW_W / 2;
const CY = 168;
const RADIUS = 92;
const TICK_RADII = [0.25, 0.5, 0.75, 1.0];

interface Props {
  data: AccordSignatureData;
  width?: number;
  /** Hide dark plate when embedded on a light/print surface */
  transparentBg?: boolean;
}

function toXY(
  axisIdx: number,
  totalAxes: number,
  value: number,
  r = RADIUS
): [number, number] {
  const angle = (axisIdx / totalAxes) * 2 * Math.PI - Math.PI / 2;
  return [CX + r * value * Math.cos(angle), CY + r * value * Math.sin(angle)];
}

function shortLabel(label: string): string {
  // Keep radar labels short so they fit the margin
  if (label.length <= 14) return label;
  return label
    .replace("Commitment", "Commit")
    .replace("Difficulty", "Diff.")
    .replace("Confidence", "Conf.")
    .replace("Priority", "Prio.")
    .replace("Intensity", "Int.")
    .replace("Diversity", "Div.")
    .slice(0, 16);
}

export default function AccordSignature({
  data,
  width = 280,
  transparentBg = false,
}: Props) {
  const { axes } = data;
  if (!axes?.length) {
    return (
      <div
        className="flex items-center justify-center text-[10px] text-muted border border-dashed border-border rounded"
        style={{ width, height: width * (VIEW_H / VIEW_W) }}
      >
        Signature unavailable
      </div>
    );
  }

  const n = axes.length;
  const height = width * (VIEW_H / VIEW_W);

  const multiValues = axes.map((a) => a.multiagent);
  const baselineValues = axes.map((a) => a.baseline);
  const originalValues = axes.map((a) => a.original);

  const multiPoints = multiValues
    .map((v, i) => {
      const [x, y] = toXY(i, n, v ?? 0);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
      style={{ display: "block", maxWidth: "100%", height: "auto" }}
      aria-label="Accord Signature — multi-axis negotiation profile"
    >
      {!transparentBg && (
        <rect width={VIEW_W} height={VIEW_H} fill={T.ink} rx={10} />
      )}

      {/* Reference rings */}
      {TICK_RADII.map((frac) => {
        const pts = axes
          .map((_, i) => {
            const [x, y] = toXY(i, n, frac);
            return `${x.toFixed(1)},${y.toFixed(1)}`;
          })
          .join(" ");
        return (
          <polygon
            key={frac}
            points={pts}
            fill="none"
            stroke={T.border}
            strokeWidth={0.9}
            opacity={0.75}
          />
        );
      })}

      {/* Spokes + labels */}
      {axes.map((axis, i) => {
        const [x, y] = toXY(i, n, 1);
        const [lx, ly] = toXY(i, n, 1.22);
        const isMultiOnly = axis.original === undefined;
        return (
          <g key={axis.id}>
            <line
              x1={CX}
              y1={CY}
              x2={x}
              y2={y}
              stroke={isMultiOnly ? T.amber : T.border}
              strokeWidth={isMultiOnly ? 1.2 : 0.9}
              strokeDasharray={isMultiOnly ? "3 2" : undefined}
            />
            <text
              x={lx}
              y={ly}
              textAnchor={
                lx < CX - 8 ? "end" : lx > CX + 8 ? "start" : "middle"
              }
              dominantBaseline="middle"
              fontSize={9}
              fontFamily="ui-monospace, monospace"
              fill={isMultiOnly ? T.amber : T.muted}
            >
              {shortLabel(axis.label)}
            </text>
          </g>
        );
      })}

      {/* Multi-agent fill */}
      {multiValues.some((v) => v != null) && (
        <polygon
          points={multiPoints}
          fill={T.amber}
          fillOpacity={0.18}
          stroke={T.amber}
          strokeWidth={2.2}
          strokeLinejoin="round"
        />
      )}

      {/* Baseline dashed */}
      {baselineValues.filter((v) => v != null).length >= 2 && (
        <polyline
          points={baselineValues
            .map((v, i) => {
              if (v == null) return null;
              const [x, y] = toXY(i, n, v);
              return `${x.toFixed(1)},${y.toFixed(1)}`;
            })
            .filter(Boolean)
            .join(" ")}
          fill="none"
          stroke={T.coord}
          strokeWidth={1.6}
          strokeDasharray="5 3"
          strokeLinejoin="round"
          opacity={0.9}
        />
      )}

      {/* Original dotted */}
      {originalValues.filter((v) => v != null).length >= 2 && (
        <polyline
          points={originalValues
            .map((v, i) => {
              if (v == null) return null;
              const [x, y] = toXY(i, n, v);
              return `${x.toFixed(1)},${y.toFixed(1)}`;
            })
            .filter(Boolean)
            .join(" ")}
          fill="none"
          stroke={T.muted}
          strokeWidth={1.2}
          strokeDasharray="2 3"
          opacity={0.7}
        />
      )}

      {/* Multi-agent dots */}
      {axes.map((axis, i) => {
        const [x, y] = toXY(i, n, axis.multiagent ?? 0);
        return (
          <circle
            key={`dot-${axis.id}`}
            cx={x}
            cy={y}
            r={3.2}
            fill={T.amber}
            stroke={T.ink}
            strokeWidth={1}
          />
        );
      })}

      <circle cx={CX} cy={CY} r={2.5} fill={T.border} />

      {/* Legend below chart — never overlaps spokes */}
      <g transform={`translate(24, ${VIEW_H - 72})`}>
        {[
          { label: "Original (before)", stroke: T.muted, dash: "2 3", w: 1.2 },
          { label: "Solo planner", stroke: T.coord, dash: "5 3", w: 1.6 },
          { label: "Commission result", stroke: T.amber, dash: undefined, w: 2.2 },
        ].map((row, idx) => (
          <g key={row.label} transform={`translate(0, ${idx * 16})`}>
            <line
              x1={0}
              y1={5}
              x2={22}
              y2={5}
              stroke={row.stroke}
              strokeWidth={row.w}
              strokeDasharray={row.dash}
            />
            <text
              x={28}
              y={9}
              fontSize={10}
              fontFamily="ui-monospace, monospace"
              fill={T.muted}
            >
              {row.label}
            </text>
          </g>
        ))}
      </g>
    </svg>
  );
}
