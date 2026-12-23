import { isInSquare, type MapRoad, type Square } from './landscape';
import type { RoadKind } from './mapTile';
import type { RoadLine } from './roadLine';

export interface RoadMatchConfig {
  /** The route is compared with the map every so often. */
  sampleM: number;
  /** Roads further away than this are not considered. */
  corridorM: number;
  /** Typical distance between a GPS track and the road on the map. */
  sigmaM: number;
  /** Cost of a road at a right angle to the route; one at `sigmaM` distance costs 0.5. */
  turnCost: number;
  /** Cost of assuming the road is missing on the map. */
  noRoadCost: number;
  /** Cost of changing to another kind of road, so the match doesn't jump at junctions. */
  switchCost: number;
}

export interface RoadLookConfig {
  widthM: Record<RoadKind, number>;
  /** A change of width is spread over this distance. */
  widthBlendM: number;
  match: RoadMatchConfig;
}

export interface RoadMatch {
  /** Kind of road at every node. */
  kinds: RoadKind[];
  /** 1 at every node on a bridge. */
  onBridge: Uint8Array;
}

/** The last state means "no road on the map". */
const STATES: readonly (RoadKind | null)[] = ['main', 'minor', 'gravel', null];

/** What stands in where the map has no road, or is not loaded. */
const DEFAULT_KIND: RoadKind = 'main';

/**
 * Kind of road at every node of the route inside the square, from the roads on the map; the
 * default elsewhere. Also finds the bridges. A GPX route doesn't know its roads, so this picks the sequence of kinds that
 * best fits by distance and direction with few changes (Viterbi). Which of several roads of the
 * same kind it is makes no difference to the picture, so they don't compete.
 */
export function matchRoad(road: RoadLine, roads: MapRoad[], area: Square, config: RoadMatchConfig): RoadMatch {
  const kinds = new Array<RoadKind>(road.nodeCount).fill(DEFAULT_KIND);
  const onBridge = new Uint8Array(road.nodeCount);
  if (roads.length === 0) return { kinds, onBridge };
  const index = new SegmentIndex(roads, config.corridorM);
  const step = Math.max(1, Math.round(config.sampleM / road.stepM));
  for (let first = 0; first < road.nodeCount; first++) {
    if (!isInSquare(area, road.x[first]!, road.z[first]!)) continue;
    let end = first;
    while (end < road.nodeCount && isInSquare(area, road.x[end]!, road.z[end]!)) end++;
    const costs: number[][] = [];
    for (let n = first; n < end; n += step) costs.push(costsAt(road, n, index, config).kinds);
    const best = cheapestPath(costs, config.switchCost);
    for (let n = first; n < end; n++) kinds[n] = STATES[best[Math.min(best.length - 1, Math.round((n - first) / step))]!] ?? DEFAULT_KIND;
    // Bridges are often too short to be worth a change of kind, so each node looks for itself.
    for (let n = first; n < end; n++) {
      const { bridge, ground } = costsAt(road, n, index, config);
      if (bridge < ground && bridge < config.noRoadCost) onBridge[n] = 1;
    }
    first = end;
  }
  return { kinds, onBridge };
}

/** Width of the drawn road at every node, without steps where the kind changes. */
export function roadWidths(kinds: RoadKind[], road: Pick<RoadLine, 'stepM'>, config: Pick<RoadLookConfig, 'widthM' | 'widthBlendM'>): Float32Array {
  const reach = Math.max(0, Math.round(config.widthBlendM / road.stepM / 2));
  return Float32Array.from(kinds, (_, n) => {
    let sum = 0;
    for (let k = n - reach; k <= n + reach; k++) sum += config.widthM[kinds[Math.min(kinds.length - 1, Math.max(0, k))]!];
    return sum / (2 * reach + 1);
  });
}

function costsAt(road: RoadLine, node: number, index: SegmentIndex, config: RoadMatchConfig): { kinds: number[]; bridge: number; ground: number } {
  const [x, z] = [road.x[node]!, road.z[node]!];
  const { tx, tz } = road.tangent(node);
  let [bridge, ground] = [Infinity, Infinity];
  const kinds = STATES.map((state) => (state === null ? config.noRoadCost : Infinity));
  for (const s of index.near(x, z)) {
    const [dx, dz] = [s.bx - s.ax, s.bz - s.az];
    const length2 = dx * dx + dz * dz;
    if (length2 === 0) continue;
    const t = Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / length2));
    const distance = Math.hypot(x - s.ax - t * dx, z - s.az - t * dz);
    if (distance > config.corridorM) continue;
    // Squared sine of the angle between them: the same for both directions of travel.
    const across = (tx * dz - tz * dx) ** 2 / length2;
    const cost = (distance / config.sigmaM) ** 2 / 2 + config.turnCost * across;
    kinds[s.state] = Math.min(kinds[s.state]!, cost);
    if (s.bridge) bridge = Math.min(bridge, cost);
    else ground = Math.min(ground, cost);
  }
  return { kinds, bridge, ground };
}

/** State per sample with the lowest total cost. */
function cheapestPath(costs: number[][], switchCost: number): number[] {
  let totals = costs[0]!;
  const cameFrom: number[][] = [];
  for (const cost of costs.slice(1)) {
    const cheapest = totals.indexOf(Math.min(...totals));
    const from = totals.map((total, state) => (total <= totals[cheapest]! + switchCost ? state : cheapest));
    totals = cost.map((c, state) => c + totals[from[state]!]! + (from[state] === state ? 0 : switchCost));
    cameFrom.push(from);
  }
  const path = [totals.indexOf(Math.min(...totals))];
  for (const from of cameFrom.reverse()) path.push(from[path.at(-1)!]!);
  return path.reverse();
}

interface Segment {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  /** Index into `STATES`. */
  state: number;
  bridge: boolean;
}

/** Road segments by square cell; a cell lists every segment that may be within reach of a point in it. */
class SegmentIndex {
  private readonly cells = new Map<string, Segment[]>();
  private readonly cellM: number;

  constructor(roads: MapRoad[], reachM: number) {
    this.cellM = 4 * reachM;
    const cell = (v: number) => Math.floor(v / this.cellM);
    for (const { kind, line, bridge } of roads) {
      const state = STATES.indexOf(kind);
      for (let i = 1; i < line.length; i++) {
        const [a, b] = [line[i - 1]!, line[i]!];
        const segment: Segment = { ax: a.x, az: a.z, bx: b.x, bz: b.z, state, bridge };
        for (let u = cell(Math.min(a.x, b.x) - reachM); u <= cell(Math.max(a.x, b.x) + reachM); u++) {
          for (let v = cell(Math.min(a.z, b.z) - reachM); v <= cell(Math.max(a.z, b.z) + reachM); v++) {
            const known = this.cells.get(`${u},${v}`);
            if (known) known.push(segment);
            else this.cells.set(`${u},${v}`, [segment]);
          }
        }
      }
    }
  }

  near(x: number, z: number): Segment[] {
    return this.cells.get(`${Math.floor(x / this.cellM)},${Math.floor(z / this.cellM)}`) ?? [];
  }
}
