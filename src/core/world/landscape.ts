import { tileCoords } from '../explore/terrain';
import { buildingFrom, type Building, type BuildingConfig } from './buildings';
import { decodeMapTile, fillPolygon, tileToLatLon, type Cover, type RoadKind, type TilePoint } from './mapTile';
import type { GroundPoint, LocalProjection } from './projection';

/** Bytes of a vector tile; empty if there is nothing in it. */
export type MapTileLoader = (z: number, x: number, y: number) => Promise<ArrayBuffer>;

export interface LandscapeConfig {
  /** Tile zoom for buildings around the rider, for the ground up to a few km, and for the horizon. */
  detailZoom: number;
  areaZoom: number;
  farZoom: number;
  /** Cells per tile side for looking up what covers the ground. */
  rasterSize: number;
  /** A church is the building closest to its map symbol, up to this distance. */
  churchSnapM: number;
}

export interface Square {
  x0: number;
  z0: number;
  sizeM: number;
}

export function isInSquare({ x0, z0, sizeM }: Square, x: number, z: number): boolean {
  return x >= x0 && x <= x0 + sizeM && z >= z0 && z <= z0 + sizeM;
}

export interface WaterArea {
  /** Outer ring first, then holes. */
  rings: GroundPoint[][];
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

/** Centreline of a road on the map. */
export interface MapRoad {
  kind: RoadKind;
  bridge: boolean;
  line: GroundPoint[];
}

interface LoadedTile {
  cover: Uint8Array;
  water: WaterArea[];
  buildings: Building[];
  roads: MapRoad[];
}

const COVERS: readonly Cover[] = ['open', 'wood', 'water'];

/** Real woods, water and buildings around the route, from OpenStreetMap vector tiles. */
export class Landscape {
  /** By zoom level, finest first. */
  private readonly levels: { zoom: number; tiles: Map<string, LoadedTile> }[];
  private readonly pending = new Map<string, Promise<void>>();

  constructor(
    private readonly loader: MapTileLoader,
    private readonly projection: LocalProjection,
    private readonly config: LandscapeConfig,
    private readonly buildingConfig: BuildingConfig,
  ) {
    this.levels = [config.detailZoom, config.areaZoom, config.farZoom].map((zoom) => ({ zoom, tiles: new Map() }));
  }

  /** Loads what is missing; false if some of it could not be loaded. */
  async load(detail: Square, area: Square, far: Square): Promise<boolean> {
    const jobs: Promise<void>[] = [];
    [detail, area, far].forEach((square, n) => {
      const { zoom, tiles } = this.levels[n]!;
      const from = tileCoords(this.projection.toLatLon(square.x0, square.z0), zoom);
      const to = tileCoords(this.projection.toLatLon(square.x0 + square.sizeM, square.z0 + square.sizeM), zoom);
      for (let x = Math.floor(from.x); x <= Math.floor(to.x); x++) {
        for (let y = Math.floor(from.y); y <= Math.floor(to.y); y++) {
          if (!tiles.has(`${x}/${y}`)) jobs.push(this.fetchTile(n, x, y));
        }
      }
    });
    const results = await Promise.allSettled(jobs);
    return results.every((r) => r.status === 'fulfilled');
  }

  /** What covers the ground here, from the finest tile loaded; null if nothing is loaded. */
  coverAt(x: number, z: number): Cover | null {
    const p = this.projection.toLatLon(x, z);
    const { rasterSize } = this.config;
    for (const { zoom, tiles } of this.levels) {
      const at = tileCoords(p, zoom);
      const [tx, ty] = [Math.floor(at.x), Math.floor(at.y)];
      const tile = tiles.get(`${tx}/${ty}`);
      if (tile) return COVERS[tile.cover[Math.floor((at.y - ty) * rasterSize) * rasterSize + Math.floor((at.x - tx) * rasterSize)]!]!;
    }
    return null;
  }

  /** Lakes and rivers that touch the square; the same water can come in several overlapping pieces. */
  waterIn({ x0, z0, sizeM }: Square): WaterArea[] {
    const found: WaterArea[] = [];
    // The far level is too coarse to add anything here.
    for (const { tiles } of this.levels.slice(0, 2)) {
      for (const tile of tiles.values()) {
        for (const w of tile.water) if (w.maxX > x0 && w.minX < x0 + sizeM && w.maxZ > z0 && w.minZ < z0 + sizeM) found.push(w);
      }
    }
    return found;
  }

  /** Buildings whose centre is in the square, the largest first. */
  buildingsIn({ x0, z0, sizeM }: Square): Building[] {
    const found: Building[] = [];
    for (const tile of this.levels[0]!.tiles.values()) {
      for (const b of tile.buildings) if (b.x >= x0 && b.x < x0 + sizeM && b.z >= z0 && b.z < z0 + sizeM) found.push(b);
    }
    return found.sort((a, b) => b.areaM2 - a.areaM2);
  }

  /** All roads in the detail tiles loaded so far. */
  roads(): MapRoad[] {
    return [...this.levels[0]!.tiles.values()].flatMap((tile) => tile.roads);
  }

  private fetchTile(level: number, x: number, y: number): Promise<void> {
    const { zoom, tiles } = this.levels[level]!;
    const key = `${zoom}/${x}/${y}`;
    let job = this.pending.get(key);
    if (!job) {
      job = this.loader(zoom, x, y)
        .then((bytes) => void tiles.set(`${x}/${y}`, this.prepare(bytes, zoom, x, y)))
        .finally(() => this.pending.delete(key));
      this.pending.set(key, job);
    }
    return job;
  }

  private prepare(bytes: ArrayBuffer, zoom: number, x: number, y: number): LoadedTile {
    const { rasterSize, detailZoom, farZoom, churchSnapM } = this.config;
    const tile = decodeMapTile(bytes);
    const cover = new Uint8Array(rasterSize * rasterSize);
    for (const rings of tile.wood) fillPolygon(cover, rasterSize, rings, 1);
    for (const rings of tile.water) fillPolygon(cover, rasterSize, rings, 2);
    const ground = (p: TilePoint) => this.projection.toGround(tileToLatLon(x + p.x, y + p.y, zoom));
    const water: WaterArea[] = [];
    if (zoom !== farZoom) {
      for (const polygon of tile.water) {
        const rings = polygon.map((ring) => ring.map(ground));
        const area: WaterArea = { rings, minX: Infinity, minZ: Infinity, maxX: -Infinity, maxZ: -Infinity };
        for (const p of rings[0] ?? []) {
          area.minX = Math.min(area.minX, p.x);
          area.maxX = Math.max(area.maxX, p.x);
          area.minZ = Math.min(area.minZ, p.z);
          area.maxZ = Math.max(area.maxZ, p.z);
        }
        water.push(area);
      }
    }
    const buildings: Building[] = [];
    if (zoom === detailZoom) {
      for (const { rings, heightM } of tile.buildings) {
        const b = buildingFrom(rings.map((ring) => ring.map(ground)), heightM, false, this.buildingConfig);
        if (b) buildings.push(b);
      }
      for (const symbol of tile.churches) {
        const at = ground(symbol);
        let nearest: Building | null = null;
        let distance = churchSnapM;
        for (const b of buildings) {
          const d = Math.max(0, Math.hypot(b.x - at.x, b.z - at.z) - b.widthM / 2);
          if (d < distance) [nearest, distance] = [b, d];
        }
        if (nearest) nearest.shape = 'church';
      }
    }
    const roads = zoom === detailZoom ? tile.roads.map(({ line, ...road }) => ({ ...road, line: line.map(ground) })) : [];
    return { cover, water, buildings, roads };
  }
}
