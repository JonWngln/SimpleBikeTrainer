import type { HeartRateData, HeartRateMonitor, Trainer, TrainerData } from '../devices/types';
import type { SpeedModel } from '../physics/speedModel';
import { positionOnRoute, type Route, type RoutePosition } from '../route/route';
import type { Clock } from '../time/clock';
import { Emitter, type Unsubscribe } from '../util/emitter';
import { RollingAverage } from './rollingAverage';

export interface EngineConfig {
  tickMs: number;
  powerAverageWindowS: number;
  /** Device data older than this is treated as missing (power/cadence 0, heart rate unknown). */
  dataTimeoutS: number;
  /** Auto-pause (SPEC §9.1). "Not pedaling" means power or cadence is 0. */
  autoPause: {
    /** Whether auto-pause is on for a new user; the rider setting overrides it. */
    defaultEnabled: boolean;
    /** Not pedaling for this long (off descents) starts the virtual brake. */
    coastS: number;
    /** Grades at or below this count as a descent: the bike coasts freely. */
    descentGradePct: number;
    /** Not pedaling for this long brakes on descents too. */
    maxCoastS: number;
    /** Deceleration of the virtual brake. */
    brakeMps2: number;
    /** Not pedaling below this speed auto-pauses the ride. */
    stopSpeedKmh: number;
  };
}

export type RideStatus = 'idle' | 'riding' | 'paused' | 'finished';

export interface RouteProgress extends RoutePosition {
  /**
   * 1-based count of passes through the route. Increments each time the rider crosses the
   * start/finish of a loop or turns around at either end of an out-and-back (A→B) route.
   */
  lap: number;
}

export interface RideSnapshot {
  status: RideStatus;
  autoPaused: boolean;
  startedAt: number | null;
  /** Wall-clock time since start, including pauses. */
  elapsedTimeS: number;
  /** Time actually riding (excludes manual and auto pauses). */
  movingTimeS: number;
  distanceM: number;
  speedMps: number;
  powerW: number;
  /** Rolling average over `powerAverageWindowS` (the "3 s power"). */
  powerAvgW: number;
  /** Average power over the moving time; coasting counts as 0 W, pauses don't count. */
  averagePowerW: number;
  /** Distance over moving time. */
  averageSpeedMps: number;
  /** Sum of all climbs on the route since the start. */
  elevationGainM: number;
  cadenceRpm: number;
  heartRateBpm: number | null;
  sampleCount: number;
  /** Manual laps marked with the controller (Z), for the recording. 1 until the first mark. */
  manualLap: number;
  /** Position on the current route, or null if no route is set. */
  route: RouteProgress | null;
}

/**
 * Something to ride instead of a route (SPEC §7.1 Explore): it owns the position and moves it
 * by the distance the physics produced. Positions use the route shape so the rest of the app
 * (HUD, map, recording) works unchanged; `distanceM` is the distance ridden, `lap` stays 1.
 */
export interface RideWorld {
  /** Puts the rider at the start and returns that position. */
  start(): RouteProgress;
  /** Moves `meters` further and returns the new position. */
  advance(meters: number): RouteProgress;
}

/** One recorded second of riding. */
export interface RideSample {
  timestamp: number;
  movingTimeS: number;
  powerW: number;
  cadenceRpm: number;
  heartRateBpm: number | null;
  speedMps: number;
  distanceM: number;
  lat: number | null;
  lon: number | null;
  altitudeM: number | null;
}

const INITIAL_SNAPSHOT: RideSnapshot = {
  status: 'idle',
  autoPaused: false,
  startedAt: null,
  elapsedTimeS: 0,
  movingTimeS: 0,
  distanceM: 0,
  speedMps: 0,
  powerW: 0,
  powerAvgW: 0,
  averagePowerW: 0,
  averageSpeedMps: 0,
  elevationGainM: 0,
  cadenceRpm: 0,
  heartRateBpm: null,
  sampleCount: 0,
  manualLap: 1,
  route: null,
};

/** Start of a manually marked lap. */
export interface LapMark {
  timestamp: number;
  distanceM: number;
  movingTimeS: number;
}

export interface RideEngineDeps {
  clock: Clock;
  config: EngineConfig;
  speedModel: SpeedModel;
  trainer?: Trainer | null;
  heartRate?: HeartRateMonitor | null;
  /** Whether auto-pause is on (the rider setting), read every tick; `config.autoPause.defaultEnabled` when omitted. */
  autoPause?: () => boolean;
}

