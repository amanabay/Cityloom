/**
 * Cityloom OSM layer catalog.
 *
 * Groups thematic layers (buildings, streets, transit, parks, POIs) and
 * supplies Overpass QL fragments used by osmFetcher during area ingestion.
 * Colors are RGB triples for deck.gl parcel / overlay styling.
 */

import type { LayerManifest, LayerGroup, LayerConfig, GeometryType } from "./types";

type Rgb = [number, number, number];

interface LayerSpec {
  id: string;
  name: string;
  group: LayerGroup;
  geometryType: GeometryType;
  osmQuery: string;
  color: Rgb;
  description: string;
  /** Default false trims Overpass load — only enable what planning needs. */
  enabled?: boolean;
}

function layer(spec: LayerSpec): LayerConfig {
  return {
    id: spec.id,
    name: spec.name,
    group: spec.group,
    geometryType: spec.geometryType,
    osmQuery: spec.osmQuery,
    color: spec.color,
    description: spec.description,
    enabled: spec.enabled ?? false,
  };
}

const GROUPS: LayerManifest["groups"] = [
  {
    id: "environment",
    name: "Environment",
    color: [46, 139, 87],
    description: "Green spaces, parks, water bodies",
  },
  {
    id: "usage",
    name: "Land Use",
    color: [102, 51, 153],
    description: "Building classifications by type",
  },
  {
    id: "infrastructure",
    name: "Infrastructure",
    color: [51, 102, 204],
    description: "Roads, bike lanes, crosswalks",
  },
  {
    id: "access",
    name: "Access & Transit",
    color: [34, 139, 34],
    description: "Transit stops, rail, parking",
  },
  {
    id: "traffic",
    name: "Traffic Control",
    color: [220, 20, 60],
    description: "Traffic signals and controls",
  },
  {
    id: "amenities",
    name: "Amenities",
    color: [255, 152, 0],
    description: "Points of interest and services",
  },
];

/** Building footprints — primary parcel source. */
const BUILDING_LAYERS: LayerConfig[] = [
  layer({
    id: "buildings-residential",
    name: "Residential Buildings",
    group: "usage",
    geometryType: "polygon",
    osmQuery:
      'way["building"~"residential|house|apartments|detached|semidetached_house|terrace|dormitory"]',
    color: [255, 170, 120],
    description: "Residential buildings (houses, apartments)",
    enabled: true,
  }),
  layer({
    id: "buildings-commercial",
    name: "Commercial Buildings",
    group: "usage",
    geometryType: "polygon",
    osmQuery:
      'way["building"~"commercial|retail|office|supermarket|hotel|mall"]',
    color: [64, 156, 255],
    description: "Commercial buildings (offices, retail, hotels)",
    enabled: true,
  }),
  layer({
    id: "buildings-industrial",
    name: "Industrial Buildings",
    group: "usage",
    geometryType: "polygon",
    osmQuery:
      'way["building"~"industrial|warehouse|factory|manufacture"]',
    color: [150, 100, 200],
    description: "Industrial buildings (warehouses, factories)",
    enabled: true,
  }),
  layer({
    id: "buildings-other",
    name: "Other Buildings",
    group: "usage",
    geometryType: "polygon",
    osmQuery:
      'way["building"]["building"!~"residential|house|apartments|detached|semidetached_house|terrace|dormitory|commercial|retail|office|supermarket|hotel|mall|industrial|warehouse|factory|manufacture"]',
    color: [130, 145, 165],
    description: "Other buildings (civic, religious, etc.)",
    enabled: true,
  }),
  layer({
    id: "landuse-zones",
    name: "Landuse zones",
    group: "usage",
    geometryType: "polygon",
    osmQuery:
      'way["landuse"~"residential|commercial|retail|industrial|education|religious|mixed|construction|garages"]|relation["landuse"~"residential|commercial|retail|industrial|education|religious|mixed|construction|garages"]',
    color: [180, 140, 200],
    description: "OSM landuse polygons for building classification fallback",
    enabled: true,
  }),
];

