import type { Clock } from '../../time/clock';
import { Emitter, type Unsubscribe } from '../../util/emitter';
import type { HeartRateData, HeartRateMonitor } from '../types';
import { SimDevice } from './simDevice';

export interface SimHeartRateConfig {
  updateIntervalMs: number;
  restBpm: number;
  maxBpm: number;
  /** Power at which heart rate would reach maxBpm in steady state. */
  powerAtMaxW: number;
  /** First-order lag of heart rate towards its steady-state value. */
  timeConstantS: number;
}

/** Simulated heart-rate strap whose value follows a power source with a slow lag. */
export class SimHeartRate extends SimDevice implements HeartRateMonitor {
  private readonly dataEmitter = new Emitter<HeartRateData>();
  private stopTicking: Unsubscribe | undefined;
  private lastStepAt: number | undefined;
  private bpm: number;

  constructor(
    private readonly clock: Clock,
    private readonly config: SimHeartRateConfig,
    private readonly powerSource: () => number,
  ) {
    super('Simulated heart rate');
    this.bpm = config.restBpm;
  }

  onData(listener: (data: HeartRateData) => void): Unsubscribe {
    return this.dataEmitter.on(listener);
  }

  protected override onConnect(): void {
    this.lastStepAt = this.clock.now();
    this.stopTicking = this.clock.every(this.config.updateIntervalMs, () => this.step());
  }

  protected override onDisconnect(): void {
    this.stopTicking?.();
    this.stopTicking = undefined;
  }

  private step(): void {
    const now = this.clock.now();
    const dtS = (now - (this.lastStepAt ?? now)) / 1000;
    this.lastStepAt = now;

    const { restBpm, maxBpm, powerAtMaxW, timeConstantS } = this.config;
    const intensity = Math.min(1, Math.max(0, this.powerSource() / powerAtMaxW));
    const target = restBpm + (maxBpm - restBpm) * intensity;
    this.bpm += (target - this.bpm) * (1 - Math.exp(-dtS / timeConstantS));

    this.dataEmitter.emit({ timestamp: now, bpm: Math.round(this.bpm) });
  }
}
