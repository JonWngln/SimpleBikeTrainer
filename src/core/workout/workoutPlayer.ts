import type { RideSnapshot } from '../engine/rideEngine';
import { Emitter, type Unsubscribe } from '../util/emitter';
import { stepPower, type Workout, type WorkoutStep } from './zwo';

export interface WorkoutConfig {
  /** Intensity change per press (SPEC §3.2: ±5 %). */
  intensityStepPct: number;
  minIntensityPct: number;
  maxIntensityPct: number;
  /** How long a text event stays on screen. */
  messageDurationS: number;
}

export type WorkoutStatus = 'none' | 'ready' | 'running' | 'finished';

export interface WorkoutState {
  status: WorkoutStatus;
  workout: Workout | null;
  stepIndex: number;
  stepElapsedS: number;
  stepRemainingS: number;
  /** Workout time ridden (plus skipped time), 0…totalDurationS. */
  elapsedS: number;
  intensityPct: number;
  /**
   * ERG on: the workout sets the trainer's resistance. Off: targets are only shown and the
   * rider controls resistance with virtual shifting (or the watt lock).
   */
  ergEnabled: boolean;
  /** Target with FTP and intensity applied; null when not running or in a free-ride step. */
  targetW: number | null;
  /** Target as a fraction of FTP before intensity, for the step shown. */
  targetFraction: number | null;
  cadenceRpm: number | null;
  /** The text event currently shown, if any. */
  message: string | null;
  /** Last ERG target the workout set. */
  lastTargetW: number | null;
}

interface RideSource {
  subscribe(listener: () => void): Unsubscribe;
  getSnapshot(): RideSnapshot;
}

const IDLE: WorkoutState = {
  status: 'none',
  workout: null,
  stepIndex: 0,
  stepElapsedS: 0,
  stepRemainingS: 0,
  elapsedS: 0,
  intensityPct: 100,
  ergEnabled: true,
  targetW: null,
  targetFraction: null,
  cadenceRpm: null,
  message: null,
  lastTargetW: null,
};

/**
 * Runs a `.zwo` workout alongside the ride (SPEC §3.2). Workout time follows the ride's moving
 * time, so pauses and auto-pause hold the workout too. Only state: TrainerControl turns the
 * target into ERG commands.
 */
export class WorkoutPlayer {
  private state: WorkoutState = IDLE;
  private readonly changes = new Emitter<WorkoutState>();
  private readonly finishes = new Emitter<WorkoutState>();
  private readonly starts = new Emitter<WorkoutState>();
  /** Ride moving time when the workout started. */
  private startMovingS = 0;
  /** Time skipped with "skip interval". */
  private skippedS = 0;
  private lastStatus: RideSnapshot['status'];
  private readonly unsubscribe: Unsubscribe;

  constructor(
    private readonly ride: RideSource,
    private readonly config: WorkoutConfig,
    private readonly ftpW: () => number,
  ) {
    this.lastStatus = ride.getSnapshot().status;
    this.unsubscribe = ride.subscribe(() => this.onRide());
  }

  subscribe = (listener: () => void): Unsubscribe => this.changes.on(listener);

  getSnapshot = (): WorkoutState => this.state;

  /** Fires once when the workout ends during the ride: last step done or ended early. */
  onFinish(listener: (state: WorkoutState) => void): Unsubscribe {
    return this.finishes.on(listener);
  }

  /** Fires when a workout starts in the middle of a ride (not one chosen for the ride's start). */
  onStartMidRide(listener: (state: WorkoutState) => void): Unsubscribe {
    return this.starts.on(listener);
  }

  /** Chooses the workout for the next ride (null: free ride). Only before the ride starts. */
  load(workout: Workout | null): boolean {
    if (this.state.status === 'running') return false;
    this.set({ ...IDLE, status: workout ? 'ready' : 'none', workout });
    return true;
  }

  /**
   * Starts `workout` now, during a ride (riding or paused, SPEC §8). Its time starts at the
   * current moving time; intensity and ERG start fresh. Refused outside a ride and while
   * another workout runs (that one has to be ended first).
   */
  start(workout: Workout): boolean {
    const ride = this.ride.getSnapshot();
    if (this.running || (ride.status !== 'riding' && ride.status !== 'paused')) return false;
    this.startMovingS = ride.movingTimeS;
    this.skippedS = 0;
    this.state = { ...IDLE, status: 'running', workout };
    // Announced before the first refresh, so a start always comes before its finish.
    this.starts.emit(this.state);
    this.refresh();
    return true;
  }

  get running(): boolean {
    return this.state.status === 'running';
  }