/**
 * Core ride loop. Ticks at `config.tickMs` (1 Hz), reads the latest device data,
 * advances speed and distance, and records one sample per moving tick.
 * Framework-free: the UI subscribes via `subscribe` / `getSnapshot`.
 */
export class RideEngine {
  private readonly clock: Clock;
  private readonly config: EngineConfig;
  private readonly speedModel: SpeedModel;
  private readonly changes = new Emitter<RideSnapshot>();
  private readonly powerAverage: RollingAverage;

  private snapshot: RideSnapshot = INITIAL_SNAPSHOT;
  private route: Route | null = null;
  private world: RideWorld | null = null;
  private samples: RideSample[] = [];
  private lapMarks: LapMark[] = [];
  private stopTicking: Unsubscribe | undefined;
  private lastTickAt = 0;
  /** Seconds since the rider last pedaled. */
  private idleForS = 0;
  private readonly autoPauseEnabled: () => boolean;
  /** Running totals for the ride averages. */
  private workJ = 0;
  private lastAltitudeM: number | null = null;

  private latestTrainerData: TrainerData | undefined;
  private latestHeartRate: HeartRateData | undefined;
  private unsubscribeTrainer: Unsubscribe | undefined;
  private unsubscribeHeartRate: Unsubscribe | undefined;

  constructor(deps: RideEngineDeps) {
    this.clock = deps.clock;
    this.config = deps.config;
    this.speedModel = deps.speedModel;
    this.autoPauseEnabled = deps.autoPause ?? (() => deps.config.autoPause.defaultEnabled);
    this.powerAverage = new RollingAverage(
      Math.max(1, Math.round((deps.config.powerAverageWindowS * 1000) / deps.config.tickMs)),
    );
    this.setTrainer(deps.trainer ?? null);
    this.setHeartRate(deps.heartRate ?? null);
  }

  // --- Devices ---------------------------------------------------------------

  setTrainer(trainer: Trainer | null): void {
    this.unsubscribeTrainer?.();
    this.latestTrainerData = undefined;
    this.unsubscribeTrainer = trainer?.onData((data) => {
      this.latestTrainerData = data;
    });
  }

  setHeartRate(monitor: HeartRateMonitor | null): void {
    this.unsubscribeHeartRate?.();
    this.latestHeartRate = undefined;
    this.unsubscribeHeartRate = monitor?.onData((data) => {
      this.latestHeartRate = data;
    });
  }

  // --- Route ---------------------------------------------------------------------

  /** Selects the route to ride. Only possible while no ride is in progress; returns false otherwise. */
  setRoute(route: Route | null): boolean {
    const { status } = this.snapshot;
    if (status === 'riding' || status === 'paused') return false;
    this.route = route;
    this.update({ ...this.snapshot, route: this.routeStart() });
    return true;
  }

  /** The route being ridden; null while a world (Explore) is set instead. */
  getRoute(): Route | null {
    return this.world ? null : this.route;
  }

  /**
   * Rides `world` instead of the route (null: back to the route). Only possible while no ride is
   * in progress; returns false otherwise.
   */
  setWorld(world: RideWorld | null): boolean {
    const { status } = this.snapshot;
    if (status === 'riding' || status === 'paused') return false;
    this.world = world;
    this.update({ ...this.snapshot, route: world ? null : this.routeStart() });
    return true;
  }

  getWorld(): RideWorld | null {
    return this.world;
  }

  private routeStart(): RouteProgress | null {
    if (this.world) return this.world.start();
    return this.route ? { ...positionOnRoute(this.route, 0), lap: 1 } : null;
  }

  private advanceRoute(progress: RouteProgress | null, meters: number): RouteProgress | null {
    if (this.world && progress) return this.world.advance(meters);
    if (!this.route || !progress) return progress;
    const total = this.route.totalDistanceM;
    let distance = progress.distanceM;
    let direction = progress.direction;
    let lap = progress.lap;

    if (this.route.isLoop) {
      // Loops wrap seamlessly.
      distance += meters;
      while (distance >= total) {
        distance -= total;
        lap++;
      }
      return { ...positionOnRoute(this.route, distance, 'forward'), lap };
    }

    // A→B routes: turn around at either end and ride back, so the track never jumps (SPEC §3).
    let remaining = meters;
    while (remaining > 0) {
      const toEnd = direction === 'forward' ? total - distance : distance;
      if (remaining < toEnd) {
        distance += direction === 'forward' ? remaining : -remaining;
        remaining = 0;
      } else {
        remaining -= toEnd;
        distance = direction === 'forward' ? total : 0;
        direction = direction === 'forward' ? 'reverse' : 'forward';
        lap++;
      }
    }
    return { ...positionOnRoute(this.route, distance, direction), lap };
  }

