import { describe, expect, it } from 'vitest';
import type { RideSnapshot, RideStatus } from '../engine/rideEngine';
import type { LatLon } from '../route/geo';
import { buildRoute, positionOnRoute, type Route, type RouteConfig, type RouteDirection } from '../route/route';
import { syntheticLoop } from '../route/synthetic';
import type { StoredSegment } from '../storage/db';
import { ManualClock } from '../time/clock';
import { Emitter } from '../util/emitter';
import { matchSegments } from './segmentMatch';
import type { SegmentsOnRouteState } from './segmentsOnRoute';
import { SegmentTracker } from './segmentTracker';

const routeConfig: RouteConfig = { resampleSpacingM: 10, elevationSmoothingWindowM: 100, maxGradePct: 20, loopThresholdM: 50, headingLookaheadM: 40, minPointSpacingM: 0.5 };
const matchConfig = { matchStartToleranceM: 30, matchSampleM: 20, matchCorridorM: 30, matchLengthTolerance: 0.1 };
const M_PER_DEG_LAT = 111_195;
const at = (northM: number): LatLon => ({ lat: 48 + northM / M_PER_DEG_LAT, lon: 11 });
const line = (from: number, to: number): LatLon[] => {
  const n = Math.round(Math.abs(to - from) / 25);
  return Array.from({ length: n + 1 }, (_, i) => at(from + ((to - from) * i) / n));
};
const straight = buildRoute({ name: 'Straight', points: line(0, 5000).map((p) => ({ ...p, ele: 500 })) }, routeConfig);

function stored(id: number, polyline: LatLon[], distanceM: number, extra: Partial<StoredSegment> = {}): StoredSegment {
  return { id, name: `S${id}`, distanceM, polyline, averageGradePct: 3, prElapsedS: 120, prWatts: 260, prDeviceWatts: true, komS: 90, starred: 1, ...extra } as StoredSegment;
}

/** Drives the tracker with scripted ride snapshots. */
function harness(route: Route, segments: StoredSegment[]) {
  const clock = new ManualClock(1_000_000);
  const engineChanges = new Emitter<void>();
  let snapshot = { status: 'idle', startedAt: null, route: null, distanceM: 0, elapsedTimeS: 0, movingTimeS: 0, powerW: 0 } as unknown as RideSnapshot;
  const engine = { subscribe: (l: () => void) => engineChanges.on(l), getSnapshot: () => snapshot };
  const byId = new Map(segments.map((s) => [s.id, s]));
  const matchState: SegmentsOnRouteState = { route, matches: matchSegments(route, segments, matchConfig).map((m) => ({ ...m, segment: byId.get(m.segmentId)! })) };
  const matches = { subscribe: () => () => undefined, getSnapshot: () => matchState };
  const tracker = new SegmentTracker(engine, matches, clock, { segmentPreviewM: 200, resultDisplayS: 10 });
  tracker.start();

  let rideM = 0;
  let routeM = 0;
  let direction: RouteDirection = 'forward';
  let elapsed = 0;
  let moving = 0;
  const emit = (status: RideStatus, powerW: number) => {
    snapshot = {
      ...snapshot,
      status,
      startedAt: 1,
      distanceM: rideM,
      elapsedTimeS: elapsed,
      movingTimeS: moving,
      powerW,
      route: { ...positionOnRoute(route, routeM, direction), lap: 1 },
    };
    engineChanges.emit();
  };
  return {
    tracker,
    clock,
    /** Rides `seconds` ticks of 1 s at `speed`, turning around at the ends of A→B routes and wrapping on loops. */
    ride(seconds: number, speed = 10, powerW = 250) {
      for (let i = 0; i < seconds; i++) {
        elapsed += 1;
        moving += 1;
        rideM += speed;
        let next = routeM + (direction === 'forward' ? speed : -speed);
        if (route.isLoop) next = ((next % route.totalDistanceM) + route.totalDistanceM) % route.totalDistanceM;
        else if (next > route.totalDistanceM) {
          next = 2 * route.totalDistanceM - next;
          direction = 'reverse';
        } else if (next < 0) {
          next = -next;
          direction = 'forward';
        }
        routeM = next;
        clock.advance(1000);
        emit('riding', powerW);
      }
    },
    pause(seconds: number) {
      for (let i = 0; i < seconds; i++) {
        elapsed += 1;
        clock.advance(1000);
        emit('paused', 0);
      }
    },
    begin(atM = 0) {
      routeM = atM;
      emit('riding', 0);
    },
    finish() {
      emit('finished', 0);
    },
  };
}

