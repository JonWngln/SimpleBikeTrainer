import type { Trainer } from '../devices/types';
import { Emitter, type Unsubscribe } from '../util/emitter';

export interface WattLockConfig {
  /** Change per short press (SPEC §5.3: ±5 W). */
  stepW: number;
  /** Change per long press (±50 W). */
  largeStepW: number;
  minW: number;
  maxW: number;
  /** Current power is rounded to this when the lock is switched on. */
  roundToW: number;
  /** Used when switching on while not producing power (e.g. before pedaling). */
  fallbackTargetW: number;
}

export interface WattLockState {
  enabled: boolean;
  targetW: number;
}

/**
 * Free Roam watt lock: holds a fixed power in ERG mode, adjustable in steps,
 * toggleable at any time (SPEC §3.1). While off, ERG is released.
 */
export class WattLock {
  private state: WattLockState;
  private trainer: Trainer | null = null;
  private readonly changes = new Emitter<WattLockState>();

  constructor(
    private readonly config: WattLockConfig,
    private readonly currentPowerW: () => number,
  ) {
    this.state = { enabled: false, targetW: config.fallbackTargetW };
  }

  subscribe = (listener: () => void): Unsubscribe => this.changes.on(listener);

  getSnapshot = (): WattLockState => this.state;

  /** Attach the active trainer; the current lock state is applied to it immediately. */
  setTrainer(trainer: Trainer | null): void {
    this.trainer = trainer;
    this.apply();
  }

  /** Switches on, taking over the current power (rounded), or switches off. */
  toggle(): void {
    if (this.state.enabled) this.disable();
    else this.enable();
  }

  enable(targetW?: number): void {
    const power = this.currentPowerW();
    const initial = targetW ?? (power > 0 ? this.round(power) : this.config.fallbackTargetW);
    this.set({ enabled: true, targetW: this.clamp(initial) });
  }

  disable(): void {
    if (!this.state.enabled) return;
    this.set({ ...this.state, enabled: false });
  }

  /** Adjusts the target by `steps` small steps (negative = easier). No-op while off. */
  step(steps: number): void {
    this.adjust(steps * this.config.stepW);
  }

  /** Adjusts the target by `steps` large steps (long press). */
  largeStep(steps: number): void {
    this.adjust(steps * this.config.largeStepW);
  }

  private adjust(deltaW: number): void {
    if (!this.state.enabled) return;
    const targetW = this.clamp(this.state.targetW + deltaW);
    if (targetW === this.state.targetW) return;
    this.set({ enabled: true, targetW });
  }

  private set(next: WattLockState): void {
    this.state = next;
    this.changes.emit(next);
    this.apply();
  }

  private apply(): void {
    const target = this.state.enabled ? this.state.targetW : null;
    this.trainer?.setErgTarget(target).catch((error: unknown) => console.warn('Failed to set ERG target', error));
  }

  private round(watts: number): number {
    return Math.round(watts / this.config.roundToW) * this.config.roundToW;
  }

  private clamp(watts: number): number {
    return Math.min(this.config.maxW, Math.max(this.config.minW, watts));
  }
}
