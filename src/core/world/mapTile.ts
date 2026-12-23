import { classifyRings, VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import type { LatLon } from '../route/geo';

/** What covers the ground. */
export type Cover = 'open' | 'wood' | 'water';

/** Position in a tile: 0…1 from its north-west corner; a little outside for the tile's margin. */
export interface TilePoint {
  x: number;
  y: number;
}

/** Outer ring first, then holes. */
export type TilePolygon = TilePoint[][];

/** How a road looks: asphalt with a centre line, asphalt without one, or gravel. */
export type RoadKind = 'main' | 'minor' | 'gravel';

export interface MapTile {
  buildings: { rings: TilePolygon; heightM: number }[];
  churches: TilePoint[];
  water: TilePolygon[];
  wood: TilePolygon[];
  roads: { line: TilePoint[]; kind: RoadKind; bridge: boolean }[];
}

/** Height given to buildings without one. */
const DEFAULT_HEIGHT_M = 5;
/** Geometry type of lines in vector tiles. */
const LINE = 2;

/** Reads what the 3D world shows from a vector tile in the OpenMapTiles schema. */
export function decodeMapTile(bytes: ArrayBuffer): MapTile {
  const tile: MapTile = { buildings: [], churches: [], water: [], wood: [], roads: [] };
  if (bytes.byteLength === 0) return tile;
  const { layers } = new VectorTile(new PbfReader(new Uint8Array(bytes)));
  const each = (name: string, use: (properties: Record<string, string | number | boolean>, polygons: () => TilePolygon[]) => void) => {
    const layer = layers[name];
    for (let i = 0; layer && i < layer.length; i++) {
      const feature = layer.feature(i);
      use(feature.properties, () =>
        classifyRings(feature.loadGeometry()).map((rings) => rings.map((ring) => ring.map((p) => ({ x: p.x / layer.extent, y: p.y / layer.extent })))),
      );
    }
  };
  each('building', (p, polygons) => {
    // Parts of a building that float above the ground, e.g. a roof over a passage.
    if (Number(p.render_min_height ?? 0) > 0) return;
    const heightM = Number(p.render_height) || DEFAULT_HEIGHT_M;
    for (const rings of polygons()) {
      // The margin repeats buildings of the neighbouring tile; each belongs to the tile of its centre.
      const { x, y } = centroid(rings[0]!);
      if (x >= 0 && x < 1 && y >= 0 && y < 1) tile.buildings.push({ rings, heightM });
    }
  });
  each('water', (p, polygons) => {
    if (p.class !== 'swimming_pool' && p.brunnel !== 'tunnel') tile.water.push(...polygons());
  });
  each('landcover', (p, polygons) => {
    if (p.class === 'wood') tile.wood.push(...polygons());
  });
  const roads = layers.transportation;
  for (let i = 0; roads && i < roads.length; i++) {
    const feature = roads.feature(i);
    const kind = feature.type === LINE ? roadKind(feature.properties) : null;
    if (!kind) continue;
    const bridge = feature.properties.brunnel === 'bridge';
    for (const line of feature.loadGeometry()) tile.roads.push({ line: line.map((p) => ({ x: p.x / roads.extent, y: p.y / roads.extent })), kind, bridge });
  }
  const places = layers.poi;
  for (let i = 0; places && i < places.length; i++) {
    const feature = places.feature(i);
    if (feature.properties.class !== 'place_of_worship' || feature.properties.subclass !== 'christian') continue;
    const at = feature.loadGeometry()[0]?.[0];
    if (at) tile.churches.push({ x: at.x / places.extent, y: at.y / places.extent });
  }
  return tile;
}

const MAIN_ROADS: unknown[] = ['trunk', 'primary', 'secondary', 'tertiary'];
const MINOR_ROADS: unknown[] = ['minor', 'service', 'busway', 'raceway'];
const NOT_RIDDEN: unknown[] = ['steps', 'platform', 'corridor'];

/** Look of a road from its OpenMapTiles properties; null if nobody rides there (railways, motorways, steps, …). */
export function roadKind({ class: type, subclass, surface }: Record<string, string | number | boolean>): RoadKind | null {
  const isRoad = MAIN_ROADS.includes(type) || MINOR_ROADS.includes(type);
  if (!isRoad && type !== 'track' && type !== 'path') return null;
  if (NOT_RIDDEN.includes(subclass)) return null;
  // Many roads have no surface in OpenStreetMap: tracks and paths are then usually unpaved.
  const paved = surface === undefined ? isRoad || subclass === 'cycleway' : surface === 'paved';
  if (!paved) return 'gravel';
  return MAIN_ROADS.includes(type) ? 'main' : 'minor';
}

/** Inverse of `tileCoords`. */
export function tileToLatLon(x: number, y: number, z: number): LatLon {
  const n = 2 ** z;
  return { lat: (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI, lon: (x / n) * 360 - 180 };
}

/** Area centre of a ring. */
export function centroid(ring: TilePoint[]): TilePoint {
  // Relative to the first point: tiny rings far from the origin would lose precision.
  const o = ring[0]!;
  let [area, cx, cy] = [0, 0, 0];
  for (let i = 0; i < ring.length; i++) {
    const [a, b] = [ring[i]!, ring[(i + 1) % ring.length]!];
    const cross = (a.x - o.x) * (b.y - o.y) - (b.x - o.x) * (a.y - o.y);
    area += cross;
    cx += (a.x + b.x - 2 * o.x) * cross;
    cy += (a.y + b.y - 2 * o.y) * cross;
  }
  return area === 0 ? o : { x: o.x + cx / (3 * area), y: o.y + cy / (3 * area) };
}

/** Marks all cells of a `size × size` grid over the tile whose centre lies in the polygon. */
export function fillPolygon(grid: Uint8Array, size: number, rings: TilePolygon, value: number): void {
  let [top, bottom] = [Infinity, -Infinity];
  for (const p of rings[0] ?? []) {
    top = Math.min(top, p.y);
    bottom = Math.max(bottom, p.y);
  }
  const first = Math.max(0, Math.ceil(top * size - 0.5));
  const last = Math.min(size - 1, Math.floor(bottom * size - 0.5));
  if (last < first) return;
  const crossings: number[][] = Array.from({ length: last - first + 1 }, () => []);
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!;
      const b = ring[(i + 1) % ring.length]!;
      const [up, down] = a.y < b.y ? [a, b] : [b, a];
      const from = Math.max(first, Math.ceil(up.y * size - 0.5));
      // Half-open, so a corner exactly on a row counts once.
      const to = Math.min(last, Math.ceil(down.y * size - 0.5) - 1);
      for (let row = from; row <= to; row++) {
        const t = ((row + 0.5) / size - up.y) / (down.y - up.y);
        crossings[row - first]!.push((up.x + (down.x - up.x) * t) * size);
      }
    }
  }
  crossings.forEach((xs, k) => {
    xs.sort((a, b) => a - b);
    const row = (first + k) * size;
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const from = Math.max(0, Math.ceil(xs[i]! - 0.5));
      const to = Math.min(size, Math.ceil(xs[i + 1]! - 0.5));
      if (to > from) grid.fill(value, row + from, row + to);
    }
  });
}
