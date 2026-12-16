import type { LatLon } from '../route/geo';
import { positionOnRoute, type Route, type RouteDirection } from '../route/route';

export interface SegmentMatchConfig {
  /** Segment start and end must lie within this distance of the route. */
  matchStartToleranceM: number;
  /** The segment line is checked every this many meters. */
  matchSampleM: number;
  /** Every checked point must lie within this distance of the matched route stretch. */
  matchCorridorM: number;
  /** The matched stretch may differ from the segment's length by this fraction. */
  matchLengthTolerance: number;
}

export interface MatchableSegment {
  id: number;
  distanceM: number;
  polyline: LatLon[] | null;
}

/**
 * A segment on the route. Distances are measured from the route's first point. Forward:
 * `startDistM < endDistM`, except on loops where the segment crosses the start/finish
 * (`wraps`). Reverse (out-and-back return): `startDistM > endDistM`.
 */
export interface SegmentOnRoute {
  segmentId: number;
  startDistM: number;
  endDistM: number;
  direction: RouteDirection;
  wraps: boolean;
}

interface Xy {
  x: number;
  y: number;
}

/** Finds where Strava segments run along the route (SPEC §9 milestone 11). */
export function matchSegments(route: Route, segments: MatchableSegment[], config: SegmentMatchConfig): SegmentOnRoute[] {
  const projector = localProjector(route.points);
  const routeXy = route.points.map(projector);
  const bounds = boxOf(routeXy, config.matchCorridorM);
  const matches: SegmentOnRoute[] = [];

  for (const segment of segments) {
    const line = segment.polyline;
    if (!line || line.length < 2) continue;
    const segXy = line.map(projector);
    if (!segXy.every((p) => inBox(p, bounds))) continue;

    const starts = passes(route, routeXy, segXy[0]!, config.matchStartToleranceM);
    const ends = passes(route, routeXy, segXy.at(-1)!, config.matchStartToleranceM);
    const samples = resample(segXy, config.matchSampleM);
    const found: SegmentOnRoute[] = [];

    for (const s of starts) {
      for (const e of ends) {
        for (const candidate of candidates(route, segment.id, s, e)) {
          const length = stretchLength(route, candidate);
          if (Math.abs(length - segment.distanceM) > config.matchLengthTolerance * segment.distanceM) continue;
          if (!samples.every((p) => nearStretch(route, routeXy, p, candidate, config.matchCorridorM))) continue;
          // Nearby start/end projections of the same pass produce the same match.
          if (found.some((f) => f.direction === candidate.direction && Math.abs(f.startDistM - candidate.startDistM) < config.matchStartToleranceM)) continue;
          found.push(candidate);
        }
      }
    }
    matches.push(...found);
  }
  return matches.sort((a, b) => Math.min(a.startDistM, a.endDistM) - Math.min(b.startDistM, b.endDistM));
}

/** The ways a start at `s` and an end at `e` can form a ridden stretch. */
function candidates(route: Route, segmentId: number, s: number, e: number): SegmentOnRoute[] {
  if (route.isLoop) {
    // Loops are ridden forward only; a segment may cross the start/finish point.
    return s === e ? [] : [{ segmentId, startDistM: s, endDistM: e, direction: 'forward', wraps: e < s }];
  }
  if (s < e) return [{ segmentId, startDistM: s, endDistM: e, direction: 'forward', wraps: false }];
  if (s > e) return [{ segmentId, startDistM: s, endDistM: e, direction: 'reverse', wraps: false }];
  return [];
}

function stretchLength(route: Route, m: SegmentOnRoute): number {
  if (m.wraps) return route.totalDistanceM - m.startDistM + m.endDistM;
  return Math.abs(m.endDistM - m.startDistM);
}

