/**
 * Cityloom place search.
 *
 * Photon (Komoot) is primary; Nominatim is the fallback. Raw "lat, lng"
 * strings skip geocoding and can open a study area of configurable size.
 */

"use client";

import {
  useState,
  useCallback,
  useRef,
  useEffect,
  useMemo,
} from "react";
import {
  parseCoordinates,
  DEFAULT_AREA_SIZE_M,
} from "@/lib/geo/areaFromCenter";

// ── Types ──────────────────────────────────────────────────────────────────

interface SearchHit {
  place_id: number;
  osm_type?: string;
  display_name: string;
  lat: string;
  lon: string;
  type: string;
  importance: number;
}

interface SearchBarProps {
  onLocationSelect: (lat: number, lng: number) => void;
  onAreaAtLocation?: (
    lat: number,
    lng: number,
    sizeMeters?: number
  ) => void;
  placeholder?: string;
}

// ── Geocoder backends ──────────────────────────────────────────────────────

const PHOTON_URL = "https://photon.komoot.io/api/";
const NOMINATIM_URL = "https://nominatim.openstreetmap.org/search";
const DEBOUNCE_MS = 300;
const MIN_QUERY_LEN = 3;

interface PhotonFeature {
  geometry: { coordinates: [number, number] };
  properties: {
    osm_id: number;
    osm_type: string;
    name?: string;
    housenumber?: string;
    street?: string;
    district?: string;
    city?: string;
    state?: string;
    country?: string;
    type?: string;
  };
}

function formatPhotonLabel(p: PhotonFeature["properties"]): string {
  const streetLine =
    p.housenumber && p.street
      ? `${p.street} ${p.housenumber}`
      : p.street;
  return [p.name, streetLine, p.district, p.city, p.state, p.country]
    .filter(Boolean)
    .join(", ");
}

function fromPhoton(feature: PhotonFeature): SearchHit {
  const p = feature.properties;
  const [lon, lat] = feature.geometry.coordinates;
  return {
    place_id: p.osm_id,
    osm_type: p.osm_type,
    display_name: formatPhotonLabel(p) || `${lat}, ${lon}`,
    lat: String(lat),
    lon: String(lon),
    type: p.type ?? "",
    importance: 0,
  };
}