const STREET_LAYERS: LayerConfig[] = [
  layer({
    id: "roads-primary",
    name: "Primary Roads",
    group: "infrastructure",
    geometryType: "line",
    osmQuery: 'way["highway"~"primary|secondary"]',
    color: [255, 140, 20],
    description: "Major roads and highways",
    enabled: true,
  }),
  layer({
    id: "roads-residential",
    name: "Residential Streets",
    group: "infrastructure",
    geometryType: "line",
    osmQuery: 'way["highway"~"residential|tertiary"]',
    color: [170, 175, 210],
    description: "Residential and local streets",
    enabled: true,
  }),
  layer({
    id: "bike-lanes",
    name: "Bike Lanes",
    group: "infrastructure",
    geometryType: "line",
    osmQuery:
      'way["highway"="cycleway"]|way["cycleway"~"lane|track|shared_lane"]|way["bicycle"="designated"]',
    color: [80, 220, 100],
    description: "Dedicated bicycle infrastructure",
  }),
  layer({
    id: "crosswalks",
    name: "Crosswalks",
    group: "infrastructure",
    geometryType: "point",
    osmQuery:
      'node["highway"="crossing"]|node["crossing"]|node["crossing:markings"]',
    color: [255, 230, 40],
    description: "Pedestrian crossings",
    // Disabled to keep Overpass batch lean (timeout risk)
  }),
];

const TRANSIT_LAYERS: LayerConfig[] = [
  layer({
    id: "transit-stops",
    name: "Transit Stops",
    group: "access",
    geometryType: "point",
    osmQuery:
      'node["public_transport"="stop_position"]|node["highway"="bus_stop"]',
    color: [0, 200, 255],
    description: "Public transit stops",
    enabled: true,
  }),
  layer({
    id: "rail-lines",
    name: "Rail Lines",
    group: "access",
    geometryType: "line",
    osmQuery:
      'way["railway"~"rail|light_rail|subway|tram|narrow_gauge"]',
    color: [180, 60, 90],
    description: "Rail and subway lines",
  }),
  layer({
    id: "rail-stations",
    name: "Rail Stations",
    group: "access",
    geometryType: "point",
    osmQuery: 'node["railway"~"^(station|halt|tram_stop)$"]',
    color: [220, 90, 120],
    description: "Rail, subway, and tram stations",
  }),
  layer({
    id: "parking",
    name: "Parking",
    group: "access",
    geometryType: "polygon",
    osmQuery:
      'way["amenity"="parking"]|relation["amenity"="parking"]|way["parking"~"surface|underground|multi-storey"]',
    color: [40, 110, 140],
    description: "Parking lots and structures",
  }),
];

const ENVIRONMENT_LAYERS: LayerConfig[] = [
  layer({
    id: "parks",
    name: "Parks",
    group: "environment",
    geometryType: "polygon",
    osmQuery: 'way["leisure"="park"]|way["landuse"="grass"]',
    color: [46, 180, 90],
    description: "Parks and green spaces",
    enabled: true,
  }),
  layer({
    id: "water",
    name: "Water Bodies",
    group: "environment",
    geometryType: "polygon",
    osmQuery:
      'way["natural"="water"]|relation["natural"="water"]|way["waterway"="riverbank"]|way["water"]|relation["water"]|way["landuse"="reservoir"]',
    color: [30, 90, 220],
    description: "Lakes, rivers, and water bodies",
  }),
  layer({
    id: "trees",
    name: "Trees",
    group: "environment",
    geometryType: "point",
    osmQuery: 'node["natural"="tree"]',
    color: [120, 210, 60],
    description: "Individual trees",
  }),
];

const TRAFFIC_LAYERS: LayerConfig[] = [
  layer({
    id: "traffic-signals",
    name: "Traffic Signals",
    group: "traffic",
    geometryType: "point",
    osmQuery: 'node["highway"="traffic_signals"]',
    color: [255, 50, 50],
    description: "Traffic signal locations",
  }),
];

/**
 * Amenity layers. `poi-classifiers` is the active Overpass query used to
 * type generic building=yes footprints; finer POI splits stay disabled
 * (metrics can still read them if re-enabled later).
 */
