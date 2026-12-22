import type { PatchGeometry } from './patch';
import type { GroundPoint } from './projection';
import { hash2 } from './scatter';

export interface BuildingConfig {
  /** Smaller footprints (sheds, garages) are left out. */
  minAreaM2: number;
  /** Larger or higher buildings keep their real outline and get a flat roof instead of a gable. */
  blockAreaM2: number;
  blockHeightM: number;
  /** So do footprints that fill less than this share of the rectangle around them. */
  blockFill: number;
  /** Roof rise as a share of the house's width. */
  roofPitch: number;
  /** Church towers are at least this high. */
  towerHeightM: number;
  floorM: number;
  /** Buildings closer to the middle of the road are left out. */
  roadClearanceM: number;
  /** Largest number per ground tile. */
  maxPerTile: number;
}

/** RGB colours, 0…1 linear. */
export type Rgb = readonly [number, number, number];
export interface BuildingColors {
  walls: Rgb[];
  roofs: Rgb[];
  blocks: Rgb[];
  blockRoof: Rgb;
  church: Rgb;
  churchRoof: Rgb;
  window: Rgb;
}

export interface Building {
  shape: 'house' | 'church' | 'block';
  /** Centre of the rectangle. */
  x: number;
  z: number;
  /** Unit vector along the longer side. */
  ux: number;
  uz: number;
  lengthM: number;
  widthM: number;
  heightM: number;
  areaM2: number;
  /** Real footprint: outer ring first, then holes. */
  outline: GroundPoint[][];
}

function ringArea(ring: GroundPoint[]): number {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const [a, b] = [ring[i]!, ring[(i + 1) % ring.length]!];
    sum += a.x * b.z - b.x * a.z;
  }
  return Math.abs(sum) / 2;
}

/** Simplifies a footprint to a building of the 3D world; null if it is too small. */
export function buildingFrom(rings: GroundPoint[][], heightM: number, church: boolean, config: BuildingConfig): Building | null {
  const outline = rings.map(openRing).filter((r) => r.length >= 3);
  const outer = outline[0];
  if (!outer) return null;
  const areaM2 = outline.slice(1).reduce((sum, hole) => sum - ringArea(hole), ringArea(outer));
  if (areaM2 < config.minAreaM2) return null;

  // The smallest rectangle around the footprint has a side along one of its edges.
  let best: { area: number; ux: number; uz: number; box: [number, number, number, number] } | null = null;
  for (let i = 0; i < outer.length; i++) {
    const [a, b] = [outer[i]!, outer[(i + 1) % outer.length]!];
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    if (length < 0.5) continue;
    const [ux, uz] = [(b.x - a.x) / length, (b.z - a.z) / length];
    const box: [number, number, number, number] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const p of outer) {
      const along = p.x * ux + p.z * uz;
      const across = p.z * ux - p.x * uz;
      box[0] = Math.min(box[0], along);
      box[1] = Math.max(box[1], along);
      box[2] = Math.min(box[2], across);
      box[3] = Math.max(box[3], across);
    }
    const area = (box[1] - box[0]) * (box[3] - box[2]);
    if (!best || area < best.area) best = { area, ux, uz, box };
  }
  if (!best) return null;
  const { ux, uz, box } = best;
  const along = (box[0] + box[1]) / 2;
  const across = (box[2] + box[3]) / 2;
  // Shrunk to the real area, so a house with a corner missing doesn't grow.
  const shrink = Math.sqrt(Math.min(1, areaM2 / best.area));
  const sides = [(box[1] - box[0]) * shrink, (box[3] - box[2]) * shrink] as const;
  const turned = sides[1] > sides[0];
  const block = areaM2 > config.blockAreaM2 || heightM > config.blockHeightM || areaM2 / best.area < config.blockFill;
  return {
    shape: church ? 'church' : block ? 'block' : 'house',
    x: along * ux - across * uz,
    z: along * uz + across * ux,
    ux: turned ? -uz : ux,
    uz: turned ? ux : uz,
    lengthM: Math.max(...sides),
    widthM: Math.min(...sides),
    heightM,
    areaM2,
    outline,
  };
}

/** Without the repeated first point and other doubles. */
function openRing(ring: GroundPoint[]): GroundPoint[] {
  return ring.filter((p, i) => {
    const next = ring[(i + 1) % ring.length]!;
    return Math.hypot(p.x - next.x, p.z - next.z) > 0.05;
  });
}