  // --- Store interface (works with React's useSyncExternalStore) ---------------

  subscribe = (listener: () => void): Unsubscribe => this.changes.on(listener);

  getSnapshot = (): RideSnapshot => this.snapshot;

  getSamples(): readonly RideSample[] {
    return this.samples;
  }

  getLapMarks(): readonly LapMark[] {
    return this.lapMarks;
  }

  /** Starts a new manual lap. Only during a ride; returns false otherwise. */
  markLap(): boolean {
    const { status, distanceM, movingTimeS, manualLap } = this.snapshot;
    if (status !== 'riding' && status !== 'paused') return false;
    this.lapMarks.push({ timestamp: this.clock.now(), distanceM, movingTimeS });
    this.update({ ...this.snapshot, manualLap: manualLap + 1 });
    return true;
  }

  // --- Ride lifecycle -----------------------------------------------------------

  start(): void {
    if (this.snapshot.status === 'riding' || this.snapshot.status === 'paused') return;
    const now = this.clock.now();
    this.samples = [];
    this.lapMarks = [];
    this.powerAverage.reset();
    this.speedModel.reset();
    this.idleForS = 0;
    this.lastTickAt = now;
    const route = this.routeStart();
    this.workJ = 0;
    // Counted from the first sample, like the saved ride summary.
    this.lastAltitudeM = null;
    this.stopTicking = this.clock.every(this.config.tickMs, () => this.tick());
    this.update({ ...INITIAL_SNAPSHOT, status: 'riding', startedAt: now, route });
  }

  /**
   * Continues a ride saved before a crash (SPEC §9). Only from idle; the route must already be
   * set. The ride comes back paused, and the time in between counts as elapsed, not moving.
   */
  restore(saved: { startedAt: number; snapshot: RideSnapshot; samples: readonly RideSample[]; laps: readonly LapMark[] }): boolean {
    if (this.snapshot.status !== 'idle') return false;
    const now = this.clock.now();
    this.samples = [...saved.samples];
    this.lapMarks = [...saved.laps];
    this.powerAverage.reset();
    this.speedModel.reset();
    this.idleForS = 0;
    this.lastTickAt = now;
    const progress = saved.snapshot.route;
    // An Explore ride can't continue where it was (the roads may not be loaded): it starts over.
    const route =
      this.route && progress && !this.world
        ? { ...positionOnRoute(this.route, Math.min(progress.distanceM, this.route.totalDistanceM), progress.direction), lap: progress.lap }
        : this.routeStart();
    const totals = this.restoreTotals(route);
    this.stopTicking = this.clock.every(this.config.tickMs, () => this.tick());
    this.update({
      ...saved.snapshot,
      ...totals,
      status: 'paused',
      autoPaused: false,
      startedAt: saved.startedAt,
      elapsedTimeS: (now - saved.startedAt) / 1000,
      speedMps: 0,
      sampleCount: this.samples.length,
      route,
    });
    return true;
  }

  pause(): void {
    if (this.snapshot.status !== 'riding') return;
    this.update({ ...this.snapshot, status: 'paused', autoPaused: false, speedMps: 0 });
  }

  resume(): void {
    if (this.snapshot.status !== 'paused') return;
    this.idleForS = 0;
    this.update({ ...this.snapshot, status: 'riding' });
  }

  stop(): void {
    if (this.snapshot.status !== 'riding' && this.snapshot.status !== 'paused') return;
    this.stopTicking?.();
    this.stopTicking = undefined;
    this.update({ ...this.snapshot, status: 'finished', autoPaused: false, speedMps: 0 });
  }

  /** Back to idle after a finished ride. Recorded samples are discarded. */
  reset(): void {
    if (this.snapshot.status !== 'finished') return;
    this.samples = [];
    this.lapMarks = [];
    this.update({ ...INITIAL_SNAPSHOT, route: this.routeStart() });
  }

  dispose(): void {
    this.stopTicking?.();
    this.unsubscribeTrainer?.();
    this.unsubscribeHeartRate?.();
  }

  // --- Loop -----------------------------------------------------------------------

