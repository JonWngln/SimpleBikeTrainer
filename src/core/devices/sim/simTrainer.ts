import type { Clock } from '../../time/clock';
import { Emitter, type Unsubscribe } from '../../util/emitter';
import type { ResistanceCommand, Trainer, TrainerData } from '../types';
import { SimDevice } from './simDevice';

export interface SimTrainerConfig {
  /** How often the simulated trainer reports data. */
  updateIntervalMs: number;
  /** First-order lag of the flywheel/brake towards the power target. Direto XR: ~3–4 s for 150→450 W. */
  powerTimeConstantS: number;
  /** Uniform noise amplitude added to reported power (±). */
  powerNoiseW: number;
  /** Uniform noise amplitude added to reported cadence (±). */
  cadenceNoiseRpm: number;
  /** Power the simulated rider produces when the trainer is not in ERG (simulation or released). */
  initialRiderPowerW: number;
  initialCadenceRpm: number;
}

/**
 * Simulated smart trainer. The "rider" is controlled via setRiderPower/setCadence.
 * In ERG mode the brake drives power towards the target regardless of the rider's effort,
 * as long as the rider keeps pedaling; at 0 rpm power drops to 0. In simulation mode and when
 * released, power is whatever the simulated rider puts in.
 */
export class SimTrainer extends SimDevice implements Trainer {
  private readonly dataEmitter = new Emitter<TrainerData>();
  private stopTicking: Unsubscribe | undefined;
  private lastStepAt: number | undefined;

  private riderPowerW: number;
  private cadenceRpm: number;
  private command: ResistanceCommand = { kind: 'released' };
  private actualPowerW = 0;

  constructor(
    private readonly clock: Clock,
    private readonly config: SimTrainerConfig,
    private readonly random: () => number = Math.random,
  ) {
    super('Simulated trainer');
    this.riderPowerW = config.initialRiderPowerW;
    this.cadenceRpm = config.initialCadenceRpm;
  }

  onData(listener: (data: TrainerData) => void): Unsubscribe {
    return this.dataEmitter.on(listener);
  }

  async setResistance(command: ResistanceCommand): Promise<void> {
    this.command = command.kind === 'erg' ? { kind: 'erg', watts: Math.max(0, command.watts) } : command;
  }

  get resistance(): ResistanceCommand {
    return this.command;
  }

  /** The ERG target, or null when the trainer is in simulation or released. */
  get ergTarget(): number | null {
    return this.command.kind === 'erg' ? this.command.watts : null;
  }

  get riderPower(): number {
    return this.riderPowerW;
  }

  get cadence(): number {
    return this.cadenceRpm;
  }

  setRiderPower(watts: number): void {
    this.riderPowerW = Math.max(0, watts);
  }

  setCadence(rpm: number): void {
    this.cadenceRpm = Math.max(0, rpm);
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

    // In simulation mode the rider's own effort (and gear) sets the power, as on a real trainer.
    const target = this.cadenceRpm <= 0 ? 0 : (this.ergTarget ?? this.riderPowerW);
    const alpha = 1 - Math.exp(-dtS / this.config.powerTimeConstantS);
    this.actualPowerW += (target - this.actualPowerW) * alpha;

    const pedaling = this.cadenceRpm > 0;
    this.dataEmitter.emit({
      timestamp: now,
      powerW: pedaling ? Math.max(0, Math.round(this.actualPowerW + this.noise(this.config.powerNoiseW))) : 0,
      cadenceRpm: pedaling ? Math.max(0, Math.round(this.cadenceRpm + this.noise(this.config.cadenceNoiseRpm))) : 0,
    });
  }

  private noise(amplitude: number): number {
    return amplitude === 0 ? 0 : (this.random() * 2 - 1) * amplitude;
  }
}
