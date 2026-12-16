import type { Trainer } from '../devices/types';
import type { RideSnapshot } from '../engine/rideEngine';
import type { Clock } from '../time/clock';
import { Emitter, type Unsubscribe } from '../util/emitter';
import type { VirtualShifting } from './virtualShifting';
import type { WattLockState } from './wattLock';

export interface TrainerControlConfig {
  /** Virtual-shifting targets that moved less than this since the last command are not re-sent. */
  minChangeW: number;
}

/** Who drives the trainer right now. */
export type ResistanceMode = 'off' | 'shifting' | 'wattLock' | 'workout';

export interface TrainerControlState {
  mode: ResistanceMode;
  /** Last ERG target sent, null when ERG is released. */
  targetW: number | null;
}

interface RideSource {
  subscribe(listener: () => void): Unsubscribe;
  getSnapshot(): RideSnapshot;
}

interface StateSource<T> {
  subscribe(listener: () => void): Unsubscribe;
  getSnapshot(): T;
}

export interface TrainerControlDeps {
  clock: Clock;
  config: TrainerControlConfig;
  ride: RideSource;
  wattLock: StateSource<WattLockState>;
  shifting: VirtualShifting;
  /** Rider + bike mass. */
  massKg: () => number;
  /** The rider's CdA; the physics config's reference CdA when omitted. */
  cdaM2?: () => number;
  /** A running workout's ERG target (null in free-ride steps). */
  workout?: StateSource<{ status: string; targetW: number | null; ergEnabled: boolean }>;
}

/**
 * Decides the trainer's ERG target (SPEC §3): a running workout's target while riding (ERG on),
 * else the watt lock when it is on, otherwise virtual shifting while riding (also in a
 * workout's free-ride steps); outside a ride, ERG is released.
 */
export class TrainerControl {
  private trainer: Trainer | null = null;
  private state: TrainerControlState = { mode: 'off', targetW: null };
  private lastShiftingAt: number | null = null;
  private readonly changes = new Emitter<TrainerControlState>();
  private readonly unsubscribes: Unsubscribe[];

  constructor(private readonly deps: TrainerControlDeps) {
    this.unsubscribes = [deps.ride.subscribe(() => this.evaluate()), deps.wattLock.subscribe(() => this.evaluate())];
    if (deps.workout) this.unsubscribes.push(deps.workout.subscribe(() => this.evaluate()));
    this.evaluate();
  }

  subscribe = (listener: () => void): Unsubscribe => this.changes.on(listener);

  getSnapshot = (): TrainerControlState => this.state;

  /** Attach the active trainer; the current target is sent to it right away. */
  setTrainer(trainer: Trainer | null): void {
    this.trainer = trainer;
    this.send(this.state.targetW);
  }

  dispose(): void {
    for (const unsubscribe of this.unsubscribes) unsubscribe();
  }

  private evaluate(): void {
    const lock = this.deps.wattLock.getSnapshot();
    const ride = this.deps.ride.getSnapshot();
    const workout = this.deps.workout?.getSnapshot();

    if (ride.status === 'riding' && workout?.status === 'running' && workout.ergEnabled && workout.targetW !== null) {
      this.lastShiftingAt = null;
      // Ramps change every second; send each change, the trainer handles 1 Hz.
      this.apply('workout', workout.targetW, true);
      return;
    }

    if (lock.enabled) {
      this.lastShiftingAt = null;
      this.apply('wattLock', lock.targetW, true);
      return;
    }
    if (ride.status !== 'riding') {
      this.lastShiftingAt = null;
      this.apply('off', null, true);
      return;
    }

    // Virtual shifting: recompute once per engine tick.
    const now = this.deps.clock.now();
    const entering = this.state.mode !== 'shifting' || this.lastShiftingAt === null;
    if (entering) this.deps.shifting.resetTarget();
    const dtS = entering ? 0 : (now - (this.lastShiftingAt ?? now)) / 1000;
    if (!entering && dtS <= 0) return;
    this.lastShiftingAt = now;

    const target = this.deps.shifting.target({
      cadenceRpm: ride.cadenceRpm,
      gradePct: ride.route?.gradePct ?? 0,
      speedMps: ride.speedMps,
      massKg: this.deps.massKg(),
      cdaM2: this.deps.cdaM2?.(),
      dtS,
    });
    this.apply('shifting', target, entering);
  }

  private apply(mode: ResistanceMode, targetW: number | null, force: boolean): void {
    const previous = this.state;
    if (previous.mode === mode && previous.targetW === targetW) return;
    const small =
      !force &&
      previous.mode === mode &&
      previous.targetW !== null &&
      targetW !== null &&
      Math.abs(targetW - previous.targetW) < this.deps.config.minChangeW;
    if (small) return;
    this.state = { mode, targetW };
    this.changes.emit(this.state);
    this.send(targetW);
  }

  private send(targetW: number | null): void {
    this.trainer?.setErgTarget(targetW).catch((error: unknown) => console.warn('Failed to set ERG target', error));
  }
}
