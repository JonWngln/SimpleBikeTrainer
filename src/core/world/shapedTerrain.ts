import type { RoadLine } from './roadLine';

export interface ShapedTerrainConfig {
  /** Size of the flat facets the ground is made of away from the road. */
  facetM: number;
  /** How far the ground lies below the road surface, so it never pokes through. */
  sinkM: number;
  /** Ground within this distance of the centreline is level with the road. */
  flatM: number;
  /** Over this distance the ground then blends into the real terrain. */
  shoulderM: number;
  /** Route and elevation model disagree by a slowly changing offset, measured every so often… */
  offsetNodeM: number;
  /** …averaged over this distance to either side… */
  offsetSmoothM: number;
  /** …and faded out this far from the road. */
  offsetReachM: number;
}

/** Where the ground must stay away from the road. */
export interface OpenGround {
  /** Per road node: 0 where the ground carries the road, 1 where it is free below a bridge. */
  shares: ArrayLike<number>;
  /** At least this much space is left below the road. */
  clearanceM: number;
}

export type HeightFn = (x: number, z: number) => number;

/** One flat triangle of the ground. */
export interface Facet {
  /** Its centre. */
  x: number;
  z: number;
  height: number;
  /** Rise over run. */
  slope: number;
}

/** Facet corners kept in memory; more than all squares around the rider need together. */
const MAX_CORNERS = 200_000;

/**
 * Real terrain simplified to large flat facets and bent to meet the road. Route elevations (barometer, smoothing) and the elevation
 * model never agree exactly, and the route's are the ones the physics uses. So the ground moves,
 * not the road: gently in a wide band, and fully right next to it.
 */
export class ShapedTerrain {
  private readonly fine: PointGrid;
  private readonly coarse: PointGrid;
  private readonly offsets = new Map<number, number>();
  private readonly nodesPerOffset: number;
  private readonly corners = new Map<number, number>();

  /** @param shiftM height added everywhere, for routes whose elevation is off as a whole. */
  constructor(
    private readonly road: RoadLine,
    private readonly dem: HeightFn,
    private readonly shiftM: number,
    private readonly config: ShapedTerrainConfig,
    private readonly open?: OpenGround,
  ) {
    this.nodesPerOffset = Math.max(1, Math.round(config.offsetNodeM / road.stepM));
    this.fine = new PointGrid(config.flatM + config.shoulderM, road, 1);
    this.coarse = new PointGrid(config.offsetReachM, road, this.nodesPerOffset);
  }

  heightAt(x: number, z: number): number {
    const { flatM, shoulderM, sinkM } = this.config;
    const height = this.facetHeight(x, z);

    let nearest = Infinity;
    let sum = 0;
    let carrying = 0;
    let bridging = 0;
    // Weighting by distance (instead of taking the nearest node) avoids cliffs between two
    // hairpin legs, where the nearest leg changes abruptly.
    this.fine.forEachNear(x, z, (node, d2) => {
      nearest = Math.min(nearest, d2);
      const share = this.openAt(node);
      const w = 1 / (d2 + 1) ** 3;
      sum += w * (1 - share) * this.road.y[node]!;
      carrying += w * (1 - share);
      bridging += w * share;
    });
    if (nearest === Infinity) return height;
    const near = (d2: number) => 1 - smoothstep(flatM, flatM + shoulderM, Math.sqrt(d2));
    // Next to a bridge the ground lets go of the road, unless another road runs below.
    const hold = Math.min(1, (2 * carrying) / (carrying + bridging));
    const shaped = carrying === 0 ? height : height + (sum / carrying - sinkM - height) * hold * near(nearest);
    if (hold === 1) return shaped;
    let lowest = shaped;
    this.fine.forEachNear(x, z, (node, d2) => {
      const share = this.openAt(node);
      const limit = this.road.y[node]! - sinkM - this.open!.clearanceM;
      if (share > 0 && limit < shaped) lowest = Math.min(lowest, shaped + (limit - shaped) * share * near(d2) * (1 - hold));
    });
    return lowest;
  }

  /** Ground without the cut for the road: the plain facets. */
  facetHeight(x: number, z: number): number {
    const f = this.config.facetM;
    const i = Math.floor(x / f);
    const j = Math.floor(z / f);
    const u = x / f - i;
    const v = z / f - j;
    if (u === 0 && v === 0) return this.corner(i, j);
    const ne = this.corner(i + 1, j);
    const sw = this.corner(i, j + 1);
    if (u + v <= 1) return this.corner(i, j) * (1 - u - v) + ne * u + sw * v;
    return this.corner(i + 1, j + 1) * (u + v - 1) + ne * (1 - v) + sw * (1 - u);
  }

  /** The facet at this place. */
  facetAt(x: number, z: number): Facet {
    const f = this.config.facetM;
    const i = Math.floor(x / f);
    const j = Math.floor(z / f);
    const ne = this.corner(i + 1, j);
    const sw = this.corner(i, j + 1);
    const northWest = x / f - i + (z / f - j) <= 1;
    const third = this.corner(northWest ? i : i + 1, northWest ? j : j + 1);
    const centre = northWest ? 1 / 3 : 2 / 3;
    return {
      x: (i + centre) * f,
      z: (j + centre) * f,
      height: (ne + sw + third) / 3,
      slope: Math.hypot(ne - third, sw - third) / f,
    };
  }

