// Quick-pick areas — high-OSM-density neighborhoods for reliable demos.
// Chosen for dense building footprints, streets, POIs, and transit in OSM.

"use client";

export interface QuickPickArea {
  id: string;
  name: string;
  description: string;
  lat: number;
  lng: number;
  zoom: number;
}

/**
 * Dense, well-mapped cores (OSM building/POI coverage is typically excellent).
 * Centers are for a compact ~400 m study box (DEFAULT_AREA_SIZE_M), not a district.
 */
export const QUICK_PICK_AREAS: QuickPickArea[] = [
  {
    id: "berlin-mitte",
    name: "Mitte, Berlin",
    description:
      "Dense OSM · ~400 m mixed blocks near Alexanderplatz / central Mitte",
    lat: 52.5205,
    lng: 13.405,
    zoom: 16.5,
  },
  {
    id: "london-city",
    name: "City of London",
    description: "Dense OSM · ~400 m commercial core, strong building coverage",
    lat: 51.5155,
    lng: -0.0922,
    zoom: 16.5,
  },
  {
    id: "amsterdam-centrum",
    name: "Centrum, Amsterdam",
    description: "Dense OSM · ~400 m canal-grid + high POI density",
    lat: 52.3731,
    lng: 4.8922,
    zoom: 16.5,
  },
  {
    id: "paris-marais",
    name: "Le Marais, Paris",
    description: "Dense OSM · ~400 m historic fabric with rich amenities",
    lat: 48.8566,
    lng: 2.3622,
    zoom: 16.5,
  },
  {
    id: "nyc-lower-manhattan",
    name: "Lower Manhattan",
    description: "Dense OSM · ~400 m high-rise + street network",
    lat: 40.7075,
    lng: -74.0113,
    zoom: 16.5,
  },
];

interface QuickPickAreasProps {
  onSelect: (area: QuickPickArea) => void;
}

export default function QuickPickAreas({ onSelect }: QuickPickAreasProps) {
  return (
    <div className="flex flex-wrap gap-2">
      {QUICK_PICK_AREAS.map((area) => (
        <button
          key={area.id}
          type="button"
          onClick={() => onSelect(area)}
          title={area.description}
          className="px-3 py-1.5 text-xs font-medium bg-surface-2/90 hover:bg-surface-3 text-foreground rounded-md border border-border transition-colors backdrop-blur-sm"
        >
          {area.name}
        </button>
      ))}
    </div>
  );
}
