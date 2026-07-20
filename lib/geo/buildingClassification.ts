// Enrich building parcels that would otherwise stay generic "Other".
// Order: building=* / way tags → POI-in-footprint → landuse → soft residential default.
// Most OSM footprints are building=yes; without enrichment they all look like "Other".

import type { Feature, Point, Polygon, MultiPolygon } from "geojson";
import {
  booleanPointInPolygon as turfBooleanPointInPolygon,
  booleanIntersects as turfBooleanIntersects,
  centroid as turfCentroid,
  feature as turfFeature,
} from "@turf/turf";
import type { ParcelType } from "@/lib/all_types";
import type { LayerData } from "./types";

export type ClassificationSource =
  | "building_tag"
  | "footprint_tags"
  | "poi_join"
  | "landuse_fallback"
  | "soft_residential"
  | "other_default"
  | "layer";

export interface ClassifiedBuilding {
  type: ParcelType;
  /** true when type came from POI join / landuse / soft default — lower confidence */
  inferred: boolean;
  source: ClassificationSource;
  evidence?: string;
}

export interface ClassificationStats {
  total: number;
  bySource: Record<string, number>;
  byType: Record<string, number>;
  otherBefore: number;
  otherAfter: number;
  movedOutOfOther: number;
}

const RES_BUILDING =
  /^(residential|house|apartments|detached|semidetached_house|terrace|dormitory|bungalow|static_caravan|cabin|farm|farm_auxiliary|garage|garages|shed|hut|houseboat|semidetached|semi|duplex|condo|condominium|yes)$/i;
// Note: building=yes is handled separately (too common to accept as residential alone)

const RES_BUILDING_DEFINITE =
  /^(residential|house|apartments|detached|semidetached_house|terrace|dormitory|bungalow|static_caravan|cabin|duplex|condo|condominium)$/i;

const COM_BUILDING =
  /^(commercial|retail|office|supermarket|hotel|mall|shop|kiosk|warehouse|industrial|manufacture|factory|hangar|stadium|grandstand|pavilion|service|retail_store)$/i;

const CIVIC_BUILDING =
  /^(civic|public|school|university|college|hospital|church|cathedral|mosque|temple|chapel|government|train_station|transportation|fire_station|police|kindergarten|library|civic_building|public_building)$/i;

/** Direct building=* tag → ParcelType (confirmed). */
export function typeFromBuildingTag(
  tags: Record<string, string>
): { type: ParcelType; source: ClassificationSource } | null {
  const b = (tags.building ?? "").toLowerCase().trim();
  if (!b || b === "yes" || b === "building" || b === "roof") return null;

  if (RES_BUILDING_DEFINITE.test(b) || b.includes("residential") || b.includes("apartment")) {
    return { type: "residential", source: "building_tag" };
  }
  if (
    /^(industrial|warehouse|factory|manufacture|hangar)$/i.test(b) ||
    b.includes("industrial")
  ) {
    return { type: "commercial", source: "building_tag" };
  }
  if (
    COM_BUILDING.test(b) ||
    b.includes("commercial") ||
    b.includes("office") ||
    b.includes("retail")
  ) {
    return { type: "commercial", source: "building_tag" };
  }
  if (
    CIVIC_BUILDING.test(b) ||
    b.includes("public") ||
    b.includes("school") ||
    b.includes("church")
  ) {
    return { type: "civic", source: "building_tag" };
  }
  // building:use often more specific than building=
  const use = (tags["building:use"] ?? tags["building:usage"] ?? "").toLowerCase();
  if (use) {
    if (/residen|house|apartment|dwell/.test(use))
      return { type: "residential", source: "building_tag" };
    if (/commerc|retail|office|shop|industr|warehouse/.test(use))
      return { type: "commercial", source: "building_tag" };
    if (/civic|public|school|relig|hospital|govern/.test(use))
      return { type: "civic", source: "building_tag" };
  }
  return null;
}

/**
 * Tags ON the footprint itself (not a separate POI node) — common when
 * shops/amenities are tagged on the building way with building=yes.
 */