  /** Distance to the centreline; Infinity beyond the shoulder. */
  roadDistance(x: number, z: number): number {
    let nearest = Infinity;
    this.fine.forEachNear(x, z, (_, d2) => {
      nearest = Math.min(nearest, d2);
    });
    return Math.sqrt(nearest);
  }

  /** Whether any road is within reach of the shoulder in this square. */
  hasRoad(x0: number, z0: number, sizeM: number): boolean {
    return this.fine.anyIn(x0, z0, sizeM);
  }

  private openAt(node: number): number {
    return this.open?.shares[node] ?? 0;
  }

  private corner(i: number, j: number): number {
    const key = i * 0x100000 + j;
    const known = this.corners.get(key);
    if (known !== undefined) return known;
    const height = this.bentHeight(i * this.config.facetM, j * this.config.facetM);
    if (this.corners.size >= MAX_CORNERS) this.corners.clear();
    this.corners.set(key, height);
    return height;
  }

  /** Real height, corrected by how much route and elevation model disagree around here. */
  private bentHeight(x: number, z: number): number {
    const { offsetReachM } = this.config;
    const height = this.dem(x, z) + this.shiftM;
    let nearest = Infinity;
    let sum = 0;
    let weights = 0;
    this.coarse.forEachNear(x, z, (node, d2) => {
      nearest = Math.min(nearest, d2);
      const w = 1 / (d2 + 100) ** 2;
      sum += w * this.offset(node);
      weights += w;
    });
    if (weights === 0) return height;
    return height + (sum / weights) * (1 - smoothstep(offsetReachM * 0.3, offsetReachM, Math.sqrt(nearest)));
  }

  private offset(node: number): number {
    const known = this.offsets.get(node);
    if (known !== undefined) return known;
    let reach = Math.round(this.config.offsetSmoothM / this.config.offsetNodeM);
    let sum = 0;
    let count = 0;
    const add = (n: number) => {
      // On a bridge the road is not where the ground is.
      if (n < 0 || n >= this.road.nodeCount || this.openAt(n) > 0) return;
      sum += this.road.y[n]! - this.dem(this.road.x[n]!, this.road.z[n]!) - this.shiftM;
      count++;
    };
    for (let k = -reach; k <= reach; k++) add(node + k * this.nodesPerOffset);
    // In the middle of a long bridge: the nearest solid ground decides.
    while (count === 0 && ++reach * this.nodesPerOffset < this.road.nodeCount) {
      add(node - reach * this.nodesPerOffset);
      add(node + reach * this.nodesPerOffset);
    }
    const value = count === 0 ? 0 : sum / count;
    this.offsets.set(node, value);
    return value;
  }
}

/** Median difference between the road and an elevation model, from about `count` points. */
export function medianOffset(road: RoadLine, dem: HeightFn, count = 200): number {
  const step = Math.max(1, Math.floor(road.nodeCount / count));
  const differences: number[] = [];
  for (let i = 0; i < road.nodeCount; i += step) differences.push(road.y[i]! - dem(road.x[i]!, road.z[i]!));
  differences.sort((a, b) => a - b);
  return differences[Math.floor(differences.length / 2)]!;
}

/** Road nodes in square cells as large as the search radius, so a search looks at 3 × 3 cells. */
class PointGrid {
  private readonly cells = new Map<string, number[]>();

  constructor(
    private readonly radiusM: number,
    private readonly road: RoadLine,
    every: number,
  ) {
    for (let i = 0; i < road.nodeCount; i += every) {
      const key = `${Math.floor(road.x[i]! / radiusM)},${Math.floor(road.z[i]! / radiusM)}`;
      const cell = this.cells.get(key);
      if (cell) cell.push(i);
      else this.cells.set(key, [i]);
    }
  }

  forEachNear(x: number, z: number, visit: (node: number, distance2: number) => void): void {
    const cx = Math.floor(x / this.radiusM);
    const cz = Math.floor(z / this.radiusM);
    const max = this.radiusM ** 2;
    for (let i = cx - 1; i <= cx + 1; i++) {
      for (let j = cz - 1; j <= cz + 1; j++) {
        const cell = this.cells.get(`${i},${j}`);
        if (!cell) continue;
        for (const node of cell) {
          const d2 = (this.road.x[node]! - x) ** 2 + (this.road.z[node]! - z) ** 2;
          if (d2 <= max) visit(node, d2);
        }
      }
    }
  }

  anyIn(x0: number, z0: number, sizeM: number): boolean {
    const cell = (v: number) => Math.floor(v / this.radiusM);
    for (let i = cell(x0) - 1; i <= cell(x0 + sizeM) + 1; i++) {
      for (let j = cell(z0) - 1; j <= cell(z0 + sizeM) + 1; j++) if (this.cells.has(`${i},${j}`)) return true;
    }
    return false;
  }
}

export function smoothstep(from: number, to: number, value: number): number {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
}
