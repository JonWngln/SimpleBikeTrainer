import type { LatLon } from '../src/core/route/geo';
import type { OsmWay, RoadTags } from '../src/core/explore/osm';

/** Meters per degree of latitude (matches the haversine earth radius). */
export const M_PER_DEG_LAT = 111_195;

/**
 * Builds test roads on a local meter grid around (48°N, 11°E): `coords` maps node ids to
 * [east, north] in meters. Used by tests only.
 */
export function roadKit(coords: Record<number, [number, number]>) {
  const origin: LatLon = { lat: 48, lon: 11 };
  const mPerDegLon = M_PER_DEG_LAT * Math.cos((origin.lat * Math.PI) / 180);
  const at = (id: number): LatLon => {
    const c = coords[id];
    if (!c) throw new Error(`No coordinates for node ${id}`);
    return { lat: origin.lat + c[1] / M_PER_DEG_LAT, lon: origin.lon + c[0] / mPerDegLon };
  };
  const way = (id: number, nodes: number[], tags: Partial<RoadTags> = {}): OsmWay => ({
    id,
    nodes,
    geometry: nodes.map(at),
    tags: { highway: 'residential', ...tags },
  });
  const point = (east: number, north: number): LatLon => ({ lat: origin.lat + north / M_PER_DEG_LAT, lon: origin.lon + east / mPerDegLon });
  return { at, way, point };
}