function uniqueHits(hits: SearchHit[]): SearchHit[] {
  const seen = new Set<string>();
  const out: SearchHit[] = [];
  for (const h of hits) {
    const key = `${h.osm_type ?? "n"}-${h.place_id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(h);
  }
  return out;
}

async function queryPhoton(
  q: string,
  signal: AbortSignal
): Promise<SearchHit[]> {
  const url = `${PHOTON_URL}?${new URLSearchParams({ q, limit: "8" })}`;
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`Photon ${res.status}`);
  const body = (await res.json()) as { features: PhotonFeature[] };
  return uniqueHits(body.features.map(fromPhoton));
}

async function queryNominatim(
  q: string,
  signal: AbortSignal
): Promise<SearchHit[]> {
  const params = new URLSearchParams({
    q,
    format: "json",
    limit: "5",
    addressdetails: "1",
  });
  const res = await fetch(`${NOMINATIM_URL}?${params}`, {
    signal,
    headers: {
      Accept: "application/json",
      "User-Agent": "Cityloom/1.0 (urban-planning)",
    },
  });
  if (!res.ok) throw new Error(`Nominatim ${res.status}`);
  const raw = (await res.json()) as SearchHit[];
  return uniqueHits(raw);
}

function splitDisplayName(name: string): {
  primary: string;
  secondary: string;
} {
  const parts = name.split(",").map((p) => p.trim());
  return {
    primary: parts[0] || name,
    secondary: parts.slice(1, 3).join(", "),
  };
}

// ── Component ──────────────────────────────────────────────────────────────

export default function SearchBar({
  onLocationSelect,
  onAreaAtLocation,
  placeholder = "Search place or lat, lng…",
}: SearchBarProps) {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [activeIdx, setActiveIdx] = useState(-1);
  const [areaSizeM, setAreaSizeM] = useState(DEFAULT_AREA_SIZE_M);

  const inputRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const coords = useMemo(() => parseCoordinates(query), [query]);

  const runSearch = useCallback(async (raw: string) => {
    const q = raw.trim();
    if (parseCoordinates(q)) {
      setHits([]);
      setOpen(true);
      setLoading(false);
      return;
    }
    if (q.length < MIN_QUERY_LEN) {
      setHits([]);
      setOpen(false);
      return;
    }

    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    setLoading(true);

    try {
      const data = await queryPhoton(q, ac.signal).catch(() =>
        queryNominatim(q, ac.signal)
      );
      if (ac.signal.aborted) return;
      setHits(data);
      setOpen(data.length > 0);
      setActiveIdx(-1);
    } catch (err) {
      if (!ac.signal.aborted) {
        console.error("[search]", err);
        setHits([]);
      }
    } finally {
      if (abortRef.current === ac) setLoading(false);
    }
  }, []);

  const onInput = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const value = e.target.value;
      setQuery(value);
      if (debounceRef.current) clearTimeout(debounceRef.current);

      if (parseCoordinates(value)) {
        setHits([]);
        setOpen(true);
        setLoading(false);
        return;
      }
      debounceRef.current = setTimeout(() => runSearch(value), DEBOUNCE_MS);
    },
    [runSearch]
  );

  const selectArea = useCallback(
    (lat: number, lng: number) => {
      onLocationSelect(lat, lng);
      onAreaAtLocation?.(lat, lng, areaSizeM);
      setQuery(`${lat.toFixed(5)}, ${lng.toFixed(5)}`);
      setOpen(false);
      setHits([]);
      inputRef.current?.blur();
    },
    [onLocationSelect, onAreaAtLocation, areaSizeM]
  );

  const flyToHit = useCallback(
    (hit: SearchHit) => {
      const lat = parseFloat(hit.lat);
      const lng = parseFloat(hit.lon);
      onLocationSelect(lat, lng);
      setQuery(hit.display_name.split(",")[0]?.trim() ?? hit.display_name);
      setOpen(false);
      setHits([]);
      inputRef.current?.blur();
    },
    [onLocationSelect]
  );

  const onKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === "Enter" && coords) {
        e.preventDefault();
        selectArea(coords.lat, coords.lng);
        return;
      }
      if (!open || (hits.length === 0 && !coords)) return;

      if (e.key === "ArrowDown") {
        e.preventDefault();
        setActiveIdx((i) => Math.min(i + 1, hits.length - 1));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setActiveIdx((i) => Math.max(i - 1, -1));
      } else if (e.key === "Enter") {
        e.preventDefault();
        if (activeIdx >= 0 && hits[activeIdx]) flyToHit(hits[activeIdx]);
      } else if (e.key === "Escape") {
        setOpen(false);
        setActiveIdx(-1);
        inputRef.current?.blur();
      }
    },
    [open, hits, activeIdx, flyToHit, coords, selectArea]
  );

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
        setActiveIdx(-1);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  useEffect(() => {
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      abortRef.current?.abort();
    };
  }, []);

  const showPanel = open && (coords != null || hits.length > 0);

  return (
    <div ref={rootRef} className="relative w-full max-w-md">
      <div
        className={`flex items-center bg-surface-1/90 border border-border px-3 py-2 shadow-lg ${
          showPanel ? "rounded-t-lg" : "rounded-lg"
        }`}
      >
        <svg
          className="w-4 h-4 text-muted shrink-0 mr-2"
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          aria-hidden
        >
          <circle cx="11" cy="11" r="8" />
          <path d="M21 21l-4.3-4.3" strokeWidth={2} strokeLinecap="round" />
        </svg>
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={onInput}
          onKeyDown={onKeyDown}
          onFocus={() => {
            if (coords || hits.length > 0) setOpen(true);
          }}
          placeholder={placeholder}
          className="flex-1 bg-transparent text-sm text-foreground placeholder:text-muted outline-none min-w-0"
          autoComplete="off"
          spellCheck={false}
        />
        {loading && (
          <div
            className="w-3.5 h-3.5 border-2 border-accent border-t-transparent rounded-full animate-spin shrink-0 ml-2"
            aria-label="Searching"
          />
        )}
      </div>

      {showPanel && (
        <div className="absolute left-0 right-0 z-50 bg-surface-1 border border-t-0 border-border rounded-b-lg shadow-xl max-h-72 overflow-y-auto">
          {coords && (
            <div className="border-b border-border">
              <button
                type="button"
                onClick={() => selectArea(coords.lat, coords.lng)}
                className="w-full text-left px-3 py-2.5 hover:bg-surface-2 transition-colors"
              >
                <div
                  className="font-display text-[10px] uppercase tracking-widest mb-0.5"
                  style={{ color: "var(--survey-green)" }}
                >
                  Exact coordinates
                </div>
                <div className="font-mono text-sm text-foreground">
                  {coords.lat.toFixed(6)}, {coords.lng.toFixed(6)}
                </div>
                <div className="text-[10px] text-muted mt-0.5">
                  {onAreaAtLocation
                    ? `Select ~${areaSizeM}m study area & ingest OSM · Enter`
                    : "Fly map here · Enter"}
                </div>
              </button>
              {onAreaAtLocation && (
                <div className="px-3 pb-2 flex items-center gap-2">
                  <label className="text-[9px] font-display uppercase tracking-wider text-muted">
                    Size
                  </label>
                  <select
                    value={areaSizeM}
                    onChange={(e) => setAreaSizeM(Number(e.target.value))}
                    className="text-[10px] font-mono bg-surface-2 border border-border rounded px-1.5 py-0.5 text-foreground"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <option value={300}>300 m</option>
                    <option value={400}>400 m</option>
                    <option value={500}>500 m</option>
                    <option value={600}>600 m</option>
                  </select>
                </div>
              )}
            </div>
          )}

          {hits.map((hit, index) => {
            const { primary, secondary } = splitDisplayName(hit.display_name);
            const active = index === activeIdx;
            return (
              <div
                key={`${hit.place_id}-${index}`}
                className={`flex items-stretch border-b border-border/50 last:border-0 ${
                  active ? "bg-surface-2" : ""
                }`}
              >
                <button
                  type="button"
                  onClick={() => flyToHit(hit)}
                  className="flex-1 text-left px-3 py-2 hover:bg-surface-2 transition-colors min-w-0"
                >
                  <div className="text-sm text-foreground truncate">
                    {primary}
                  </div>
                  {secondary && (
                    <div className="text-[10px] text-muted truncate">
                      {secondary}
                    </div>
                  )}
                </button>
                {onAreaAtLocation && (
                  <button
                    type="button"
                    title="Select study area here and ingest"
                    onClick={() =>
                      selectArea(parseFloat(hit.lat), parseFloat(hit.lon))
                    }
                    className="shrink-0 px-2 text-[9px] font-display uppercase tracking-wider border-l border-border text-muted hover:text-foreground hover:bg-surface-3"
                  >
                    Area
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
