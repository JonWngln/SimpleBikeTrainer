import { describe, expect, it } from 'vitest';
import type { LatLon } from '../route/geo';
import { buildRoute, type RouteConfig } from '../route/route';
import { syntheticLoop } from '../route/synthetic';
import { Emitter } from '../util/emitter';
import type { Route } from '../route/route';
import type { StoredSegment } from '../storage/db';
import { matchLine, matchSegments, type SegmentMatchConfig } from './segmentMatch';
import { SegmentsOnRoute } from './segmentsOnRoute';
import type { SegmentSync } from './segmentSync';

const routeConfig: RouteConfig = { resampleSpacingM: 10, elevationSmoothingWindowM: 100, maxGradePct: 20, loopThresholdM: 50, headingLookaheadM: 40, minPointSpacingM: 0.5 };
const config: SegmentMatchConfig = { matchStartToleranceM: 30, matchSampleM: 20, matchCorridorM: 30, matchLengthTolerance: 0.1 };

const M_PER_DEG_LAT = 111_195;
const mPerDegLon = (lat: number) => M_PER_DEG_LAT * Math.cos((lat * Math.PI) / 180);

/** Point `northM` north and `eastM` east of 48°N 11°E. */
const at = (northM: number, eastM = 0): LatLon => ({ lat: 48 + northM / M_PER_DEG_LAT, lon: 11 + eastM / mPerDegLon(48) });

/** Straight line north from `fromM` to `toM`, a point every 25 m. */
function line(fromM: number, toM: number, eastM = 0): LatLon[] {
  const step = toM > fromM ? 25 : -25;
  const pts: LatLon[] = [];
  for (let d = fromM; step > 0 ? d < toM : d > toM; d += step) pts.push(at(d, eastM));
  pts.push(at(toM, eastM));
  return pts;
}

/** A→B route: 5 km due north. */
const straight = buildRoute({ name: 'Straight', points: line(0, 5000).map((p) => ({ ...p, ele: 500 })) }, routeConfig);

const segment = (id: number, polyline: LatLon[], distanceM: number) => ({ id, polyline, distanceM });

describe('matchSegments', () => {
  it('finds a segment ridden in route direction', () => {
    const [m, ...rest] = matchSegments(straight, [segment(1, line(1000, 2000), 1000)], config);
    expect(rest).toEqual([]);
    expect(m).toMatchObject({ segmentId: 1, direction: 'forward', wraps: false });
    expect(m!.startDistM).toBeCloseTo(1000, -1);
    expect(m!.endDistM).toBeCloseTo(2000, -1);
  });

  it('matches a segment in the opposite direction on the way back', () => {
    const [m] = matchSegments(straight, [segment(2, line(3500, 2500), 1000)], config);
    expect(m).toMatchObject({ segmentId: 2, direction: 'reverse' });
    expect(m!.startDistM).toBeCloseTo(3500, -1);
    expect(m!.endDistM).toBeCloseTo(2500, -1);
  });

  it('ignores a parallel road 60 m away', () => {
    expect(matchSegments(straight, [segment(3, line(1000, 2000, 60), 1000)], config)).toEqual([]);
  });

  it('accepts small GPS offsets within the corridor', () => {
    const wobbly = line(1000, 2000).map((p, i) => ({ ...p, lon: p.lon + ((i % 2 ? 12 : -12) / mPerDegLon(48)) }));
    expect(matchSegments(straight, [segment(4, wobbly, 1000)], config)).toHaveLength(1);
  });

  it('rejects a segment that leaves the route in between', () => {
    const detour = [...line(1000, 1400), at(1500, 200), ...line(1600, 2000)];
    expect(matchSegments(straight, [segment(5, detour, 1100)], config)).toEqual([]);
  });

  it('rejects a stretch whose length does not fit the segment', () => {
    expect(matchSegments(straight, [segment(6, line(1000, 2000), 1300)], config)).toEqual([]);
  });

  it('skips segments without a line or far away', () => {
    expect(matchSegments(straight, [{ id: 7, polyline: null, distanceM: 1000 }, segment(8, line(20_000, 21_000), 1000)], config)).toEqual([]);
  });

  it('finds a segment crossing the start of a loop, forward only', () => {
    const loop = buildRoute(
      syntheticLoop({ center: { lat: 48, lon: 11 }, radiusM: 800, pointCount: 360, hills: 0, hillHeightM: 0, baseElevationM: 400 }, 'Loop'),
      routeConfig,
    );
    // The loop starts at angle 0 and runs in increasing angle; take -20°..+20° along the circle.
    const arc = (fromDeg: number, toDeg: number) => {
      const pts: LatLon[] = [];
      const dir = toDeg > fromDeg ? 1 : -1;
      for (let a = fromDeg; dir > 0 ? a <= toDeg : a >= toDeg; a += dir) {
        const pIndex = Math.round((((a % 360) + 360) % 360) / 360 * (loop.points.length - 1));
        pts.push(loop.points[pIndex]!);
      }
      return pts;
    };
    const arcLength = (40 / 360) * loop.totalDistanceM;
    const [m, ...rest] = matchSegments(loop, [segment(9, arc(-20, 20), arcLength)], config);
    expect(rest).toEqual([]);
    expect(m).toMatchObject({ direction: 'forward', wraps: true });
    expect(m!.startDistM).toBeGreaterThan(loop.totalDistanceM * 0.9);
    expect(m!.endDistM).toBeLessThan(loop.totalDistanceM * 0.1);

    // Against the direction of travel: a loop is never ridden that way.
    expect(matchSegments(loop, [segment(10, arc(20, -20), arcLength)], config)).toEqual([]);
  });
});

describe('matchLine', () => {
  it('follows the route in riding order', () => {
    const [m] = matchSegments(straight, [segment(2, line(3500, 2500), 1000)], config);
    const pts = matchLine(straight, m!);
    expect(pts[0]!.lat).toBeGreaterThan(pts.at(-1)!.lat);
    expect(pts.length).toBeGreaterThan(90);
  });
});

describe('SegmentsOnRoute', () => {
  it('recomputes when the route or the synced segments change', async () => {
    const stored = (id: number, polyline: LatLon[]): StoredSegment =>
      ({ id, name: `S${id}`, distanceM: 1000, polyline, starred: 1 }) as StoredSegment;
    let segments = [stored(1, line(1000, 2000))];
    const syncChanges = new Emitter<void>();
    let syncState = { loaded: true, running: false, starred: 1, complete: 1, done: 0 };
    const sync = {
      subscribe: (l: () => void) => syncChanges.on(l),
      getSnapshot: () => syncState,
      segments: async () => segments,
    } as unknown as SegmentSync;
    const routeChanges = new Emitter<void>();
    let route: Route | null = straight;
    const store = new SegmentsOnRoute(sync, { getRoute: () => route, subscribe: (l) => routeChanges.on(l) }, config);
    store.start();
    await new Promise((r) => setTimeout(r, 0));
    expect(store.getSnapshot().matches.map((m) => m.segment.name)).toEqual(['S1']);

    segments = [...segments, stored(2, line(4000, 3000))];
    syncState = { ...syncState, starred: 2, complete: 2, done: 3 };
    syncChanges.emit();
    await new Promise((r) => setTimeout(r, 0));
    expect(store.getSnapshot().matches.map((m) => m.segment.name)).toEqual(['S1', 'S2']);

    route = null;
    routeChanges.emit();
    expect(store.getSnapshot()).toEqual({ route: null, matches: [] });
  });
});
