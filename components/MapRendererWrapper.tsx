"use client";

import dynamic from "next/dynamic";
import CityloomLogo from "@/components/brand/CityloomLogo";

const MapRenderer = dynamic(() => import("@/components/MapRenderer"), {
  ssr: false,
  loading: () => (
    <div className="flex flex-1 items-center justify-center h-full w-full bg-background">
      <div className="flex flex-col items-center gap-5">
        <div className="relative">
          <CityloomLogo variant="mark" size={64} priority className="animate-pulse" />
          <div
            className="absolute inset-0 rounded-[22%] ring-2 ring-accent/40 animate-ping opacity-40"
            aria-hidden
          />
        </div>
        <p className="font-display text-sm text-muted tracking-wider uppercase">
          Loading Cityloom map…
        </p>
      </div>
    </div>
  ),
});

export default function MapRendererWrapper() {
  return <MapRenderer />;
}
