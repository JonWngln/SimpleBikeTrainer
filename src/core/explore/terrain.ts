import type { LatLon } from '../route/geo';

export interface TerrainConfig {
  /** Terrarium-encoded PNG tiles, `{z}/{x}/{y}` placeholders. */
  tileUrl: string;
  /** Zoom level the elevation is read at. */
  zoom: number;
}

/** Decoded tile pixels: `size × size` RGBA, row by row from the top-left. */
export interface TerrainTile {
  size: number;
  data: Uint8ClampedArray;
}

export type TerrainTileLoader = (z: number, x: number, y: number) => Promise<TerrainTile>;

/** Terrarium encoding: height = R·256 + G + B/256 − 32768 meters. */
export function terrariumHeight(r: number, g: number, b: number): number {
  return r * 256 + g + b / 256 - 32768;
}

export function tileUrl(template: string, z: number, x: number, y: number): string {
  return template.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y));
}

/** Web Mercator position in tile units at zoom `z` (integer part = tile index). */
export function tileCoords(p: LatLon, z: number): { x: number; y: number } {
  const n = 2 ** z;
  const latRad = (Math.max(-85.0511, Math.min(85.0511, p.lat)) * Math.PI) / 180;
  return {
    x: ((p.lon + 180) / 360) * n,
    y: ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n,
  };
}

/**
 * Elevation from terrain tiles (SPEC §7.1). `load` fetches the tiles a set of points needs;
 * `heightAt` then interpolates bilinearly between pixel centres.
 */
export class TerrainSampler {
  private readonly tiles = new Map<string, TerrainTile>();
  private readonly pending = new Map<string, Promise<void>>();

  constructor(
    private readonly loader: TerrainTileLoader,
    private readonly zoom: number,
  ) {}

  /** Loads every tile needed for `points`, including neighbours for interpolation across tile edges. */
  async load(points: LatLon[]): Promise<void> {
    const n = 2 ** this.zoom;
    const needed = new Set<string>();
    for (const p of points) {
      const { x, y } = tileCoords(p, this.zoom);
      // A pixel near the tile edge interpolates with the neighbouring tile.
      for (const tx of new Set([Math.floor(x - 0.01), Math.floor(x), Math.floor(x + 0.01)])) {
        for (const ty of new Set([Math.floor(y - 0.01), Math.floor(y), Math.floor(y + 0.01)])) {
          if (ty >= 0 && ty < n) needed.add(`${(tx + n) % n}/${ty}`);
        }
      }
    }
    await Promise.all([...needed].map((key) => this.loadTile(key)));
  }

  /** Elevation in meters. Throws if `load` didn't cover the point. */
  heightAt(p: LatLon): number {
    const { x, y } = tileCoords(p, this.zoom);
    const size = this.anyTileSize(x, y);
    // Pixel centres sit at +0.5; interpolate between the four around the point.
    const gx = x * size - 0.5;
    const gy = y * size - 0.5;
    const x0 = Math.floor(gx);
    const y0 = Math.floor(gy);
    const fx = gx - x0;
    const fy = gy - y0;
    const h00 = this.pixel(x0, y0, size);
    const h10 = this.pixel(x0 + 1, y0, size);
    const h01 = this.pixel(x0, y0 + 1, size);
    const h11 = this.pixel(x0 + 1, y0 + 1, size);
    return (h00 * (1 - fx) + h10 * fx) * (1 - fy) + (h01 * (1 - fx) + h11 * fx) * fy;
  }

  private async loadTile(key: string): Promise<void> {
    if (this.tiles.has(key)) return;
    let promise = this.pending.get(key);
    if (!promise) {
      const [x, y] = key.split('/').map(Number) as [number, number];
      promise = this.loader(this.zoom, x, y)
        .then((tile) => {
          if (tile.data.length !== tile.size * tile.size * 4) throw new Error(`Terrain tile ${this.zoom}/${key} has the wrong size`);
          this.tiles.set(key, tile);
        })
        .finally(() => this.pending.delete(key));
      this.pending.set(key, promise);
    }
    await promise;
  }

  private tile(tx: number, ty: number): TerrainTile {
    const n = 2 ** this.zoom;
    const tile = this.tiles.get(`${((tx % n) + n) % n}/${Math.min(n - 1, Math.max(0, ty))}`);
    if (!tile) throw new Error(`Terrain tile ${this.zoom}/${tx}/${ty} is not loaded`);
    return tile;
  }

  private anyTileSize(x: number, y: number): number {
    return this.tile(Math.floor(x), Math.floor(y)).size;
  }

  /** Height of global pixel (px, py), crossing into neighbouring tiles as needed. */
  private pixel(px: number, py: number, size: number): number {
    const tx = Math.floor(px / size);
    const ty = Math.floor(py / size);
    const tile = this.tile(tx, ty);
    const ix = Math.min(tile.size - 1, Math.max(0, px - tx * size));
    const iy = Math.min(tile.size - 1, Math.max(0, py - ty * size));
    const i = (iy * tile.size + ix) * 4;
    return terrariumHeight(tile.data[i]!, tile.data[i + 1]!, tile.data[i + 2]!);
  }
}