  /** Current step is a free ride: the rider shifts. */
  get freeRiding(): boolean {
    return this.running && this.currentStep()?.kind === 'free';
  }

  /** The workout drives the trainer right now (running, step with a target, ERG on). */
  get ergActive(): boolean {
    return this.running && this.state.ergEnabled && this.state.targetW !== null;
  }

  /** Switches ERG on or off; the workout keeps running either way. */
  setErg(enabled: boolean): void {
    if (enabled === this.state.ergEnabled) return;
    this.set({ ...this.state, ergEnabled: enabled });
  }

  toggleErg(): void {
    this.setErg(!this.state.ergEnabled);
  }

  adjustIntensity(steps: number): void {
    if (this.state.status !== 'running' && this.state.status !== 'ready') return;
    const { minIntensityPct, maxIntensityPct, intensityStepPct } = this.config;
    const intensityPct = Math.min(maxIntensityPct, Math.max(minIntensityPct, this.state.intensityPct + steps * intensityStepPct));
    if (intensityPct === this.state.intensityPct) return;
    this.state = { ...this.state, intensityPct };
    this.refresh();
  }

  /** Jumps to the start of the next step (long press Y). */
  skipStep(): void {
    if (!this.running) return;
    this.skippedS += this.state.stepRemainingS;
    this.refresh();
  }

  /** Ends the workout early; the ride continues without one (like finishing the last step). */
  stop(): void {
    if (!this.running) return;
    this.finish();
  }

  dispose(): void {
    this.unsubscribe();
  }

  private onRide(): void {
    const ride = this.ride.getSnapshot();
    const previous = this.lastStatus;
    this.lastStatus = ride.status;
    if (previous === 'idle' && ride.status === 'riding' && this.state.status === 'ready') {
      this.startMovingS = ride.movingTimeS;
      this.skippedS = 0;
      this.state = { ...this.state, status: 'running' };
    }
    // Stopping the ride ends the workout where it is (no watt lock: the ride is over).
    if (ride.status === 'finished' && this.running) {
      this.set({ ...this.state, status: 'finished', targetW: null, message: null });
      return;
    }
    // A new ride (after "New ride") starts without a workout unless one is chosen again.
    if (ride.status === 'idle' && previous !== 'idle' && this.state.status !== 'ready') this.load(null);
    if (this.running) this.refresh();
  }

  private refresh(): void {
    const workout = this.state.workout;
    if (!workout) return;
    if (this.state.status !== 'running') {
      this.set({ ...this.state, targetW: null });
      return;
    }
    const elapsedS = Math.max(0, this.ride.getSnapshot().movingTimeS - this.startMovingS + this.skippedS);
    if (elapsedS >= workout.totalDurationS) {
      this.finish();
      return;
    }

    let stepStart = 0;
    let stepIndex = 0;
    while (stepIndex < workout.steps.length - 1 && elapsedS >= stepStart + workout.steps[stepIndex]!.durationS) {
      stepStart += workout.steps[stepIndex]!.durationS;
      stepIndex++;
    }
    const step = workout.steps[stepIndex]!;
    const stepElapsedS = elapsedS - stepStart;
    const fraction = stepPower(step, stepElapsedS);
    const targetW = fraction === null ? null : this.watts(fraction);
    this.set({
      ...this.state,
      stepIndex,
      stepElapsedS,
      stepRemainingS: step.durationS - stepElapsedS,
      elapsedS,
      targetW,
      targetFraction: fraction,
      cadenceRpm: step.cadenceRpm,
      message: this.message(step, stepElapsedS),
      lastTargetW: targetW ?? this.state.lastTargetW,
    });
  }

  private finish(): void {
    const workout = this.state.workout;
    this.set({
      ...this.state,
      status: 'finished',
      elapsedS: workout?.totalDurationS ?? this.state.elapsedS,
      stepIndex: Math.max(0, (workout?.steps.length ?? 1) - 1),
      stepRemainingS: 0,
      targetW: null,
      targetFraction: null,
      cadenceRpm: null,
      message: null,
    });
    this.finishes.emit(this.state);
  }

  private watts(fraction: number): number {
    return Math.round(fraction * this.ftpW() * (this.state.intensityPct / 100));
  }

  private message(step: WorkoutStep, elapsedS: number): string | null {
    const shown = step.texts.filter((t) => elapsedS >= t.offsetS && elapsedS < t.offsetS + this.config.messageDurationS);
    return shown.at(-1)?.message ?? null;
  }

  private currentStep(): WorkoutStep | undefined {
    return this.state.workout?.steps[this.state.stepIndex];
  }

  private set(next: WorkoutState): void {
    this.state = next;
    this.changes.emit(next);
  }
}