/** Route distances where the route passes `p` within `tolerance`: the closest point of each pass. */
function passes(route: Route, routeXy: Xy[], p: Xy, tolerance: number): number[] {
  const result: number[] = [];
  let best: { d: number; dist: number } | null = null;
  for (let i = 0; i < routeXy.length - 1; i++) {
    const { d, t } = toSegment(p, routeXy[i]!, routeXy[i + 1]!);
    if (d <= tolerance) {
      const a = route.points[i]!.distanceM;
      const dist = a + (route.points[i + 1]!.distanceM - a) * t;
      if (!best || d < best.d) best = { d, dist };
    } else if (best) {
      result.push(best.dist);
      best = null;
    }
  }
  if (best) result.push(best.dist);
  return result;
}

/** Whether `p` lies within `corridor` of the route between the match's start and end. */
function nearStretch(route: Route, routeXy: Xy[], p: Xy, m: SegmentOnRoute, corridor: number): boolean {
  for (const [from, to] of matchRanges(route, m)) {
    const first = Math.max(0, indexAt(route, from - corridor));
    const last = Math.min(routeXy.length - 2, indexAt(route, to + corridor));
    for (let i = first; i <= last; i++) {
      if (toSegment(p, routeXy[i]!, routeXy[i + 1]!).d <= corridor) return true;
    }
  }
  return false;
}

/** Index of the route point at or before `distanceM` (points are evenly spaced). */
function indexAt(route: Route, distanceM: number): number {
  return Math.floor(Math.max(0, distanceM) / route.spacingM);
}

function toSegment(p: Xy, a: Xy, b: Xy): { d: number; t: number } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return { d: Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t)), t };
}

/** Points along the line every `spacing` meters, including both ends. */
function resample(line: Xy[], spacing: number): Xy[] {
  const out: Xy[] = [line[0]!];
  let carry = 0;
  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i]!;
    const b = line[i + 1]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    let at = spacing - carry;
    while (at < len) {
      out.push({ x: a.x + ((b.x - a.x) * at) / len, y: a.y + ((b.y - a.y) * at) / len });
      at += spacing;
    }
    carry = len - (at - spacing);
  }
  out.push(line.at(-1)!);
  return out;
}

/** Equirectangular projection to meters around the points' mean latitude; fine at route scale. */
function localProjector(points: LatLon[]): (p: LatLon) => Xy {
  const lat0 = points.reduce((sum, p) => sum + p.lat, 0) / Math.max(1, points.length);
  const kx = 111_320 * Math.cos((lat0 * Math.PI) / 180);
  const ky = 110_574;
  return (p) => ({ x: p.lon * kx, y: p.lat * ky });
}

function boxOf(points: Xy[], margin: number): [number, number, number, number] {
  let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of points) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  return [minX - margin, minY - margin, maxX + margin, maxY + margin];
}

const inBox = (p: Xy, [minX, minY, maxX, maxY]: [number, number, number, number]) => p.x >= minX && p.x <= maxX && p.y >= minY && p.y <= maxY;

/**
 * The route stretch a match covers, as [from, to] distance ranges in increasing order
 * (two ranges when it wraps across the start of a loop).
 */
export function matchRanges(route: Route, m: SegmentOnRoute): [number, number][] {
  if (m.wraps) {
    return [
      [m.startDistM, route.totalDistanceM],
      [0, m.endDistM],
    ];
  }
  return [[Math.min(m.startDistM, m.endDistM), Math.max(m.startDistM, m.endDistM)]];
}

/** Route geometry of a match in riding order, for drawing it on the map. */
export function matchLine(route: Route, m: SegmentOnRoute): LatLon[] {
  const pts: LatLon[] = [];
  for (const [from, to] of matchRanges(route, m)) {
    pts.push(positionOnRoute(route, from));
    for (const p of route.points) if (p.distanceM > from && p.distanceM < to) pts.push(p);
    pts.push(positionOnRoute(route, to));
  }
  return m.direction === 'reverse' ? pts.reverse() : pts;
}