export function typeFromFootprintTags(
  tags: Record<string, string>
): { type: ParcelType; evidence: string } | null {
  const shop = tags.shop;
  const amenity = tags.amenity;
  const office = tags.office;
  const craft = tags.craft;
  const tourism = tags.tourism;
  const healthcare = tags.healthcare;
  const landuseOnBldg = tags.landuse;
  const buildingUse = (
    tags["building:use"] ??
    tags["building:usage"] ??
    ""
  ).toLowerCase();

  if (buildingUse) {
    if (/residen|house|apartment|dwell/.test(buildingUse))
      return { type: "residential", evidence: `building:use=${buildingUse}` };
    if (/commerc|retail|office|shop|industr|warehouse/.test(buildingUse))
      return { type: "commercial", evidence: `building:use=${buildingUse}` };
    if (/civic|public|school|relig|hospital|govern/.test(buildingUse))
      return { type: "civic", evidence: `building:use=${buildingUse}` };
  }

  if (shop || office || craft) {
    return {
      type: "commercial",
      evidence: shop
        ? `shop=${shop}`
        : office
          ? `office=${office}`
          : `craft=${craft}`,
    };
  }
  if (tourism && /hotel|hostel|motel|guest_house|apartment/.test(tourism)) {
    return { type: "commercial", evidence: `tourism=${tourism}` };
  }
  if (healthcare) {
    return { type: "civic", evidence: `healthcare=${healthcare}` };
  }
  if (amenity) {
    const a = amenity.toLowerCase();
    if (
      /^(restaurant|cafe|bar|fast_food|pub|biergarten|food_court|marketplace|bank|atm|pharmacy|fuel|car_wash|car_rental|cinema|theatre|nightclub)$/.test(
        a
      )
    ) {
      return { type: "commercial", evidence: `amenity=${a}` };
    }
    if (
      /^(school|university|college|kindergarten|library|community_centre|townhall|police|fire_station|hospital|clinic|doctors|place_of_worship|social_facility|courthouse|prison)$/.test(
        a
      )
    ) {
      return { type: "civic", evidence: `amenity=${a}` };
    }
  }
  if (landuseOnBldg) {
    const t = typeFromLanduse({ landuse: landuseOnBldg });
    if (t) return { type: t, evidence: `landuse=${landuseOnBldg}` };
  }
  // building:flats / apartments count → residential
  if (tags["building:flats"] || tags["building:units"]) {
    return {
      type: "residential",
      evidence: tags["building:flats"]
        ? `building:flats=${tags["building:flats"]}`
        : `building:units=${tags["building:units"]}`,
    };
  }
  return null;
}

function typeFromPoiTags(tags: Record<string, string>): ParcelType | null {
  const shop = tags.shop;
  const amenity = tags.amenity;
  const office = tags.office;
  const craft = tags.craft;
  const tourism = tags.tourism;
  const healthcare = tags.healthcare;
  if (shop || office || craft) return "commercial";
  if (tourism && /hotel|hostel|motel|guest_house/.test(tourism))
    return "commercial";
  if (healthcare) return "civic";
  if (amenity) {
    const a = amenity.toLowerCase();
    if (
      /^(restaurant|cafe|bar|fast_food|pub|biergarten|food_court|marketplace|bank|atm|pharmacy|fuel|car_wash|cinema|theatre|nightclub)$/.test(
        a
      )
    ) {
      return "commercial";
    }
    if (
      /^(school|university|college|kindergarten|library|community_centre|townhall|police|fire_station|hospital|clinic|doctors|place_of_worship|theatre|cinema|arts_centre|social_facility)$/.test(
        a
      )
    ) {
      return "civic";
    }
  }
  return null;
}

function typeFromLanduse(tags: Record<string, string>): ParcelType | null {
  const lu = (
    tags.landuse ??
    tags.zoning ??
    tags.residential ??
    ""
  ).toLowerCase();
  if (!lu) return null;
  if (/residential|apartments|housing|garages/.test(lu)) return "residential";
  if (/commercial|retail|shop|mixed|downtown|centre|center/.test(lu))
    return "commercial";
  if (/industrial|warehouse|logistics|railway/.test(lu)) return "commercial";
  if (/civic|public|institutional|education|school|religious|cemetery/.test(lu))
    return "civic";
  if (/park|recreation|grass|forest|meadow|allotments|village_green/.test(lu))
    return "park";
  return null;
}

/**
 * Soft residential heuristic for building=yes with no other signal.
 * Most urban OSM footprints tagged only as building=yes are dwellings.
 */
export function softResidentialHeuristic(
  tags: Record<string, string>
): { type: ParcelType; evidence: string } | null {
  const b = (tags.building ?? "").toLowerCase();
  if (b && b !== "yes" && b !== "building" && b !== "roof") return null;

  // Strong residential cues
  if (tags["addr:housenumber"] || tags["addr:housename"]) {
    return {
      type: "residential",
      evidence: "addr:housenumber + building=yes",
    };
  }
  const levels = Number(tags["building:levels"] ?? tags.levels ?? 0);
  if (Number.isFinite(levels) && levels >= 1 && levels <= 40) {
    // Mid/high-rise without commercial tags → residential default in cities
    return {
      type: "residential",
      evidence: `building:levels=${levels}`,
    };
  }
  if (tags.name && /apartment|residence|house|mansion|flat|home/i.test(tags.name)) {
    return { type: "residential", evidence: `name~residential` };
  }
  // Pure building=yes with nothing else: still default residential (better
  // than painting the whole city as civic "Other")
  if (!tags.shop && !tags.amenity && !tags.office && !tags.tourism) {
    return { type: "residential", evidence: "building=yes soft default" };
  }
  return null;
}

