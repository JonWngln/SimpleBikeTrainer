import type { Rgb } from './buildings';
import type { PatchGeometry } from './patch';
import type { RoadLine } from './roadLine';
import { smoothstep } from './shapedTerrain';

/** First and last road node of a stretch, both included. */
export interface NodeRange {
  from: number;
  to: number;
}

export interface BridgeConfig {
  /** Shorter bridges, mostly culverts, are left out. */
  minLengthM: number;
  /** The map cuts bridges into pieces; gaps up to this length are closed. */
  mergeGapM: number;
  /** From either end the ground falls away over this distance. */
  abutmentM: number;
  /** Space that is always left between the ground and the road. */
  clearanceM: number;
  deckM: number;
  /** How far the deck reaches beyond the road on either side. */
  ledgeM: number;
  railHeightM: number;
  railPostM: number;
  pierSpacingM: number;
  /** Lower bridges stand without piers. */
  pierMinHeightM: number;
}

export interface BridgeColors {
  deck: Rgb;
  rail: Rgb;
  pier: Rgb;
}

/** Joined bridges from the nodes that lie on one. */
export function bridgeRanges(onBridge: ArrayLike<boolean | number>, stepM: number, config: Pick<BridgeConfig, 'minLengthM' | 'mergeGapM'>): NodeRange[] {
  const found: NodeRange[] = [];
  for (let n = 0; n < onBridge.length; n++) {
    if (!onBridge[n]) continue;
    const last = found.at(-1);
    if (last && (n - last.to) * stepM <= config.mergeGapM + stepM) last.to = n;
    else found.push({ from: n, to: n });
  }
  return found.filter((r) => (r.to - r.from) * stepM >= config.minLengthM);
}

/** Both lists together, overlapping ranges joined. */
export function uniteRanges(a: NodeRange[], b: NodeRange[]): NodeRange[] {
  const united: NodeRange[] = [];
  for (const r of [...a, ...b].sort((p, q) => p.from - q.from)) {
    const last = united.at(-1);
    if (last && r.from <= last.to) last.to = Math.max(last.to, r.to);
    else united.push({ ...r });
  }
  return united;
}

/** Ranges that are in only one of the lists. */
export function changedRanges(a: NodeRange[], b: NodeRange[]): NodeRange[] {
  const missingIn = (list: NodeRange[]) => (r: NodeRange) => !list.some((q) => q.from === r.from && q.to === r.to);
  return [...a.filter(missingIn(b)), ...b.filter(missingIn(a))];
}

/**
 * How free the road is of the ground, per node: 0 on solid ground and at the ends of a bridge,
 * 1 on the bridge beyond the abutments.
 */
export function bridgeShares(bridges: NodeRange[], road: Pick<RoadLine, 'nodeCount' | 'stepM'>, abutmentM: number): Float32Array {
  const shares = new Float32Array(road.nodeCount);
  for (const { from, to } of bridges) {
    for (let n = from; n <= to; n++) shares[n] = smoothstep(0, abutmentM, Math.min(n - from, to - n) * road.stepM);
  }
  return shares;
}

type Point3 = [number, number, number];

/** Deck, railings and piers of one bridge, relative to (x0, z0) and sea level. The road itself is not part of it. */
export function buildBridge(
  road: RoadLine,
  { from, to }: NodeRange,
  widths: ArrayLike<number>,
  origin: { x0: number; z0: number },
  groundAt: (x: number, z: number) => number,
  colors: BridgeColors,
  config: BridgeConfig,
): PatchGeometry {
  const positions: number[] = [];
  const rgb: number[] = [];
  const triangle = (color: Rgb, ...corners: Point3[]) => {
    for (const p of corners) {
      positions.push(p[0] - origin.x0, p[1], p[2] - origin.z0);
      rgb.push(...color);
    }
  };
  /** Corners counter-clockwise, seen from outside. */
  const quad = (color: Rgb, a: Point3, b: Point3, c: Point3, d: Point3) => {
    triangle(color, a, b, c);
    triangle(color, a, c, d);
  };
  /** Point beside the road: `side` meters to the right, `up` meters above it. */
  const at = (n: number, side: number, up: number, along = 0): Point3 => {
    const { tx, tz } = road.tangent(n);
    return [road.x[n]! - tz * side + tx * along, road.y[n]! + up, road.z[n]! + tx * side + tz * along];
  };
  /** Bar with a rectangular cross-section between two sections of four corners: left/right × bottom/top. */
  const bar = (color: Rgb, p: Section, q: Section, capped: boolean) => {
    quad(color, p.lt, p.rt, q.rt, q.lt);
    quad(color, p.lb, q.lb, q.rb, p.rb);
    quad(color, p.lb, p.lt, q.lt, q.lb);
    quad(color, p.rb, q.rb, q.rt, p.rt);
    if (!capped) return;
    quad(color, p.lb, p.rb, p.rt, p.lt);
    quad(color, q.lb, q.lt, q.rt, q.rb);
  };
  const section = (n: number, left: number, right: number, bottom: number, top: number, along = 0): Section => ({
    lb: at(n, left, bottom, along),
    lt: at(n, left, top, along),
    rb: at(n, right, bottom, along),
    rt: at(n, right, top, along),
  });

  const { stepM } = road;
  const { deckM, ledgeM, railHeightM } = config;
  const edge = (n: number) => widths[n]! / 2 + ledgeM;
  const railAt = (n: number) => widths[n]! / 2 + ledgeM / 2;
  const postEvery = Math.max(1, Math.round(config.railPostM / stepM));
  for (let n = from; n <= to; n++) {
    if (n < to) {
      // Just below the road surface, which lies on top.
      const deck = (k: number) => section(k, -edge(k), edge(k), -deckM, -0.04);
      bar(colors.deck, deck(n), deck(n + 1), true);
      for (const side of [-1, 1]) {
        const rail = (k: number) => section(k, side * railAt(k) - 0.08, side * railAt(k) + 0.08, railHeightM - 0.16, railHeightM);
        bar(colors.rail, rail(n), rail(n + 1), true);
      }
    }
    if ((n - from) % postEvery === 0 || n === to) {
      for (const side of [-1, 1]) {
        const post = (along: number) => section(n, side * railAt(n) - 0.06, side * railAt(n) + 0.06, -0.04, railHeightM - 0.16, along);
        bar(colors.rail, post(-0.06), post(0.06), true);
      }
    }
  }

  const spans = Math.max(1, Math.round(((to - from) * stepM) / config.pierSpacingM));
  for (let k = 1; k < spans; k++) {
    const n = Math.round(from + ((to - from) * k) / spans);
    const [x, y, z] = at(n, 0, 0);
    const ground = groundAt(x, z);
    if (y - ground < config.pierMinHeightM || crossesRoad(road, n)) continue;
    const half = edge(n) * 0.6;
    const pier = (along: number) => section(n, -half, half, ground - y - 2, -deckM, along);
    bar(colors.pier, pier(-0.7), pier(0.7), true);
  }
  return { positions: new Float32Array(positions), colors: new Float32Array(rgb) };
}

interface Section {
  lb: Point3;
  lt: Point3;
  rb: Point3;
  rt: Point3;
}

/** Whether another part of the route passes below, where a pier would stand on the road. */
function crossesRoad(road: RoadLine, node: number): boolean {
  for (let n = 0; n < road.nodeCount; n++) {
    if (road.y[node]! - road.y[n]! > 3 && Math.hypot(road.x[n]! - road.x[node]!, road.z[n]! - road.z[node]!) < 6) return true;
  }
  return false;
}
