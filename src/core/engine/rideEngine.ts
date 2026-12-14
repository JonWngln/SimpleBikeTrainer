import type { HeartRateData, HeartRateMonitor, Trainer, TrainerData } from '../devices/types';
import type { SpeedModel } from '../physics/speedModel';
import type { Clock } from '../time/clock';
import { Emitter, type Unsubscribe } from '../util/emitter';
import { RollingAverage } from './rollingAverage';

export interface EngineConfig {
  tickMs: number;
  powerAverageWindowS: number;
  /** Device data older than this is treated as missing (power/cadence 0, heart rate unknown). */
  dataTimeoutS: number;
  autoPause: {
    enabled: boolean;
    /** Auto-pause once power or cadence has been 0 for this long (SPEC §9). */
    zeroForS: number;
  };
}

export type RideStatus = 'idle' | 'riding' | 'paused' | 'finished';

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
  powerAvgW: number;
  cadenceRpm: number;
  heartRateBpm: number | null;
  sampleCount: number;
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
  cadenceRpm: 0,
  heartRateBpm: null,
  sampleCount: 0,
};

export interface RideEngineDeps {
  clock: Clock;
  config: EngineConfig;
  speedModel: SpeedModel;
  trainer?: Trainer | null;
  heartRate?: HeartRateMonitor | null;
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
  private samples: RideSample[] = [];
  private stopTicking: Unsubscribe | undefined;
  private lastTickAt = 0;
  private zeroPowerForS = 0;

  private latestTrainerData: TrainerData | undefined;
  private latestHeartRate: HeartRateData | undefined;
  private unsubscribeTrainer: Unsubscribe | undefined;
  private unsubscribeHeartRate: Unsubscribe | undefined;

  constructor(deps: RideEngineDeps) {
    this.clock = deps.clock;
    this.config = deps.config;
    this.speedModel = deps.speedModel;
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

  // --- Store interface (works with React's useSyncExternalStore) ---------------

  subscribe = (listener: () => void): Unsubscribe => this.changes.on(listener);

  getSnapshot = (): RideSnapshot => this.snapshot;

  getSamples(): readonly RideSample[] {
    return this.samples;
  }

  // --- Ride lifecycle -----------------------------------------------------------

  start(): void {
    if (this.snapshot.status === 'riding' || this.snapshot.status === 'paused') return;
    const now = this.clock.now();
    this.samples = [];
    this.powerAverage.reset();
    this.speedModel.reset();
    this.zeroPowerForS = 0;
    this.lastTickAt = now;
    this.stopTicking = this.clock.every(this.config.tickMs, () => this.tick());
    this.update({ ...INITIAL_SNAPSHOT, status: 'riding', startedAt: now });
  }

  pause(): void {
    if (this.snapshot.status !== 'riding') return;
    this.update({ ...this.snapshot, status: 'paused', autoPaused: false, speedMps: 0 });
  }

  resume(): void {
    if (this.snapshot.status !== 'paused') return;
    this.zeroPowerForS = 0;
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
    this.update(INITIAL_SNAPSHOT);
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

    const idle = powerW <= 0 || cadenceRpm <= 0;
    this.zeroPowerForS = idle ? this.zeroPowerForS + dtS : 0;
    const autoPaused = this.config.autoPause.enabled && this.zeroPowerForS >= this.config.autoPause.zeroForS;

    if (autoPaused) {
      this.speedModel.reset();
      this.update({ ...current, ...live, powerAvgW, autoPaused: true, speedMps: 0 });
      return;
    }

    const speedMps = this.speedModel.update({ powerW, dtS });
    const distanceM = current.distanceM + speedMps * dtS;
    const movingTimeS = current.movingTimeS + dtS;

    this.samples.push({ timestamp: now, movingTimeS, powerW, cadenceRpm, heartRateBpm, speedMps, distanceM });

    this.update({
      ...current,
      ...live,
      powerAvgW,
      autoPaused: false,
      speedMps,
      distanceM,
      movingTimeS,
      sampleCount: this.samples.length,
    });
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