export function collectPointFeatures(
  layerData: Map<string, LayerData>
): Feature<Point>[] {
  const pts: Feature<Point>[] = [];
  for (const [layerId, data] of layerData) {
    const fc = data.clippedFeatures ?? data.features;
    if (!fc?.features) continue;
    for (const f of fc.features) {
      if (f.geometry?.type !== "Point") continue;
      const tags = (f.properties ?? {}) as Record<string, string>;
      if (
        tags.shop ||
        tags.amenity ||
        tags.office ||
        tags.craft ||
        tags.tourism ||
        tags.healthcare ||
        layerId.startsWith("poi-")
      ) {
        pts.push(f as Feature<Point>);
      }
    }
  }
  return pts;
}

export function collectLandusePolygons(
  layerData: Map<string, LayerData>
): Feature<Polygon | MultiPolygon>[] {
  const out: Feature<Polygon | MultiPolygon>[] = [];
  for (const [layerId, data] of layerData) {
    const fc = data.clippedFeatures ?? data.features;
    if (!fc?.features) continue;
    for (const f of fc.features) {
      if (f.geometry?.type !== "Polygon" && f.geometry?.type !== "MultiPolygon")
        continue;
      const tags = (f.properties ?? {}) as Record<string, string>;
      if (
        tags.landuse ||
        tags.zoning ||
        tags.residential ||
        layerId === "landuse-zones" ||
        layerId === "parks"
      ) {
        // Parks layer: treat as park landuse for classification
        if (layerId === "parks" && !tags.landuse) {
          out.push({
            ...f,
            properties: { ...tags, landuse: "park" },
          } as Feature<Polygon | MultiPolygon>);
        } else {
          out.push(f as Feature<Polygon | MultiPolygon>);
        }
      }
    }
  }
  return out;
}

/**
 * Classify one building footprint.
 */
export function classifyBuilding(
  geometry: Polygon | MultiPolygon,
  tags: Record<string, string>,
  poiPoints: Feature<Point>[],
  landusePolys: Feature<Polygon | MultiPolygon>[]
): ClassifiedBuilding {
  const fromTag = typeFromBuildingTag(tags);
  if (fromTag) {
    return {
      type: fromTag.type,
      inferred: false,
      source: "building_tag",
      evidence: `building=${tags.building}`,
    };
  }

  const fromFootprint = typeFromFootprintTags(tags);
  if (fromFootprint) {
    return {
      type: fromFootprint.type,
      inferred: true,
      source: "footprint_tags",
      evidence: fromFootprint.evidence,
    };
  }

  // POI-in-polygon (and centroid fallback for edge POIs)
  try {
    const polyFeat = turfFeature(geometry);
    let cent: Feature<Point> | null = null;
    try {
      cent = turfCentroid(polyFeat as never) as Feature<Point>;
    } catch {
      cent = null;
    }

    for (const pt of poiPoints) {
      try {
        const inside = turfBooleanPointInPolygon(pt, polyFeat as never);
        if (!inside) continue;
        const t = typeFromPoiTags(
          (pt.properties ?? {}) as Record<string, string>
        );
        if (t) {
          const tagsP = (pt.properties ?? {}) as Record<string, string>;
          const key = tagsP.shop
            ? `shop=${tagsP.shop}`
            : tagsP.amenity
              ? `amenity=${tagsP.amenity}`
              : tagsP.office
                ? `office=${tagsP.office}`
                : "poi";
          return {
            type: t,
            inferred: true,
            source: "poi_join",
            evidence: key,
          };
        }
      } catch {
        /* skip */
      }
    }
    void cent;
  } catch {
    /* skip */
  }

  // Landuse: prefer centroid-in-polygon (faster + more accurate than edge touches)
  try {
    const polyFeat = turfFeature(geometry);
    let centCoords: [number, number] | null = null;
    try {
      const c = turfCentroid(polyFeat as never);
      const coords = c.geometry?.coordinates;
      if (coords && coords.length >= 2) {
        centCoords = [coords[0], coords[1]];
      }
    } catch {
      centCoords = null;
    }

    for (const lu of landusePolys) {
      try {
        let hit = false;
        if (centCoords) {
          hit = turfBooleanPointInPolygon(
            turfFeature({
              type: "Point",
              coordinates: centCoords,
            }) as never,
            lu as never
          );
        }
        if (!hit) {
          hit = turfBooleanIntersects(polyFeat as never, lu as never);
        }
        if (!hit) continue;
        const t = typeFromLanduse(
          (lu.properties ?? {}) as Record<string, string>
        );
        if (t) {
          const tagsL = (lu.properties ?? {}) as Record<string, string>;
          return {
            type: t,
            inferred: true,
            source: "landuse_fallback",
            evidence: `landuse=${tagsL.landuse ?? tagsL.zoning ?? "zone"}`,
          };
        }
      } catch {
        /* skip */
      }
    }
  } catch {
    /* skip */
  }

  const soft = softResidentialHeuristic(tags);
  if (soft) {
    return {
      type: soft.type,
      inferred: true,
      source: "soft_residential",
      evidence: soft.evidence,
    };
  }

  return {
    type: "residential",
    inferred: true,
    source: "other_default",
    evidence: "unclassified footprint → residential default",
  };
}

