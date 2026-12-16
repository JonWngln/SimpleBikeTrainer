import type { RideSnapshot } from '../engine/rideEngine';
import type { SegmentEffortResult } from '../recording/types';
import type { Route } from '../route/route';
import type { StoredSegment } from '../storage/db';
import type { Clock } from '../time/clock';
import { Emitter, type Unsubscribe } from '../util/emitter';
import type { RouteSegment, SegmentsOnRouteState } from './segmentsOnRoute';

export interface SegmentTrackerConfig {
  /** Announce a segment this far before its start. */
  segmentPreviewM: number;
  /** Show the result this long after the finish. */
  resultDisplayS: number;
}

/** What the overlay shows about a segment, independent of the live numbers. */
export interface SegmentInfo {
  segmentId: number;
  name: string;
  /** Length of the stretch on the route. */
  distanceM: number;
  averageGradePct: number;
  prS: number | null;
  prWatts: number | null;
  /** False when Strava estimated the PR power. */
  prDeviceWatts: boolean | null;
  komS: number | null;
}

export interface UpcomingSegment extends SegmentInfo {
  inM: number;
}

export interface ActiveEffort extends SegmentInfo {
  elapsedS: number;
  doneM: number;
  avgPowerW: number;
  /** Elapsed minus the PR time scaled to the distance done: > 0 behind the PR. Null without a PR. */
  prGapS: number | null;
}

export interface FinishedEffort extends SegmentInfo {
  elapsedS: number;
  avgPowerW: number;
  prGapS: number | null;
  komGapS: number | null;
}

export interface SegmentTrackerState {
  upcoming: UpcomingSegment | null;
  /** Efforts in progress, earliest start first (segments may overlap). */
  active: ActiveEffort[];
  /** Shown for `resultDisplayS` after a finish. */
  result: FinishedEffort | null;
  /** Finished efforts of the current (or last) ride. */
  finished: SegmentEffortResult[];
}

interface Effort {
  match: RouteSegment;
  info: SegmentInfo;
  startedAt: number;
  startElapsedS: number;
  startRideM: number;
  energyJ: number;
  movingS: number;
}

interface Tick {
  routeM: number;
  direction: 'forward' | 'reverse';
  rideM: number;
  elapsedS: number;
  movingS: number;
  powerW: number;
  at: number;
}

type EngineSource = { subscribe(listener: () => void): Unsubscribe; getSnapshot(): RideSnapshot };
type MatchSource = { subscribe(listener: () => void): Unsubscribe; getSnapshot(): SegmentsOnRouteState };

const EMPTY: SegmentTrackerState = { upcoming: null, active: [], result: null, finished: [] };

/**
 * Follows the rider over the Strava segments on the route (SPEC §9 milestone 12): announces the
 * next one, times efforts with start and finish interpolated between ticks, and keeps the results.
 * Times are elapsed time (pauses count, as on Strava). Turning around inside a segment or stopping
 * the ride drops the effort.
 */
export class SegmentTracker {
  private state: SegmentTrackerState = EMPTY;
  private readonly changes = new Emitter<SegmentTrackerState>();
  private efforts: Effort[] = [];
  private prev: Tick | null = null;
  private startedAt: number | null = null;
  private clearResult: Unsubscribe | null = null;

  constructor(
    private readonly engine: EngineSource,
    private readonly matches: MatchSource,
    private readonly clock: Clock,
    private readonly config: SegmentTrackerConfig,
  ) {}

  subscribe = (listener: () => void): Unsubscribe => this.changes.on(listener);

  getSnapshot = (): SegmentTrackerState => this.state;

  start(): Unsubscribe {
    const offEngine = this.engine.subscribe(() => this.update());
    const offMatches = this.matches.subscribe(() => this.update());
    return () => {
      offEngine();
      offMatches();
      this.clearResult?.();
    };
  }