/** Whether a place is inside the building's rectangle or within `marginM` of it. */
export function isAtBuilding(b: Building, x: number, z: number, marginM: number): boolean {
  const [dx, dz] = [x - b.x, z - b.z];
  return Math.abs(dx * b.ux + dz * b.uz) < b.lengthM / 2 + marginM && Math.abs(dz * b.ux - dx * b.uz) < b.widthM / 2 + marginM;
}

/** Corners of the ground a building stands on: its outline, or the rectangle that replaces it. */
export function footprint(b: Building): GroundPoint[] {
  if (b.shape === 'block') return b.outline[0]!;
  return ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([s, t]) => ({
    x: b.x + (s * b.ux * b.lengthM - t * b.uz * b.widthM) / 2,
    z: b.z + (s * b.uz * b.lengthM + t * b.ux * b.widthM) / 2,
  }));
}

/** Whether the building would stand on the road, which is drawn wider and smoother than it is. */
export function blocksRoad(b: Building, roadDistance: (x: number, z: number) => number, clearanceM: number): boolean {
  const ring = footprint(b);
  return ring.some((p, i) => {
    const q = ring[(i + 1) % ring.length]!;
    const steps = Math.max(1, Math.ceil(Math.hypot(q.x - p.x, q.z - p.z) / clearanceM));
    for (let k = 0; k < steps; k++) if (roadDistance(p.x + ((q.x - p.x) * k) / steps, p.z + ((q.z - p.z) * k) / steps) < clearanceM) return true;
    return false;
  });
}

/** Splits a polygon with holes into triangles: indices into all points, ring after ring. */
export type Triangulate = (rings: GroundPoint[][]) => number[][];

type Point3 = readonly [number, number, number];

const UP: Point3 = [0, 1, 0];

/** Windows stand this far in front of the wall, enough to tell them apart in the distance. */
const WINDOW_OFFSET_M = 0.12;

/**
 * One mesh for all buildings of a ground tile, relative to (x0, z0) and sea level. Yields after
 * every building.
 */