export function classifyBuildingsFromLayers(
  buildingFeatures: Array<{
    geometry: Polygon | MultiPolygon;
    tags: Record<string, string>;
    layerHint?: string;
  }>,
  layerData: Map<string, LayerData>
): {
  results: ClassifiedBuilding[];
  stats: ClassificationStats;
} {
  const pois = collectPointFeatures(layerData);
  const landuses = collectLandusePolygons(layerData);

  let otherBefore = 0;
  let otherAfter = 0;
  const bySource: Record<string, number> = {};
  const byType: Record<string, number> = {};

  const results: ClassifiedBuilding[] = [];
  for (const b of buildingFeatures) {
    if (b.layerHint === "buildings-residential") {
      // Still allow footprint tags to upgrade to commercial/civic if present
      const upgrade = typeFromFootprintTags(b.tags);
      if (upgrade && upgrade.type !== "residential") {
        const r: ClassifiedBuilding = {
          type: upgrade.type,
          inferred: true,
          source: "footprint_tags",
          evidence: upgrade.evidence,
        };
        results.push(r);
        bySource.footprint_tags = (bySource.footprint_tags ?? 0) + 1;
        byType[upgrade.type] = (byType[upgrade.type] ?? 0) + 1;
        continue;
      }
      const r: ClassifiedBuilding = {
        type: "residential",
        inferred: false,
        source: "layer",
        evidence: "layer:buildings-residential",
      };
      results.push(r);
      bySource.layer = (bySource.layer ?? 0) + 1;
      byType.residential = (byType.residential ?? 0) + 1;
      continue;
    }
    if (b.layerHint === "buildings-commercial") {
      const r: ClassifiedBuilding = {
        type: "commercial",
        inferred: false,
        source: "layer",
        evidence: "layer:buildings-commercial",
      };
      results.push(r);
      bySource.layer = (bySource.layer ?? 0) + 1;
      byType.commercial = (byType.commercial ?? 0) + 1;
      continue;
    }
    if (b.layerHint === "buildings-industrial") {
      const r: ClassifiedBuilding = {
        type: "commercial",
        inferred: false,
        source: "layer",
        evidence: "layer:buildings-industrial→commercial",
      };
      results.push(r);
      bySource.layer = (bySource.layer ?? 0) + 1;
      byType.commercial = (byType.commercial ?? 0) + 1;
      continue;
    }

    // buildings-other or unknown → full enrichment path
    otherBefore++;
    const classified = classifyBuilding(b.geometry, b.tags, pois, landuses);
    results.push(classified);
    bySource[classified.source] = (bySource[classified.source] ?? 0) + 1;
    byType[classified.type] = (byType[classified.type] ?? 0) + 1;
    if (
      classified.source === "other_default" &&
      classified.type === "civic"
    ) {
      otherAfter++;
    }
  }

  const movedOutOfOther = Math.max(0, otherBefore - otherAfter);
  const stats: ClassificationStats = {
    total: buildingFeatures.length,
    bySource,
    byType,
    otherBefore,
    otherAfter,
    movedOutOfOther,
  };

  console.log(
    `[buildingClassification] total=${stats.total} otherBefore=${otherBefore} ` +
      `otherAfter=${otherAfter} movedOutOfOther=${movedOutOfOther}`,
    "bySource=",
    bySource,
    "byType=",
    byType,
    `poiPoints=${pois.length} landusePolys=${landuses.length}`
  );

  return { results, stats };
}