  private tick(): void {
    const now = this.clock.now();
    const maxDtS = (5 * this.config.tickMs) / 1000;
    const dtS = Math.min(maxDtS, Math.max(0, (now - this.lastTickAt) / 1000));
    this.lastTickAt = now;

    const current = this.snapshot;
    if (current.status !== 'riding' && current.status !== 'paused') return;

    const trainerData = this.fresh(this.latestTrainerData, now);
    const heartRate = this.fresh(this.latestHeartRate, now);
    const powerW = trainerData?.powerW ?? 0;
    const cadenceRpm = trainerData?.cadenceRpm ?? 0;
    const heartRateBpm = heartRate?.bpm ?? null;
    const elapsedTimeS = current.startedAt === null ? 0 : (now - current.startedAt) / 1000;

    const live = { elapsedTimeS, powerW, cadenceRpm, heartRateBpm };

    if (current.status === 'paused') {
      this.update({ ...current, ...live, speedMps: 0 });
      return;
    }

    this.powerAverage.push(powerW);
    const powerAvgW = this.powerAverage.value;

    // Auto-pause (SPEC §9.1): coast on descents, brake elsewhere, pause once (nearly) stopped.
    const pedaling = powerW > 0 && cadenceRpm > 0;
    this.idleForS = pedaling ? 0 : this.idleForS + dtS;
    const autoPause = this.autoPauseEnabled() && !pedaling;
    const gradePct = current.route?.gradePct ?? 0;
    const { coastS, descentGradePct, maxCoastS, brakeMps2, stopSpeedKmh } = this.config.autoPause;
    const braking =
      autoPause && this.idleForS >= coastS && (gradePct > descentGradePct || this.idleForS >= maxCoastS);

    const speedMps = this.speedModel.update({ powerW, dtS, gradePct, brakeMps2: braking ? brakeMps2 : 0 });

    if (autoPause && (trainerData === undefined || speedMps < stopSpeedKmh / 3.6)) {
      this.speedModel.reset();
      this.update({ ...current, ...live, powerAvgW, autoPaused: true, speedMps: 0 });
      return;
    }

    const distanceM = current.distanceM + speedMps * dtS;
    const movingTimeS = current.movingTimeS + dtS;
    const route = this.advanceRoute(current.route, speedMps * dtS);

    this.workJ += powerW * dtS;
    const altitudeM = route?.elevationM ?? null;
    let elevationGainM = current.elevationGainM;
    if (altitudeM !== null && this.lastAltitudeM !== null && altitudeM > this.lastAltitudeM) elevationGainM += altitudeM - this.lastAltitudeM;
    if (altitudeM !== null) this.lastAltitudeM = altitudeM;

    this.samples.push({
      timestamp: now,
      movingTimeS,
      powerW,
      cadenceRpm,
      heartRateBpm,
      speedMps,
      distanceM,
      lat: route?.lat ?? null,
      lon: route?.lon ?? null,
      altitudeM: route?.elevationM ?? null,
    });

    this.update({
      ...current,
      ...live,
      powerAvgW,
      averagePowerW: movingTimeS > 0 ? this.workJ / movingTimeS : 0,
      averageSpeedMps: movingTimeS > 0 ? distanceM / movingTimeS : 0,
      elevationGainM,
      autoPaused: false,
      speedMps,
      distanceM,
      movingTimeS,
      sampleCount: this.samples.length,
      route,
    });
  }

  /** Rebuilds the running totals from the recorded samples, so checkpoints from older versions work too. */
  private restoreTotals(route: RouteProgress | null): Pick<RideSnapshot, 'averagePowerW' | 'averageSpeedMps' | 'elevationGainM'> {
    this.workJ = 0;
    let elevationGainM = 0;
    let previousTimeS = 0;
    let previousAltitude: number | null = null;
    for (const sample of this.samples) {
      this.workJ += sample.powerW * Math.max(0, sample.movingTimeS - previousTimeS);
      previousTimeS = sample.movingTimeS;
      if (sample.altitudeM === null) continue;
      if (previousAltitude !== null && sample.altitudeM > previousAltitude) elevationGainM += sample.altitudeM - previousAltitude;
      previousAltitude = sample.altitudeM;
    }
    this.lastAltitudeM = route?.elevationM ?? previousAltitude;
    const last = this.samples.at(-1);
    const movingTimeS = last?.movingTimeS ?? 0;
    const distanceM = last?.distanceM ?? 0;
    return {
      averagePowerW: movingTimeS > 0 ? this.workJ / movingTimeS : 0,
      averageSpeedMps: movingTimeS > 0 ? distanceM / movingTimeS : 0,
      elevationGainM,
    };
  }

  private fresh<T extends { timestamp: number }>(data: T | undefined, now: number): T | undefined {
    if (data === undefined) return undefined;
    return now - data.timestamp <= this.config.dataTimeoutS * 1000 ? data : undefined;
  }

  private update(next: RideSnapshot): void {
    this.snapshot = next;
    this.changes.emit(next);
  }
}