export function* buildHouses(
  buildings: Building[],
  origin: { x0: number; z0: number },
  height: (x: number, z: number) => number,
  colors: BuildingColors,
  config: BuildingConfig,
  triangulate: Triangulate,
): Generator<void, PatchGeometry> {
  const positions: number[] = [];
  const rgb: number[] = [];
  /** `out` points away from the building: outer sides must face outwards for clean shadows. */
  const triangle = (color: Rgb, out: Point3, a: Point3, b: Point3, c: Point3) => {
    const [ux, uy, uz, vx, vy, vz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2], c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const facing = (uy * vz - uz * vy) * out[0] + (uz * vx - ux * vz) * out[1] + (ux * vy - uy * vx) * out[2];
    for (const p of facing < 0 ? [a, c, b] : [a, b, c]) {
      positions.push(p[0] - origin.x0, p[1], p[2] - origin.z0);
      rgb.push(...color);
    }
  };
  const quad = (color: Rgb, out: Point3, a: Point3, b: Point3, c: Point3, d: Point3) => {
    triangle(color, out, a, b, c);
    triangle(color, out, a, c, d);
  };
  const wall = (color: Rgb, out: Point3, a: GroundPoint, b: GroundPoint, from: number, to: number) =>
    quad(color, out, [a.x, from, a.z], [b.x, from, b.z], [b.x, to, b.z], [a.x, to, a.z]);

  for (const b of buildings) {
    const pick = (list: Rgb[], salt: number) => list[Math.floor(hash2(Math.round(b.x), Math.round(b.z), salt) * list.length)]!;
    const corners = footprint(b);
    const levels = corners.map((p) => height(p.x, p.z));
    // On a slope the walls reach down to the lowest corner.
    const base = Math.min(...levels) - 0.5;
    const ground = Math.max(...levels);

    if (b.shape === 'block') {
      const top = ground + b.heightM;
      const color = pick(b.outline.length > 1 || b.heightM > config.blockHeightM ? colors.blocks : colors.walls, 11);
      b.outline.forEach((ring) => {
        // Which side is outside follows from the ring's direction; holes run the other way round.
        const out = Math.sign(ring.reduce((s, p, i) => s + p.x * ring[(i + 1) % ring.length]!.z - ring[(i + 1) % ring.length]!.x * p.z, 0));
        const side = ring === b.outline[0] ? out : -out;
        ring.forEach((p, i) => {
          const q = ring[(i + 1) % ring.length]!;
          const length = Math.hypot(q.x - p.x, q.z - p.z);
          const [ex, ez] = [(q.x - p.x) / length, (q.z - p.z) / length];
          const outward: Point3 = [ez * side, 0, -ex * side];
          wall(color, outward, p, q, base, top);
          if (length < 5) return;
          const [ox, oz] = [outward[0] * WINDOW_OFFSET_M, outward[2] * WINDOW_OFFSET_M];
          const from = { x: p.x + ex + ox, z: p.z + ez + oz };
          const to = { x: q.x - ex + ox, z: q.z - ez + oz };
          for (let y = ground + 1; y + 2 < top; y += config.floorM) wall(colors.window, outward, from, to, y, y + 1.3);
        });
      });
      const points = b.outline.flat();
      for (const [i, j, k] of triangulate(b.outline) as [number, number, number][]) {
        const at = (n: number): Point3 => [points[n]!.x, top, points[n]!.z];
        triangle(colors.blockRoof, UP, at(i), at(j), at(k));
      }
      yield;
      continue;
    }

    const church = b.shape === 'church';
    const wallColor = church ? colors.church : pick(colors.walls, 11);
    const roofColor = church ? colors.churchRoof : pick(colors.roofs, 12);
    const rise = b.widthM * config.roofPitch * (church ? 1.6 : 1);
    const eaves = ground + Math.max(2.6, b.heightM - rise / 2);
    const [c0, c1, c2, c3] = corners as [GroundPoint, GroundPoint, GroundPoint, GroundPoint];
    const outwards = (from: { x: number; z: number }, p: GroundPoint, q: GroundPoint): Point3 => [(p.x + q.x) / 2 - from.x, 0, (p.z + q.z) / 2 - from.z];
    corners.forEach((p, i) => wall(wallColor, outwards(b, p, corners[(i + 1) % 4]!), p, corners[(i + 1) % 4]!, base, eaves));

    // Gable roof along the longer side, reaching over the walls a little.
    const over = 0.5;
    const at = (along: number, across: number, y: number): Point3 => [b.x + along * b.ux - across * b.uz, y, b.z + along * b.uz + across * b.ux];
    const [l, w] = [b.lengthM / 2, b.widthM / 2];
    const ridge = eaves + rise;
    const lip = eaves - (rise / w) * over;
    for (const s of [-1, 1]) {
      triangle(wallColor, [s * b.ux, 0, s * b.uz], at(s * l, -w, eaves), at(s * l, w, eaves), at(s * l, 0, ridge - 0.05));
      quad(roofColor, UP, at(-l - over, s * (w + over), lip), at(l + over, s * (w + over), lip), at(l + over, 0, ridge), at(-l - over, 0, ridge));
    }

    if (church) {
      // Square tower with a pointed roof at one end.
      const half = Math.min(4, Math.max(2, w * 0.55));
      const end = l * (hash2(Math.round(b.x), Math.round(b.z), 13) < 0.5 ? -1 : 1);
      const top = ground + Math.max(config.towerHeightM, ridge - ground + 5);
      const tower = ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([s, t]) => at(end + s * half, t * half, 0));
      const cap = ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([s, t]) => at(end + s * (half + 0.4), t * (half + 0.4), top));
      tower.forEach((p, i) => {
        const q = tower[(i + 1) % 4]!;
        const middle = at(end, 0, top);
        const outward = outwards({ x: middle[0], z: middle[2] }, { x: p[0], z: p[2] }, { x: q[0], z: q[2] });
        quad(wallColor, outward, [p[0], base, p[2]], [q[0], base, q[2]], [q[0], top, q[2]], [p[0], top, p[2]]);
        triangle(roofColor, outward, cap[i]!, cap[(i + 1) % 4]!, at(end, 0, top + half * 3.4));
      });
      yield;
      continue;
    }

    // Windows on the long sides, one row per floor.
    const count = Math.floor((b.lengthM - 1.5) / 3);
    for (const [p, q, s] of [[c0, c1, -1], [c3, c2, 1]] as const) {
      const [ox, oz] = [-b.uz * s * WINDOW_OFFSET_M, b.ux * s * WINDOW_OFFSET_M];
      for (let y = ground + 1; y + 1.4 < eaves; y += config.floorM) {
        for (let k = 0; k < count; k++) {
          const place = (t: number) => ({ x: p.x + (q.x - p.x) * t + ox, z: p.z + (q.z - p.z) * t + oz });
          const middle = (k + 0.5) / count;
          wall(colors.window, [-b.uz * s, 0, b.ux * s], place(middle - 0.55 / b.lengthM), place(middle + 0.55 / b.lengthM), y, y + 1.2);
        }
      }
    }
    yield;
  }
  return { positions: new Float32Array(positions), colors: new Float32Array(rgb) };
}