describe('SegmentTracker', () => {
  it('announces, times and reports a segment with interpolated start and finish', () => {
    // Start at 1005 m with 10 m ticks: the start (1000 m) and finish (2000 m) fall between ticks.
    const h = harness(straight, [stored(1, line(1000, 2000), 1000)]);
    h.begin(5);
    h.ride(79);
    expect(h.tracker.getSnapshot().upcoming).toBeNull();
    h.ride(1);
    expect(h.tracker.getSnapshot().upcoming).toMatchObject({ segmentId: 1, name: 'S1', komS: 90 });
    expect(h.tracker.getSnapshot().upcoming!.inM).toBeCloseTo(195, -1);

    h.ride(21);
    const [active] = h.tracker.getSnapshot().active;
    expect(active).toMatchObject({ segmentId: 1, avgPowerW: 250 });
    expect(h.tracker.getSnapshot().upcoming).toBeNull();
    // 10 m/s vs a 120 s PR over 1000 m (8.3 m/s): ahead.
    expect(active!.prGapS).toBeLessThan(0);

    h.ride(100);
    const { active: none, result, finished } = h.tracker.getSnapshot();
    expect(none).toEqual([]);
    expect(result).toMatchObject({ segmentId: 1, avgPowerW: 250 });
    expect(result!.elapsedS).toBeCloseTo(100, 0);
    expect(result!.prGapS).toBeCloseTo(-20, 0);
    expect(result!.komGapS).toBeCloseTo(10, 0);
    expect(finished).toHaveLength(1);
    expect(finished[0]).toMatchObject({ segmentId: 1, prS: 120, komS: 90 });

    h.clock.advance(10_000);
    expect(h.tracker.getSnapshot().result).toBeNull();
    expect(h.tracker.getSnapshot().finished).toHaveLength(1);
  });

  it('counts pauses in the elapsed time but not in the average power', () => {
    const h = harness(straight, [stored(1, line(1000, 2000), 1000)]);
    h.begin(0);
    h.ride(150);
    h.pause(30);
    h.ride(60);
    const [effort] = h.tracker.getSnapshot().finished;
    expect(effort!.elapsedS).toBeCloseTo(130, 0);
    expect(effort!.avgPowerW).toBeCloseTo(250, 0);
  });

  it('times a reverse segment on the way back, and one ending at the turnaround', () => {
    const h = harness(straight, [stored(1, line(4000, 5000), 1000), stored(2, line(3500, 2500), 1000)]);
    // Offset by 5 m so the turnaround at 5000 m falls inside a tick; then back down past 2500 m.
    h.begin(3005);
    h.ride(200);
    h.ride(260);
    const ids = h.tracker.getSnapshot().finished.map((e) => e.segmentId);
    expect(ids).toEqual([1, 2]);
    for (const e of h.tracker.getSnapshot().finished) expect(e.elapsedS).toBeCloseTo(100, 0);
  });

  it('times a segment across the start of a loop', () => {
    const loop = buildRoute(syntheticLoop({ center: { lat: 48, lon: 11 }, radiusM: 800, pointCount: 360, hills: 0, hillHeightM: 0, baseElevationM: 400 }, 'Loop'), routeConfig);
    const idx = (frac: number) => Math.round(frac * (loop.points.length - 1));
    const poly = [...loop.points.slice(idx(0.9)), ...loop.points.slice(1, idx(0.1) + 1)];
    const length = 0.2 * loop.totalDistanceM;
    const h = harness(loop, [stored(1, poly, length)]);
    h.begin(0.5 * loop.totalDistanceM);
    h.ride(Math.ceil((0.75 * loop.totalDistanceM) / 10));
    const [effort] = h.tracker.getSnapshot().finished;
    expect(effort!.elapsedS).toBeCloseTo(length / 10, 0);
  });

  it('drops the effort when the ride stops and forgets results on the next ride', () => {
    const h = harness(straight, [stored(1, line(1000, 2000), 1000), stored(2, line(100, 300), 200)]);
    h.begin(0);
    h.ride(150);
    expect(h.tracker.getSnapshot().active).toHaveLength(1);
    expect(h.tracker.getSnapshot().finished).toHaveLength(1);
    h.finish();
    expect(h.tracker.getSnapshot().active).toEqual([]);
    expect(h.tracker.getSnapshot().finished.map((e) => e.segmentId)).toEqual([2]);
  });
});
