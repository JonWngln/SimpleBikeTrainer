import { bearingDeg, haversineM, lerpLatLon, type LatLon } from './geo';
import type { GpxPoint, GpxTrack } from './gpx';

export interface RouteConfig {
  /** Distance between resampled route points. */
  resampleSpacingM: number;
  /** Width of the centered moving average applied to GPX elevation. */
  elevationSmoothingWindowM: number;
  /** Grades are clamped to ±this value (GPX elevation noise produces absurd spikes). */
  maxGradePct: number;
  /** If start and end are closer than this, the route is a loop and wraps seamlessly. */
  loopThresholdM: number;
  /** Heading is the bearing to the point this far ahead, which smooths out GPS jitter. */
  headingLookaheadM: number;
  /** Consecutive GPX points closer than this are merged. */
  minPointSpacingM: number;
}

export interface RoutePoint extends LatLon {
  /** Distance from the start of the route. */
  distanceM: number;
  /** Smoothed elevation. */
  elevationM: number;
  /** Clamped grade of the segment from this point to the next, in percent. */
  gradePct: number;
}

export interface Route {
  name: string;
  /** Resampled at `spacingM` (last segment may be shorter). */
  points: RoutePoint[];
  spacingM: number;
  totalDistanceM: number;
  elevationGainM: number;
  /** true: start and end meet, riding wraps seamlessly. false: at each end the rider turns around and rides back (SPEC §3). */
  isLoop: boolean;
  headingLookaheadM: number;
}

/** Direction of travel along the route's point order. Loops are always ridden forward. */
export type RouteDirection = 'forward' | 'reverse';

export interface RoutePosition extends LatLon {
  /** Distance from the route's first point (independent of the direction of travel). */
  distanceM: number;
  elevationM: number;
  /** Grade in the direction of travel. */
  gradePct: number;
  /** Bearing in the direction of travel. */
  headingDeg: number;
  direction: RouteDirection;
}

export class RouteError extends Error {
  override name = 'RouteError';
}

export function buildRoute(track: GpxTrack, config: RouteConfig, fallbackName = 'Unnamed route'): Route {
  const deduped = dedupe(track.points, config.minPointSpacingM);
  if (deduped.length < 2) throw new RouteError('Route needs at least 2 distinct points');

  const first = deduped[0]!;
  const last = deduped.at(-1)!;
  const isLoop = haversineM(first, last) <= config.loopThresholdM;
  if (isLoop && haversineM(first, last) >= config.minPointSpacingM) deduped.push({ ...first });

  const elevations = fillElevations(deduped);
  const cumulative = cumulativeDistances(deduped);
  const totalDistanceM = cumulative.at(-1)!;
  if (totalDistanceM <= 0) throw new RouteError('Route has zero length');

  const resampled = resample(deduped, elevations, cumulative, config.resampleSpacingM);
  const smoothed = smooth(
    resampled.map((p) => p.elevationM),
    Math.max(0, Math.round(config.elevationSmoothingWindowM / config.resampleSpacingM / 2)),
    isLoop,
  );

  const points: RoutePoint[] = resampled.map((p, i) => ({ ...p, elevationM: smoothed[i]!, gradePct: 0 }));
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    const run = b.distanceM - a.distanceM;
    const grade = run > 0 ? ((b.elevationM - a.elevationM) / run) * 100 : 0;
    a.gradePct = clamp(grade, -config.maxGradePct, config.maxGradePct);
  }
  const lastPoint = points.at(-1)!;
  lastPoint.gradePct = isLoop ? points[0]!.gradePct : (points.at(-2)?.gradePct ?? 0);

  let elevationGainM = 0;
  for (let i = 1; i < points.length; i++) {
    elevationGainM += Math.max(0, points[i]!.elevationM - points[i - 1]!.elevationM);
  }

  return {
    name: track.name ?? fallbackName,
    points,
    spacingM: config.resampleSpacingM,
    totalDistanceM,
    elevationGainM,
    isLoop,
    headingLookaheadM: config.headingLookaheadM,
  };
}

/**
 * Position at `distanceM` from the route's first point, travelling in `direction`.
 * The distance is clamped to the route length.
 */
export function positionOnRoute(route: Route, distanceM: number, direction: RouteDirection = 'forward'): RoutePosition {
  const total = route.totalDistanceM;
  const d = clamp(distanceM, 0, total);
  const here = interpolate(route, d);
  const sign = direction === 'forward' ? 1 : -1;

  let fromDistance = d;
  let toDistance = d + sign * route.headingLookaheadM;
  if (toDistance > total || toDistance < 0) {
    if (route.isLoop) {
      toDistance = ((toDistance % total) + total) % total;
    } else {
      // Near the end we're heading for: measure from behind instead of looking ahead.
      fromDistance = clamp(d - sign * route.headingLookaheadM, 0, total);
      toDistance = d;
    }
  }
  const headingDeg = bearingDeg(interpolate(route, fromDistance), interpolate(route, toDistance));

  // Segment grades are stored forward. Riding backwards, the segment we're on is the one
  // ending at d (hence the tiny offset at exact point boundaries), with its sign flipped.
  const gradePct = direction === 'forward' ? here.gradePct : -interpolate(route, Math.max(0, d - 1e-6)).gradePct || 0;

  return { ...here, gradePct, distanceM: d, headingDeg, direction };
}