const AMENITY_LAYERS: LayerConfig[] = [
  layer({
    id: "poi-classifiers",
    name: "POI classifiers",
    group: "amenities",
    geometryType: "point",
    osmQuery:
      'node["shop"]|node["office"]|node["craft"]|node["amenity"~"restaurant|cafe|bar|fast_food|pub|bank|pharmacy|school|university|college|kindergarten|hospital|clinic|doctors|place_of_worship|library|community_centre|townhall|police|fire_station|theatre|cinema"]|node["tourism"~"hotel|hostel|motel|guest_house"]|node["healthcare"]',
    color: [255, 140, 80],
    description:
      "Shops, offices, and key amenities used to classify building=yes footprints",
    enabled: true,
  }),
  layer({
    id: "poi-food-drink",
    name: "Food & Drink",
    group: "amenities",
    geometryType: "point",
    osmQuery:
      'node["amenity"~"restaurant|cafe|bar|fast_food"]|way["amenity"~"restaurant|cafe|bar|fast_food"]',
    color: [255, 87, 51],
    description: "Restaurants, cafes, bars, and fast food",
  }),
  layer({
    id: "poi-shopping",
    name: "Shopping",
    group: "amenities",
    geometryType: "point",
    osmQuery: 'node["shop"]|way["shop"]',
    color: [255, 195, 0],
    description: "All types of shops and retail",
  }),
  layer({
    id: "poi-grocery",
    name: "Grocery",
    group: "amenities",
    geometryType: "point",
    osmQuery:
      'node["shop"~"supermarket|grocery|convenience"]|way["shop"~"supermarket|grocery|convenience"]',
    color: [76, 175, 80],
    description: "Supermarkets, grocery stores, convenience stores",
  }),
  layer({
    id: "poi-health",
    name: "Healthcare",
    group: "amenities",
    geometryType: "point",
    osmQuery:
      'node["amenity"~"hospital|clinic|pharmacy|doctors"]|way["amenity"~"hospital|clinic|pharmacy|doctors"]',
    color: [244, 67, 54],
    description: "Hospitals, clinics, pharmacies",
  }),
  layer({
    id: "poi-education",
    name: "Education",
    group: "amenities",
    geometryType: "point",
    osmQuery:
      'node["amenity"~"school|university|college|kindergarten"]|way["amenity"~"school|university|college|kindergarten"]',
    color: [103, 58, 183],
    description: "Schools, universities, colleges",
  }),
  layer({
    id: "poi-bike-parking",
    name: "Bike Parking",
    group: "amenities",
    geometryType: "point",
    osmQuery:
      'node["amenity"="bicycle_parking"]|way["amenity"="bicycle_parking"]',
    color: [0, 188, 212],
    description: "Bicycle parking locations",
  }),
];

export const layerManifest: LayerManifest = {
  groups: GROUPS,
  layers: [
    ...BUILDING_LAYERS,
    ...STREET_LAYERS,
    ...TRANSIT_LAYERS,
    ...TRAFFIC_LAYERS,
    ...ENVIRONMENT_LAYERS,
    ...AMENITY_LAYERS,
  ],
};

export function getLayersByGroup(groupId: string): LayerConfig[] {
  return layerManifest.layers.filter((l) => l.group === groupId);
}

export function getLayerById(layerId: string): LayerConfig | undefined {
  return layerManifest.layers.find((l) => l.id === layerId);
}

export function getGroupById(groupId: string) {
  return layerManifest.groups.find((g) => g.id === groupId);
}

/** Layers ordered by group declaration order in the catalog. */
export function getSortedLayers(): LayerConfig[] {
  const order = new Map(layerManifest.groups.map((g, i) => [g.id, i]));
  return [...layerManifest.layers].sort(
    (a, b) => (order.get(a.group) ?? 99) - (order.get(b.group) ?? 99)
  );
}

/** Enabled layers only — what osmFetcher will request by default. */
export function getEnabledLayers(): LayerConfig[] {
  return layerManifest.layers.filter((l) => l.enabled);
}
