import { elevationAt, type Route, type RouteDirection } from './route';

/** Lengths of the "ahead" elevation profile (SPEC §4.1), from route.json. */
export interface ProfileWindowConfig {
  /** Stretch behind the rider. */
  profileBehindM: number;
  /** Stretch ahead of the rider. */
  profileAheadM: number;
}

/** Where on the route a point of the window is. */
export interface RoutePlace {
  /** Distance from the route's first point. */
  distanceM: number;
  direction: RouteDirection;
}

export interface ProfileWindowPoint extends RoutePlace {
  /** Distance from the rider along the direction of travel: negative behind, positive ahead. */
  offsetM: number;
  elevationM: number;
}

export interface ProfileWindow {
  fromOffsetM: number;
  toOffsetM: number;
  /**
   * Ordered by `offsetM`, at most one route spacing apart, with points exactly at the window ends,
   * at each turnaround of an out-and-back route and at the finish of a loop (twice there: at the
   * end and at the start, same offset). Between neighbours the route distance changes linearly.
   */
  points: ProfileWindowPoint[];
}

/**
 * The route place `offsetM` metres from `from` along the direction of travel (negative: behind).
 * A loop wraps past its finish into its start. An out-and-back route turns at each end, so it is
 * periodic in twice its length: going out is "forward", coming back is "reverse".
 */
export function placeAlongTravel(route: Route, from: RoutePlace, offsetM: number): RoutePlace {
  const total = route.totalDistanceM;
  if (route.isLoop) {
    const sign = from.direction === 'forward' ? 1 : -1;
    return { distanceM: mod(from.distanceM + sign * offsetM, total), direction: from.direction };
  }
  const u = mod(unfold(route, from) + offsetM, 2 * total);
  return u <= total ? { distanceM: u, direction: 'forward' } : { distanceM: 2 * total - u, direction: 'reverse' };
}

/** The elevation profile from `behindM` behind the rider to `aheadM` ahead, along the direction of travel. */
export function profileWindow(route: Route, rider: RoutePlace, behindM: number, aheadM: number): ProfileWindow {
  const total = route.totalDistanceM;
  const point = (offsetM: number, place: RoutePlace): ProfileWindowPoint => ({ offsetM, ...place, elevationM: elevationAt(route, place.distanceM) });

  // Exact points where the route distance stops changing linearly.
  const points: ProfileWindowPoint[] = [];
  if (route.isLoop) {
    const forward = rider.direction === 'forward';
    // Offset of the first finish crossing ahead of the rider, then every lap.
    const first = forward ? total - rider.distanceM : rider.distanceM;
    for (let o = first - Math.ceil((first + behindM) / total) * total; o <= aheadM; o += total) {
      if (o <= -behindM || o >= aheadM) continue;
      const before = forward ? total : 0;
      points.push(point(o, { distanceM: before, direction: rider.direction }), point(o, { distanceM: total - before, direction: rider.direction }));
    }
  } else {
    const u = unfold(route, rider);
    for (let k = Math.ceil((u - behindM) / total); k * total - u < aheadM; k++) {
      const o = k * total - u;
      if (o <= -behindM) continue;
      const atEnd = mod(k, 2) === 1;
      points.push(point(o, { distanceM: atEnd ? total : 0, direction: atEnd ? 'forward' : 'reverse' }));
    }
  }

  // The evenly spaced points, except where a turn point already is (a grid point right at the
  // finish of a loop could land on either side of the jump).
  const turns = points.map((p) => p.offsetM);
  const count = Math.ceil((aheadM + behindM) / route.spacingM);
  for (let i = 0; i <= count; i++) {
    const offsetM = i === count ? aheadM : -behindM + i * route.spacingM;
    if (turns.some((o) => Math.abs(o - offsetM) < 1e-6)) continue;
    points.push(point(offsetM, placeAlongTravel(route, rider, offsetM)));
  }

  // Stable sort keeps the loop's end-then-start pair in order.
  points.sort((a, b) => a.offsetM - b.offsetM);
  return { fromOffsetM: -behindM, toOffsetM: aheadM, points };
}

/**
 * The parts of the window that lie inside any of the route ranges ([from, to] distances from the
 * route's first point), as [fromOffset, toOffset] intervals in window order. With `direction`,
 * only the parts ridden in that direction count (a segment matched on the way back is not one on
 * the way out).
 */
export function windowRanges(
  window: ProfileWindow,
  ranges: readonly (readonly [number, number])[],
  direction?: RouteDirection,
): [number, number][] {
  const pieces: [number, number][] = [];
  const { points } = window;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const span = b.offsetM - a.offsetM;
    if (span <= 0) continue;
    if (direction !== undefined && b.distanceM !== a.distanceM && (b.distanceM > a.distanceM) !== (direction === 'forward')) continue;
    for (const [from, to] of ranges) {
      // Route distance is linear between a and b: find where it lies inside [from, to].
      const d0 = a.distanceM;
      const d1 = b.distanceM;
      const lo = Math.min(d0, d1);
      const hi = Math.max(d0, d1);
      if (hi < from || lo > to) continue;
      const toOffset = (d: number) => (d1 === d0 ? a.offsetM : a.offsetM + ((d - d0) / (d1 - d0)) * span);
      const enter = toOffset(Math.max(lo, from));
      const leave = toOffset(Math.min(hi, to));
      pieces.push(d1 === d0 ? [a.offsetM, b.offsetM] : [Math.min(enter, leave), Math.max(enter, leave)]);
    }
  }
  pieces.sort((p, q) => p[0] - q[0]);
  const merged: [number, number][] = [];
  for (const piece of pieces) {
    const last = merged.at(-1);
    if (last && piece[0] <= last[1] + 1e-6) last[1] = Math.max(last[1], piece[1]);
    else merged.push([...piece]);
  }
  return merged.filter(([from, to]) => to - from > 1e-6);
}

/** Position on an out-and-back route unfolded to [0, 2 × length): out, then back. */
function unfold(route: Route, place: RoutePlace): number {
  return place.direction === 'forward' ? place.distanceM : 2 * route.totalDistanceM - place.distanceM;
}

function mod(value: number, n: number): number {
  return ((value % n) + n) % n;
}
