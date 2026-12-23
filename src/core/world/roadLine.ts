import type { Route } from '../route/route';
import { LocalProjection } from './projection';

export interface RoadLineConfig {
  /** Approximate distance between nodes of the visual centreline. */
  stepM: number;
  /** Taubin smoothing of the track: takes out GPS jitter without shrinking the bends. */
  smoothingPasses: number;
  smoothingLambda: number;
  smoothingMu: number;
}

export interface RoadPoint {
  x: number;
  y: number;
  z: number;
  /** Unit tangent on the ground, in the route's forward direction. */
  tx: number;
  tz: number;
}

/**
 * Centreline of the visible road. It is only for drawing: smoothed sideways, but still
 * addressed by the route's own distance and at the route's own elevation, so it never
 * disagrees with the ride engine about where the rider is or how high.
 */
export class RoadLine {
  readonly projection: LocalProjection;
  readonly totalM: number;
  readonly isLoop: boolean;
  /** Exact node spacing. */
  readonly stepM: number;
  readonly x: Float64Array;
  /** Height of the drawn road. */
  readonly y: Float64Array;
  readonly z: Float64Array;

  constructor(route: Route, config: RoadLineConfig) {
    this.projection = new LocalProjection(route.points[0]!);
    this.totalM = route.totalDistanceM;
    this.isLoop = route.isLoop;
    const ground = route.points.map((p) => this.projection.toGround(p));
    const xs = taubin(ground.map((p) => p.x), config, route.isLoop);
    const zs = taubin(ground.map((p) => p.z), config, route.isLoop);
    const ys = route.points.map((p) => p.elevationM);

    const segments = Math.max(1, Math.round(this.totalM / config.stepM));
    this.stepM = this.totalM / segments;
    this.x = new Float64Array(segments + 1);
    this.y = new Float64Array(segments + 1);
    this.z = new Float64Array(segments + 1);
    let i = 0;
    for (let n = 0; n <= segments; n++) {
      const d = n * this.stepM;
      while (i < route.points.length - 2 && route.points[i + 1]!.distanceM < d) i++;
      const a = route.points[i]!.distanceM;
      const t = Math.min(1, (d - a) / (route.points[i + 1]!.distanceM - a));
      this.x[n] = spline(xs, i, t, route.isLoop);
      this.y[n] = spline(ys, i, t, route.isLoop);
      this.z[n] = spline(zs, i, t, route.isLoop);
    }
  }

  /** The same road, but straight from one end of each bridge to the other. */
  withBridges(bridges: { from: number; to: number }[]): RoadLine {
    const y = this.y.slice();
    for (const { from, to } of bridges) {
      for (let n = from + 1; n < to; n++) y[n] = this.y[from]! + ((this.y[to]! - this.y[from]!) * (n - from)) / (to - from);
    }
    return Object.assign(Object.create(RoadLine.prototype) as RoadLine, this, { y });
  }

  get nodeCount(): number {
    return this.x.length;
  }

  /** The road at `distanceM` from the route's first point (wraps on loops, else clamped). */
  at(distanceM: number): RoadPoint {
    const last = this.nodeCount - 1;
    const d = this.isLoop ? mod(distanceM, this.totalM) : Math.min(this.totalM, Math.max(0, distanceM));
    const i = Math.min(last - 1, Math.floor(d / this.stepM));
    const t = d / this.stepM - i;
    const a = this.tangent(i);
    const b = this.tangent(i + 1);
    const tx = a.tx + (b.tx - a.tx) * t;
    const tz = a.tz + (b.tz - a.tz) * t;
    const length = Math.hypot(tx, tz) || 1;
    return {
      x: this.x[i]! + (this.x[i + 1]! - this.x[i]!) * t,
      y: this.y[i]! + (this.y[i + 1]! - this.y[i]!) * t,
      z: this.z[i]! + (this.z[i + 1]! - this.z[i]!) * t,
      tx: tx / length,
      tz: tz / length,
    };
  }

  /** Unit tangent at a node, from its two neighbours. */
  tangent(node: number): { tx: number; tz: number } {
    const last = this.nodeCount - 1;
    let before = node - 1;
    let after = node + 1;
    // On a loop the first and last node are the same place.
    if (before < 0) before = this.isLoop ? last - 1 : 0;
    if (after > last) after = this.isLoop ? 1 : last;
    const dx = this.x[after]! - this.x[before]!;
    const dz = this.z[after]! - this.z[before]!;
    const length = Math.hypot(dx, dz) || 1;
    return { tx: dx / length, tz: dz / length };
  }
}

export function mod(value: number, period: number): number {
  return ((value % period) + period) % period;
}

function taubin(values: number[], config: RoadLineConfig, loop: boolean): number[] {
  let current = values;
  for (let pass = 0; pass < config.smoothingPasses; pass++) {
    current = relax(relax(current, config.smoothingLambda, loop), config.smoothingMu, loop);
  }
  return current;
}

/** Moves every value towards (or, with a negative factor, away from) the mean of its neighbours. */
function relax(values: number[], factor: number, loop: boolean): number[] {
  const n = values.length;
  if (n < 3) return values;
  return values.map((v, i) => {
    if (!loop && (i === 0 || i === n - 1)) return v;
    const before = i === 0 ? values[n - 2]! : values[i - 1]!;
    const after = i === n - 1 ? values[1]! : values[i + 1]!;
    return v + factor * ((before + after) / 2 - v);
  });
}

/** Catmull-Rom between values[i] and values[i + 1]. */
function spline(values: number[], i: number, t: number, loop: boolean): number {
  const n = values.length;
  const p1 = values[i]!;
  const p2 = values[i + 1]!;
  const p0 = i > 0 ? values[i - 1]! : loop ? values[n - 2]! : 2 * p1 - p2;
  const p3 = i + 2 < n ? values[i + 2]! : loop ? values[1]! : 2 * p2 - p1;
  return p1 + 0.5 * t * (p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0)));
}
