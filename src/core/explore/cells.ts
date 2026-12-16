import type { LatLon } from '../route/geo';
import type { BBox } from './osm';

/** Meters per degree of latitude (haversine earth radius). */
const M_PER_DEG_LAT_APPROX = 111_195;

export interface CellConfig {
  /** Roads are loaded and cached in square cells of this many degrees. */
  cellSizeDeg: number;
  /** Cells within this distance of the start are loaded before the rider can start. */
  startRadiusM: number;
  /** Cells within this distance are then loaded in the background. */
  loadRadiusM: number;
  /** Cached cells older than this are fetched again. */
  maxAgeDays: number;
}

/** Key of the cell containing `p`: "row:column" on a grid of `sizeDeg` degrees. */
export function cellKey(p: LatLon, sizeDeg: number): string {
  return `${Math.floor(p.lat / sizeDeg)}:${Math.floor(p.lon / sizeDeg)}`;
}

export function cellBBox(key: string, sizeDeg: number): BBox {
  const [row, col] = key.split(':').map(Number) as [number, number];
  // Rounded so neighbouring cells share exact edges despite float steps.
  const r = (v: number) => Math.round(v * 1e9) / 1e9;
  return { south: r(row * sizeDeg), west: r(col * sizeDeg), north: r((row + 1) * sizeDeg), east: r((col + 1) * sizeDeg) };
}

/** Cells overlapping the square of `radiusM` around `p`, nearest first. */
export function cellsAround(p: LatLon, radiusM: number, sizeDeg: number): string[] {
  const dLat = radiusM / M_PER_DEG_LAT_APPROX;
  const dLon = radiusM / (M_PER_DEG_LAT_APPROX * Math.cos((p.lat * Math.PI) / 180));
  const rows = [Math.floor((p.lat - dLat) / sizeDeg), Math.floor((p.lat + dLat) / sizeDeg)];
  const cols = [Math.floor((p.lon - dLon) / sizeDeg), Math.floor((p.lon + dLon) / sizeDeg)];
  const keys: { key: string; d: number }[] = [];
  for (let row = rows[0]!; row <= rows[1]!; row++) {
    for (let col = cols[0]!; col <= cols[1]!; col++) {
      const dy = (row + 0.5) * sizeDeg - p.lat;
      const dx = ((col + 0.5) * sizeDeg - p.lon) * Math.cos((p.lat * Math.PI) / 180);
      keys.push({ key: `${row}:${col}`, d: dx * dx + dy * dy });
    }
  }
  return keys.sort((a, b) => a.d - b.d).map((k) => k.key);
}

/** Smallest box around all the cells. */
export function cellsBBox(keys: string[], sizeDeg: number): BBox {
  const boxes = keys.map((k) => cellBBox(k, sizeDeg));
  return {
    south: Math.min(...boxes.map((b) => b.south)),
    west: Math.min(...boxes.map((b) => b.west)),
    north: Math.max(...boxes.map((b) => b.north)),
    east: Math.max(...boxes.map((b) => b.east)),
  };
}

/**
 * True if the bounding box of `points` overlaps `bbox`. Covers every road Overpass returns for
 * that box (a road crossing a box has its bounding box overlapping it), plus a few near misses.
 */
export function overlapsBBox(points: LatLon[], bbox: BBox): boolean {
  let [south, west, north, east] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of points) {
    south = Math.min(south, p.lat);
    north = Math.max(north, p.lat);
    west = Math.min(west, p.lon);
    east = Math.max(east, p.lon);
  }
  return south <= bbox.north && north >= bbox.south && west <= bbox.east && east >= bbox.west;
}
