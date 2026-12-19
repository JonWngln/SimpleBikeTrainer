import type { ResistanceCommand, Trainer, TrainerSimulation } from '../devices/types';
import type { RideSnapshot } from '../engine/rideEngine';
import type { ShiftingMode } from '../settings/riderSettings';
import type { Clock } from '../time/clock';
import { Emitter, type Unsubscribe } from '../util/emitter';
import { manualSimulation, shouldResendGrade, type ManualShiftingConfig, type RoadParameters } from './manualShifting';
import type { VirtualShifting } from './virtualShifting';
import type { WattLockState } from './wattLock';

export interface TrainerControlConfig {
  /** Virtual-shifting targets that moved less than this since the last command are not re-sent. */
  minChangeW: number;
}

/** Who drives the trainer right now. `shifting` is virtual shifting; `manual` is manual shifting. */
export type ResistanceMode = 'off' | 'shifting' | 'manual' | 'wattLock' | 'workout';

export interface TrainerControlState {
  mode: ResistanceMode;
  /** Last ERG target sent, null when the trainer is not in ERG. */
  targetW: number | null;
  /** Last simulated grade sent in manual shifting, null otherwise. */
  gradePct: number | null;
}

interface RideSource {
  subscribe(listener: () => void): Unsubscribe;
  getSnapshot(): RideSnapshot;
}

interface StateSource<T> {
  subscribe(listener: () => void): Unsubscribe;
  getSnapshot(): T;
}

export interface ManualShiftingDeps {
  config: ManualShiftingConfig;
  /** The rider settings: which shifting mode is chosen, and the manual difficulty. */
  settings: StateSource<{ shiftingMode: ShiftingMode; manualDifficultyPct: number }>;
  /** Rolling and air resistance of SBT's road model, so the trainer matches the speed shown. */
  road: () => RoadParameters;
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
  /** Manual shifting (SPEC §3.1); without it the shifting mode is always virtual. */
  manual?: ManualShiftingDeps;
}

const OFF: TrainerControlState = { mode: 'off', targetW: null, gradePct: null };

/**
 * Decides how the trainer resists (SPEC §3, §8): a running workout's ERG target while riding
 * (ERG on), else the watt lock when it is on, otherwise the chosen shifting mode while riding
 * (also in a workout's free-ride steps): virtual shifting sends ERG targets, manual shifting
 * sends the road as a simulation. Outside a ride, while paused and while auto-paused (SPEC §9.1)
 * the trainer is released; the watt lock stays on in all of these.
 */
export class TrainerControl {
  private trainer: Trainer | null = null;
  private state: TrainerControlState = OFF;
  private command: ResistanceCommand = { kind: 'released' };
  private lastShiftingAt: number | null = null;
  private lastSimulation: { simulation: TrainerSimulation; sentAtMs: number } | null = null;
  private readonly changes = new Emitter<TrainerControlState>();
  private readonly unsubscribes: Unsubscribe[];

  constructor(private readonly deps: TrainerControlDeps) {
    this.unsubscribes = [deps.ride.subscribe(() => this.evaluate()), deps.wattLock.subscribe(() => this.evaluate())];
    if (deps.workout) this.unsubscribes.push(deps.workout.subscribe(() => this.evaluate()));
    if (deps.manual) this.unsubscribes.push(deps.manual.settings.subscribe(() => this.evaluate()));
    this.evaluate();
  }

  subscribe = (listener: () => void): Unsubscribe => this.changes.on(listener);

  getSnapshot = (): TrainerControlState => this.state;

  /** Attach the active trainer; the current command is sent to it right away. */
  setTrainer(trainer: Trainer | null): void {
    this.trainer = trainer;
    this.send();
  }

  dispose(): void {
    for (const unsubscribe of this.unsubscribes) unsubscribe();
  }

  private evaluate(): void {
    const lock = this.deps.wattLock.getSnapshot();
    const ride = this.deps.ride.getSnapshot();
    const workout = this.deps.workout?.getSnapshot();
    const moving = ride.status === 'riding' && !ride.autoPaused;

    if (moving && workout?.status === 'running' && workout.ergEnabled && workout.targetW !== null) {
      // Ramps change every second; send each change, the trainer handles 1 Hz.
      this.applyErg('workout', workout.targetW, true);
      return;
    }

    if (lock.enabled) {
      this.applyErg('wattLock', lock.targetW, true);
      return;
    }
    if (!moving) {
      this.set(OFF, { kind: 'released' });
      return;
    }

    const manual = this.deps.manual;
    if (manual && manual.settings.getSnapshot().shiftingMode === 'manual') {
      this.applyManual(manual, ride);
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
    this.applyErg('shifting', target, entering);
  }

  private applyManual(manual: ManualShiftingDeps, ride: RideSnapshot): void {
    const now = this.deps.clock.now();
    const simulation = manualSimulation(ride.route?.gradePct ?? 0, manual.settings.getSnapshot().manualDifficultyPct, manual.road(), manual.config);
    const last = this.state.mode === 'manual' ? this.lastSimulation : null;
    const roadChanged = last !== null && (last.simulation.crr !== simulation.crr || last.simulation.cwKgPerM !== simulation.cwKgPerM);
    const previous = last && { gradePct: last.simulation.gradePct, sentAtMs: last.sentAtMs };
    if (!roadChanged && !shouldResendGrade(previous, simulation.gradePct, now, manual.config)) return;
    this.lastSimulation = { simulation, sentAtMs: now };
    this.set({ mode: 'manual', targetW: null, gradePct: simulation.gradePct }, { kind: 'simulation', simulation });
  }

  private applyErg(mode: ResistanceMode, targetW: number, force: boolean): void {
    const previous = this.state;
    if (previous.mode === mode && previous.targetW === targetW) return;
    const small =
      !force && previous.mode === mode && previous.targetW !== null && Math.abs(targetW - previous.targetW) < this.deps.config.minChangeW;
    if (small) return;
    this.set({ mode, targetW, gradePct: null }, { kind: 'erg', watts: targetW });
  }

  private set(state: TrainerControlState, command: ResistanceCommand): void {
    if (state.mode !== 'shifting') this.lastShiftingAt = null;
    const previous = this.state;
    if (previous.mode === state.mode && previous.targetW === state.targetW && previous.gradePct === state.gradePct && state.mode !== 'manual') return;
    this.state = state;
    this.command = command;
    this.changes.emit(state);
    this.send();
  }

  private send(): void {
    this.trainer?.setResistance(this.command).catch((error: unknown) => console.warn('Failed to set trainer resistance', error));
  }
}
