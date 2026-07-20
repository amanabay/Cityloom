"use client";

// Stretch A — post-commit hand-place UI.
// User picks type/height for an unlocked parcel; parent applies via rules path.

import { useState } from "react";
import type { ParcelType } from "@/lib/all_types";
import { Z } from "./constants";

const TYPES: { id: ParcelType; label: string }[] = [
  { id: "park", label: "Park" },
  { id: "residential", label: "Homes" },
  { id: "commercial", label: "Shops" },
  { id: "civic", label: "Civic" },
  { id: "road", label: "Road" },
  { id: "empty", label: "Open / empty" },
];

interface HandPlaceModalProps {
  parcelId: string;
  currentType?: string;
  maxHeight?: number;
  onCancel: () => void;
  onConfirm: (args: {
    proposed_type: ParcelType;
    proposed_height: number;
  }) => void;
  error?: string | null;
  busy?: boolean;
}

export default function HandPlaceModal({
  parcelId,
  currentType,
  maxHeight = 60,
  onCancel,
  onConfirm,
  error,
  busy,
}: HandPlaceModalProps) {
  const [type, setType] = useState<ParcelType>("park");
  const [height, setHeight] = useState(12);

  return (
    <div
      className="absolute left-1/2 -translate-x-1/2 bottom-24 w-full max-w-sm px-4 pointer-events-auto"
      style={{ zIndex: Z.OVERLAY_DIALOG }}
    >
      <div className="glass-panel-strong rounded-xl p-4 border border-border shadow-2xl">
        <h3 className="font-display text-sm uppercase tracking-wider text-foreground">
          Rezone this parcel
        </h3>
        <p className="text-[10px] text-muted mt-1 leading-relaxed">
          Click a building on the map, pick a land use, and apply. Works on
          open parcels and as a <strong className="text-foreground">council
          override</strong> of the agent plan.
          {" "}
          Parcel{" "}
          <span className="font-mono">{parcelId.slice(0, 18)}</span>
          {currentType ? ` · currently ${currentType}` : ""}
        </p>

        <div className="mt-3 flex flex-wrap gap-1.5">
          {TYPES.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setType(t.id)}
              className="px-2.5 py-1 rounded text-[10px] font-display uppercase tracking-wider border transition-colors"
              style={{
                borderColor: type === t.id ? "var(--accent)" : "var(--border)",
                background:
                  type === t.id ? "rgba(214,162,76,0.15)" : "transparent",
                color: type === t.id ? "var(--accent)" : "var(--muted)",
              }}
            >
              {t.label}
            </button>
          ))}
        </div>

        <label className="mt-3 block">
          <span className="text-[10px] text-muted font-display uppercase tracking-wider">
            Height (m) · max {maxHeight}
          </span>
          <input
            type="number"
            min={0}
            max={maxHeight}
            value={height}
            onChange={(e) => setHeight(Number(e.target.value) || 0)}
            className="mt-1 w-full rounded border border-border bg-surface-1 px-2 py-1.5 text-sm font-mono text-foreground"
          />
        </label>

        {error && (
          <p className="text-[10px] mt-2" style={{ color: "var(--redline)" }}>
            {error}
          </p>
        )}

        <div className="mt-3 flex gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="flex-1 py-2 rounded-lg text-[11px] font-display uppercase tracking-wider border border-border text-muted"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              onConfirm({
                proposed_type: type,
                proposed_height: Math.min(height, maxHeight),
              })
            }
            className="flex-1 py-2 rounded-lg text-[11px] font-display uppercase tracking-wider text-accent-foreground disabled:opacity-50"
            style={{ background: "var(--survey-green)" }}
          >
            {busy ? "Applying…" : "Place"}
          </button>
        </div>
      </div>
    </div>
  );
}