/** Smoothed elevation at `distanceM` from the route's first point (clamped to the route). */
export function elevationAt(route: Route, distanceM: number): number {
  return interpolate(route, clamp(distanceM, 0, route.totalDistanceM)).elevationM;
}

// --- helpers ---------------------------------------------------------------------

function interpolate(route: Route, d: number): Omit<RoutePosition, 'headingDeg' | 'distanceM' | 'direction'> {
  const { points, spacingM } = route;
  let i = Math.min(Math.floor(d / spacingM), points.length - 2);
  // Guard against float edge cases around segment boundaries.
  while (i > 0 && points[i]!.distanceM > d) i--;
  while (i < points.length - 2 && points[i + 1]!.distanceM < d) i++;
  const a = points[i]!;
  const b = points[i + 1]!;
  const span = b.distanceM - a.distanceM;
  const t = span > 0 ? clamp((d - a.distanceM) / span, 0, 1) : 0;
  return {
    ...lerpLatLon(a, b, t),
    elevationM: a.elevationM + (b.elevationM - a.elevationM) * t,
    gradePct: a.gradePct,
  };
}

function dedupe(points: GpxPoint[], minSpacingM: number): GpxPoint[] {
  const result: GpxPoint[] = [];
  for (const p of points) {
    const prev = result.at(-1);
    if (prev === undefined || haversineM(prev, p) >= minSpacingM) result.push(p);
  }
  return result;
}

function cumulativeDistances(points: LatLon[]): number[] {
  const result = [0];
  for (let i = 1; i < points.length; i++) result.push(result[i - 1]! + haversineM(points[i - 1]!, points[i]!));
  return result;
}

/** Fills missing elevations by linear interpolation along distance; all missing → 0. */
function fillElevations(points: GpxPoint[]): number[] {
  const cumulative = cumulativeDistances(points);
  const n = points.length;
  const prevKnown: (number | undefined)[] = new Array(n);
  const nextKnown: (number | undefined)[] = new Array(n);
  let last: number | undefined;
  for (let i = 0; i < n; i++) {
    if (points[i]!.ele !== null) last = i;
    prevKnown[i] = last;
  }
  last = undefined;
  for (let i = n - 1; i >= 0; i--) {
    if (points[i]!.ele !== null) last = i;
    nextKnown[i] = last;
  }
  if (prevKnown[n - 1] === undefined) return points.map(() => 0);

  return points.map((p, i) => {
    if (p.ele !== null) return p.ele;
    const prevIdx = prevKnown[i];
    const nextIdx = nextKnown[i];
    if (prevIdx === undefined) return points[nextIdx!]!.ele!;
    if (nextIdx === undefined) return points[prevIdx]!.ele!;
    const t = (cumulative[i]! - cumulative[prevIdx]!) / (cumulative[nextIdx]! - cumulative[prevIdx]!);
    return points[prevIdx]!.ele! + (points[nextIdx]!.ele! - points[prevIdx]!.ele!) * t;
  });
}

interface Sample extends LatLon {
  distanceM: number;
  elevationM: number;
}

function resample(points: LatLon[], elevations: number[], cumulative: number[], spacingM: number): Sample[] {
  const total = cumulative.at(-1)!;
  const result: Sample[] = [];
  let seg = 0;
  const at = (d: number): Sample => {
    while (seg < points.length - 2 && cumulative[seg + 1]! < d) seg++;
    const span = cumulative[seg + 1]! - cumulative[seg]!;
    const t = span > 0 ? clamp((d - cumulative[seg]!) / span, 0, 1) : 0;
    const e0 = elevations[seg]!;
    const e1 = elevations[seg + 1]!;
    return { ...lerpLatLon(points[seg]!, points[seg + 1]!, t), distanceM: d, elevationM: e0 + (e1 - e0) * t };
  };
  for (let i = 0; i * spacingM < total; i++) result.push(at(i * spacingM));
  // End exactly at the route end. A tiny final segment would produce absurd grades,
  // so if the last sample is very close to the end, move it there instead.
  if (result.length > 1 && total - result.at(-1)!.distanceM < spacingM * 0.25) result.pop();
  result.push(at(total));
  return result;
}

/** Centered moving average with `half` neighbours on each side; wraps around for loops. */
function smooth(values: number[], half: number, wrap: boolean): number[] {
  if (half === 0) return [...values];
  const n = values.length;
  // For loops the last point duplicates the first; average over the n-1 unique points.
  const unique = wrap ? n - 1 : n;
  return values.map((_, i) => {
    if (wrap && i === n - 1) return Number.NaN; // filled below
    let sum = 0;
    let count = 0;
    for (let k = -half; k <= half; k++) {
      let j = i + k;
      if (wrap) j = ((j % unique) + unique) % unique;
      else if (j < 0 || j >= n) continue;
      sum += values[j]!;
      count++;
    }
    return sum / count;
  }).map((v, i, arr) => (Number.isNaN(v) ? arr[0]! : v));
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
