import type { LapMark, RideSample, RideSnapshot } from '../engine/rideEngine';
import { Emitter, type Unsubscribe } from '../util/emitter';

/** One lap as the lap overlay shows it (SPEC §4). */
export interface LapStats {
  /** 1-based, like the lap toast. */
  lap: number;
  /** Moving time: pauses and auto-pause are left out, as for the ride averages. */
  movingTimeS: number;
  /** Over moving time, coasting counts as 0 W. Null before the lap has a sample. */
  avgPowerW: number | null;
  /** Null without heart-rate samples in the lap. */
  avgHeartRateBpm: number | null;
}

export interface LapTrackerState {
  /** The lap being ridden; null before the ride starts. */
  current: LapStats | null;
  /** Laps already ended, newest first. Empty until the first lap mark. */
  completed: LapStats[];
}

type EngineSource = {
  subscribe(listener: () => void): Unsubscribe;
  getSnapshot(): RideSnapshot;
  getSamples(): readonly RideSample[];
  getLapMarks(): readonly LapMark[];
};

const EMPTY: LapTrackerState = { current: null, completed: [] };

/** Running sums of the lap being ridden. */
class LapSums {
  workJ = 0;
  powerS = 0;
  heartRateSum = 0;
  heartRateCount = 0;

  add(sample: RideSample, dtS: number): void {
    this.workJ += sample.powerW * dtS;
    this.powerS += dtS;
    if (sample.heartRateBpm !== null) {
      this.heartRateSum += sample.heartRateBpm;
      this.heartRateCount++;
    }
  }

  stats(lap: number, movingTimeS: number): LapStats {
    return {
      lap,
      movingTimeS: Math.max(0, movingTimeS),
      avgPowerW: this.powerS > 0 ? this.workJ / this.powerS : null,
      avgHeartRateBpm: this.heartRateCount > 0 ? this.heartRateSum / this.heartRateCount : null,
    };
  }
}

/**
 * Splits the ride at the lap marks (Z button, workout start and end) and keeps time, average power
 * and average heart rate per lap for the lap overlay. Samples are split as for the FIT laps: a
 * sample after a mark's timestamp belongs to the next lap. Works incrementally: each tick only adds
 * the new samples; a new, reset or restored ride is rebuilt from the engine's samples.
 */
export class LapTracker {
  private state: LapTrackerState = EMPTY;
  private readonly changes = new Emitter<LapTrackerState>();
  private startedAt: number | null = null;
  private nextSample = 0;
  private marksDone = 0;
  private lapStartMovingS = 0;
  private lastMovingS = 0;
  private sums = new LapSums();
  private completed: LapStats[] = [];
  /** Set when the ride was rebuilt, so the next update publishes even if the numbers look the same. */
  private dirty = false;

  constructor(private readonly engine: EngineSource) {}

  subscribe = (listener: () => void): Unsubscribe => this.changes.on(listener);

  getSnapshot = (): LapTrackerState => this.state;

  start(): Unsubscribe {
    this.update();
    return this.engine.subscribe(() => this.update());
  }

  private update(): void {
    const snap = this.engine.getSnapshot();
    const samples = this.engine.getSamples();
    const marks = this.engine.getLapMarks();

    if (snap.startedAt !== this.startedAt || samples.length < this.nextSample || marks.length < this.marksDone) {
      this.reset();
      this.startedAt = snap.startedAt;
    }
    if (snap.startedAt === null) {
      if (this.state !== EMPTY) this.publish(EMPTY);
      return;
    }

    const before = { samples: this.nextSample, marks: this.marksDone };
    for (; this.nextSample < samples.length; this.nextSample++) {
      const sample = samples[this.nextSample]!;
      while (this.marksDone < marks.length && sample.timestamp > marks[this.marksDone]!.timestamp) this.endLap(marks[this.marksDone]!);
      this.sums.add(sample, Math.max(0, sample.movingTimeS - this.lastMovingS));
      this.lastMovingS = sample.movingTimeS;
    }
    // A mark pressed after the last sample ends the lap right away.
    while (this.marksDone < marks.length) this.endLap(marks[this.marksDone]!);

    const lap = this.marksDone + 1;
    const movingTimeS = snap.movingTimeS - this.lapStartMovingS;
    const current = this.state.current;
    const changed =
      this.dirty ||
      !current || current.lap !== lap || current.movingTimeS !== movingTimeS || before.samples !== this.nextSample || before.marks !== this.marksDone;
    this.dirty = false;
    if (changed) this.publish({ current: this.sums.stats(lap, movingTimeS), completed: this.completed });
  }

  private endLap(mark: LapMark): void {
    this.completed = [this.sums.stats(this.marksDone + 1, mark.movingTimeS - this.lapStartMovingS), ...this.completed];
    this.lapStartMovingS = mark.movingTimeS;
    this.sums = new LapSums();
    this.marksDone++;
  }

  private reset(): void {
    this.nextSample = 0;
    this.marksDone = 0;
    this.lapStartMovingS = 0;
    this.lastMovingS = 0;
    this.sums = new LapSums();
    this.completed = [];
    this.dirty = true;
  }

  private publish(state: LapTrackerState): void {
    this.state = state;
    this.changes.emit(state);
  }
}
