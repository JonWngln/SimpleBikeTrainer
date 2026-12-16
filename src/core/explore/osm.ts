import type { LatLon } from '../route/geo';

/** Which OSM ways count as rideable roads in Explore (SPEC §7.1). */
export interface RoadFilterConfig {
  /** `highway` values that are ridden. */
  highways: string[];
  /** A way is dropped if any of these tags has one of the listed values, e.g. `bicycle: ["no"]`. */
  excludeTags: Record<string, string[]>;
}

/** The tags Explore uses; everything else from OSM is dropped before storing. */
export interface RoadTags {
  highway: string;
  name?: string;
  ref?: string;
  bridge?: boolean;
  tunnel?: boolean;
  /** `junction=roundabout` (used once roundabouts are handled, milestone 15). */
  roundabout?: boolean;
}

/** An OSM way with its node ids and coordinates (Overpass `out body geom`). */
export interface OsmWay {
  id: number;
  nodes: number[];
  geometry: LatLon[];
  tags: RoadTags;
}

export interface BBox {
  south: number;
  west: number;
  north: number;
  east: number;
}

export class OsmParseError extends Error {
  override name = 'OsmParseError';
}

/** Overpass QL for all candidate roads in `bbox`. The exclusions are applied in `roadFromOsm`. */
export function overpassQuery(bbox: BBox, config: RoadFilterConfig, timeoutS: number): string {
  const highways = config.highways.map(escapeRegex).join('|');
  const box = [bbox.south, bbox.west, bbox.north, bbox.east].map((v) => v.toFixed(6)).join(',');
  return `[out:json][timeout:${timeoutS}];way["highway"~"^(${highways})$"](${box});out body geom;`;
}

/** Parses an Overpass JSON response into rideable roads; other ways are dropped. */
export function parseOverpass(json: unknown, config: RoadFilterConfig): OsmWay[] {
  if (!isObject(json) || !Array.isArray(json.elements)) throw new OsmParseError('Not an Overpass JSON response');
  const ways: OsmWay[] = [];
  for (const element of json.elements) {
    if (!isObject(element) || element.type !== 'way') continue;
    const way = roadFromOsm(element, config);
    if (way) ways.push(way);
  }
  return ways;
}

function roadFromOsm(element: Record<string, unknown>, config: RoadFilterConfig): OsmWay | null {
  const { id, nodes, geometry, tags } = element;
  if (typeof id !== 'number' || !Array.isArray(nodes) || !Array.isArray(geometry) || !isObject(tags)) return null;
  if (nodes.length < 2 || nodes.length !== geometry.length) return null;
  const raw = stringTags(tags);
  if (!isRideable(raw, config)) return null;
  const points: LatLon[] = [];
  for (const g of geometry) {
    // Overpass sends null for nodes outside its data extract.
    if (!isObject(g) || typeof g.lat !== 'number' || typeof g.lon !== 'number') return null;
    points.push({ lat: g.lat, lon: g.lon });
  }
  if (!nodes.every((n): n is number => typeof n === 'number')) return null;
  return { id, nodes, geometry: points, tags: roadTags(raw) };
}

/** True if the tags describe a road Explore may use (SPEC §7.1 "roads only"). */
export function isRideable(tags: Record<string, string>, config: RoadFilterConfig): boolean {
  const highway = tags.highway;
  if (highway === undefined || !config.highways.includes(highway)) return false;
  if (tags.area === 'yes') return false;
  for (const [key, values] of Object.entries(config.excludeTags)) {
    const value = tags[key];
    if (value !== undefined && values.includes(value)) return false;
  }
  return true;
}

function roadTags(raw: Record<string, string>): RoadTags {
  const tags: RoadTags = { highway: raw.highway! };
  if (raw.name) tags.name = raw.name;
  if (raw.ref) tags.ref = raw.ref;
  if (raw.bridge && raw.bridge !== 'no') tags.bridge = true;
  if (raw.tunnel && raw.tunnel !== 'no') tags.tunnel = true;
  if (raw.junction === 'roundabout') tags.roundabout = true;
  return tags;
}

function stringTags(tags: Record<string, unknown>): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(tags)) if (typeof value === 'string') result[key] = value;
  return result;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
