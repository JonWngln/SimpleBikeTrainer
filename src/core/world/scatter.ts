import type { Cover } from './mapTile';
import type { ShapedTerrain } from './shapedTerrain';

export interface TreeConfig {
  /** One tree at most per square of this size. */
  cellM: number;
  /** Size of woods and clearings. */
  forestScaleM: number;
  /** 0…1: higher means fewer woods. */
  forestThreshold: number;
  /** Chance of a tree per cell inside and outside the woods. */
  forestDensity: number;
  meadowDensity: number;
  roadClearanceM: number;
  /** No trees on steeper ground (rise over run). */
  maxSlope: number;
  treelineM: number;
  /** Mostly conifers above this elevation. */
  coniferFromM: number;
  minHeightM: number;
  maxHeightM: number;
}

export interface Tree {
  x: number;
  y: number;
  z: number;
  heightM: number;
  conifer: boolean;
  /** 0…1, for turning and tinting. */
  variation: number;
}

/** Repeatable pseudo-random number 0…1 for a pair of integers. */
export function hash2(i: number, j: number, salt: number): number {
  let h = Math.imul(i, 0x27d4eb2d) ^ Math.imul(j, 0x165667b1) ^ Math.imul(salt, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 0x1_0000_0000;
}

/** Smooth noise 0…1. */
export function valueNoise(x: number, z: number, salt: number): number {
  const i = Math.floor(x);
  const j = Math.floor(z);
  const u = (x - i) ** 2 * (3 - 2 * (x - i));
  const v = (z - j) ** 2 * (3 - 2 * (z - j));
  const top = hash2(i, j, salt) * (1 - u) + hash2(i + 1, j, salt) * u;
  const bottom = hash2(i, j + 1, salt) * (1 - u) + hash2(i + 1, j + 1, salt) * u;
  return top * (1 - v) + bottom * v;
}

/** Whether invented woods stand here, for places without map data. */
export function isForest(x: number, z: number, config: Pick<TreeConfig, 'forestScaleM' | 'forestThreshold'>): boolean {
  const s = config.forestScaleM;
  return 0.65 * valueNoise(x / s, z / s, 1) + 0.35 * valueNoise((3.1 * x) / s, (3.1 * z) / s, 2) > config.forestThreshold;
}

/** Where trees may stand, if real data is available. */
export interface TreeSites {
  /** Null where the map is not loaded: invented woods take over. */
  coverAt(x: number, z: number): Cover | null;
  /** True where something else stands. */
  isTaken(x: number, z: number): boolean;
}

/** Trees of one tile. Depends only on the place, never on when or in which order tiles load. */
export function* scatterTrees(
  tile: { x0: number; z0: number; sizeM: number },
  terrain: Pick<ShapedTerrain, 'heightAt' | 'roadDistance'>,
  shiftM: number,
  config: TreeConfig,
  sites?: TreeSites,
): Generator<void, Tree[]> {
  const { cellM } = config;
  const trees: Tree[] = [];
  const inside = (v: number, from: number) => v >= from && v < from + tile.sizeM;
  for (let j = Math.floor(tile.z0 / cellM); j * cellM < tile.z0 + tile.sizeM; j++) {
    for (let i = Math.floor(tile.x0 / cellM); i * cellM < tile.x0 + tile.sizeM; i++) {
      const x = (i + hash2(i, j, 3)) * cellM;
      const z = (j + hash2(i, j, 4)) * cellM;
      if (!inside(x, tile.x0) || !inside(z, tile.z0)) continue;
      const cover = sites?.coverAt(x, z) ?? null;
      if (cover === 'water') continue;
      const wood = cover === null ? isForest(x, z, config) : cover === 'wood';
      if (hash2(i, j, 5) >= (wood ? config.forestDensity : config.meadowDensity)) continue;
      if (terrain.roadDistance(x, z) < config.roadClearanceM) continue;
      const y = terrain.heightAt(x, z);
      const elevation = y - shiftM;
      const variation = hash2(i, j, 6);
      // The treeline is a soft edge, not a contour. Real woods bring their own.
      if (cover !== 'wood' && elevation > config.treelineM - 200 * variation) continue;
      const slope = Math.hypot(terrain.heightAt(x + 4, z) - y, terrain.heightAt(x, z + 4) - y) / 4;
      if (slope > config.maxSlope || sites?.isTaken(x, z)) continue;
      trees.push({
        x,
        y,
        z,
        heightM: config.minHeightM + (config.maxHeightM - config.minHeightM) * hash2(i, j, 7),
        conifer: hash2(i, j, 8) < (elevation > config.coniferFromM ? 0.95 : 0.35),
        variation,
      });
    }
    yield;
  }
  return trees;
}