  private update(): void {
    const snap = this.engine.getSnapshot();
    const { route, matches } = this.matches.getSnapshot();
    const riding = snap.status === 'riding' || snap.status === 'paused';

    if (snap.startedAt !== this.startedAt) {
      // A new ride (or the end of one): forget the previous ride's state.
      if (snap.startedAt !== null) this.reset();
      this.startedAt = snap.startedAt;
    }
    if (!riding || !snap.route || !route) {
      if (this.efforts.length > 0 || this.state.upcoming) {
        this.efforts = [];
        this.prev = null;
        this.publish({ upcoming: null, active: [] });
      }
      return;
    }

    const now: Tick = {
      routeM: snap.route.distanceM,
      direction: snap.route.direction,
      rideM: snap.distanceM,
      elapsedS: snap.elapsedTimeS,
      movingS: snap.movingTimeS,
      powerW: snap.powerW,
      at: this.clock.now(),
    };
    const prev = this.prev;
    this.prev = now;
    if (!prev) {
      this.publish({ upcoming: this.upcoming(route, matches, now), active: this.live(now) });
      return;
    }

    let result: FinishedEffort | null = null;
    const finished: SegmentEffortResult[] = [];

    // Efforts in progress: power, turnaround, finish.
    const dMoving = Math.max(0, now.movingS - prev.movingS);
    this.efforts = this.efforts.filter((e) => {
      e.energyJ += now.powerW * dMoving;
      e.movingS += dMoving;
      const done = now.rideM - e.startRideM;
      // A segment ending at the end of an A→B route finishes before the turnaround counts.
      if (done < e.info.distanceM) return now.direction === e.match.direction;
      const step = now.rideM - prev.rideM;
      const f = step > 0 ? 1 - (done - e.info.distanceM) / step : 1;
      const finishElapsed = prev.elapsedS + f * (now.elapsedS - prev.elapsedS);
      const elapsedS = finishElapsed - e.startElapsedS;
      const avgPowerW = e.movingS > 0 ? e.energyJ / e.movingS : 0;
      result = {
        ...e.info,
        elapsedS,
        avgPowerW,
        prGapS: e.info.prS === null ? null : elapsedS - e.info.prS,
        komGapS: e.info.komS === null ? null : elapsedS - e.info.komS,
      };
      finished.push({
        segmentId: e.info.segmentId,
        name: e.info.name,
        startedAt: e.startedAt,
        elapsedS,
        distanceM: e.info.distanceM,
        avgPowerW,
        prS: e.info.prS,
        komS: e.info.komS,
      });
      return false;
    });

    // New starts crossed since the last tick. After a turnaround, look from the route end on.
    const from = now.direction === prev.direction ? prev : turnaround(route, prev, now);
    for (const match of matches) {
      if (match.direction !== now.direction || this.efforts.some((e) => e.match === match)) continue;
      const offset = this.offsetAhead(route, from, match.startDistM);
      const travelled = this.travelled(route, from, now);
      if (offset === null || travelled <= 0 || offset >= travelled) continue;
      const f = offset / travelled;
      const startElapsedS = from.elapsedS + f * (now.elapsedS - from.elapsedS);
      this.efforts.push({
        match,
        info: infoOf(route, match),
        startedAt: from.at + f * (now.at - from.at),
        startElapsedS,
        startRideM: from.rideM + offset,
        energyJ: now.powerW * dMoving * (1 - f),
        movingS: dMoving * (1 - f),
      });
    }

    if (result) this.showResult(result);
    this.publish({
      upcoming: this.efforts.length > 0 ? null : this.upcoming(route, matches, now),
      active: this.live(now),
      ...(finished.length > 0 ? { finished: [...this.state.finished, ...finished] } : {}),
    });
  }

  /** Distance from `from` to `targetM` in the direction of travel; null if behind (A→B routes). */
  private offsetAhead(route: Route, from: Tick, targetM: number): number | null {
    if (from.direction === 'reverse') return from.routeM - targetM >= 0 ? from.routeM - targetM : null;
    const ahead = targetM - from.routeM;
    if (ahead >= 0) return ahead;
    return route.isLoop ? ahead + route.totalDistanceM : null;
  }

  private travelled(route: Route, prev: Tick, now: Tick): number {
    if (now.direction === 'reverse') return prev.routeM - now.routeM;
    const step = now.routeM - prev.routeM;
    // Crossing the start/finish of a loop.
    return step < 0 && route.isLoop ? step + route.totalDistanceM : step;
  }

  private upcoming(route: Route, matches: RouteSegment[], now: Tick): UpcomingSegment | null {
    let best: UpcomingSegment | null = null;
    for (const match of matches) {
      if (match.direction !== now.direction) continue;
      const inM = this.offsetAhead(route, now, match.startDistM);
      if (inM === null || inM > this.config.segmentPreviewM) continue;
      if (!best || inM < best.inM) best = { ...infoOf(route, match), inM };
    }
    return best;
  }

  private live(now: Tick): ActiveEffort[] {
    return this.efforts.map((e) => {
      const elapsedS = Math.max(0, now.elapsedS - e.startElapsedS);
      const doneM = Math.min(e.info.distanceM, Math.max(0, now.rideM - e.startRideM));
      return {
        ...e.info,
        elapsedS,
        doneM,
        avgPowerW: e.movingS > 0 ? e.energyJ / e.movingS : 0,
        prGapS: e.info.prS === null ? null : elapsedS - (e.info.prS * doneM) / e.info.distanceM,
      };
    });
  }

  private showResult(result: FinishedEffort): void {
    this.clearResult?.();
    this.clearResult = this.clock.after(this.config.resultDisplayS * 1000, () => {
      this.clearResult = null;
      this.publish({ result: null });
    });
    this.state = { ...this.state, result };
  }

  private reset(): void {
    this.efforts = [];
    this.prev = null;
    this.clearResult?.();
    this.clearResult = null;
    this.state = EMPTY;
  }

  private publish(patch: Partial<SegmentTrackerState>): void {
    this.state = { ...this.state, ...patch };
    this.changes.emit(this.state);
  }
}

/** The moment of turning around at the end of an A→B route, interpolated between two ticks. */
function turnaround(route: Route, prev: Tick, now: Tick): Tick {
  const toEnd = prev.direction === 'forward' ? route.totalDistanceM - prev.routeM : prev.routeM;
  const step = now.rideM - prev.rideM;
  const f = step > 0 ? Math.min(1, toEnd / step) : 1;
  return {
    routeM: prev.direction === 'forward' ? route.totalDistanceM : 0,
    direction: now.direction,
    rideM: prev.rideM + toEnd,
    elapsedS: prev.elapsedS + f * (now.elapsedS - prev.elapsedS),
    movingS: prev.movingS + f * (now.movingS - prev.movingS),
    powerW: now.powerW,
    at: prev.at + f * (now.at - prev.at),
  };
}

function infoOf(route: Route, m: RouteSegment): SegmentInfo {
  const s: StoredSegment = m.segment;
  const distanceM = m.wraps ? route.totalDistanceM - m.startDistM + m.endDistM : Math.abs(m.endDistM - m.startDistM);
  return {
    segmentId: s.id,
    name: s.name,
    distanceM,
    averageGradePct: s.averageGradePct,
    prS: s.prElapsedS,
    prWatts: s.prWatts,
    prDeviceWatts: s.prDeviceWatts,
    komS: s.komS,
  };
}
