import { closestGear, gearLabel, gearSpeedMps, type Drivetrain } from '../physics/drivetrain';
import { requiredPower, type PhysicsConfig } from '../physics/speedModel';
import { Emitter, type Unsubscribe } from '../util/emitter';

export interface VirtualShiftingConfig {
  wheelCircumferenceM: number;
  /** Gear chosen when a drivetrain is selected: the one closest to this ratio. */
  startRatio: number;
  /** Gears per long press (SPEC §5.3: "multiple gears, e.g. 3"). */
  longPressGears: number;
  /** First-order smoothing of the ERG target. */
  targetSmoothingS: number;
  /** ERG targets never go above this. */
  maxTargetW: number;
  /** Minimum ERG target; on descents and while freewheeling you coast at this resistance. */
  floorW: number;
  /** Below this cadence the target is scaled down linearly (ERG death spiral protection). */
  lowCadenceRpm: number;
  /** Multiplies the grade used for resistance (like a "trainer difficulty"); speed always uses the real grade. */
  gradeScale: number;
  /** If the bike is this much faster than the gear speed, the pedals don't engage: freewheel. */
  freewheelMarginPct: number;
}

export interface ShiftingInput {
  cadenceRpm: number;
  gradePct: number;
  /** Current road speed from the physics model. */
  speedMps: number;
  massKg: number;
  dtS: number;
}

export interface ShiftingState {
  drivetrainId: string;
  gearIndex: number;
  gearCount: number;
  /** "34×21" or a ratio for virtual drivetrains. */
  label: string;
  ratio: number;
}

/**
 * Virtual shifting (SPEC §3.1): a modeled drivetrain turns cadence into a wheel speed, and the
 * power needed to ride that speed on the current grade becomes the ERG target.
 */
export class VirtualShifting {
  private drivetrain: Drivetrain;
  private gearIndex: number;
  private smoothedW: number | null = null;
  private state: ShiftingState;
  private readonly changes = new Emitter<ShiftingState>();

  constructor(
    private readonly config: VirtualShiftingConfig,
    private readonly physics: PhysicsConfig,
    drivetrain: Drivetrain,
  ) {
    this.drivetrain = drivetrain;
    this.gearIndex = closestGear(drivetrain, config.startRatio);
    this.state = this.describe();
  }

  subscribe = (listener: () => void): Unsubscribe => this.changes.on(listener);

  getSnapshot = (): ShiftingState => this.state;

  /** Swaps the drivetrain, keeping the closest ratio to the current gear. */
  setDrivetrain(drivetrain: Drivetrain): void {
    if (drivetrain.id === this.drivetrain.id) return;
    const ratio = this.currentRatio();
    this.drivetrain = drivetrain;
    this.gearIndex = closestGear(drivetrain, ratio);
    this.publish();
  }

  /** Positive = harder. Clamped to the available gears. */
  shift(gears: number): void {
    const next = Math.min(this.drivetrain.gears.length - 1, Math.max(0, this.gearIndex + gears));
    if (next === this.gearIndex) return;
    this.gearIndex = next;
    this.publish();
  }

  /** Long press: several gears at once. */
  shiftMany(direction: 1 | -1): void {
    this.shift(direction * this.config.longPressGears);
  }

  /** Forget the smoothing state, e.g. when a ride starts or the trainer leaves ERG. */
  resetTarget(): void {
    this.smoothedW = null;
  }

  /** The ERG target for this moment, smoothed over calls. */
  target(input: ShiftingInput): number {
    const raw = this.rawTarget(input);
    if (this.smoothedW === null || this.config.targetSmoothingS <= 0) {
      this.smoothedW = raw;
    } else {
      const alpha = 1 - Math.exp(-Math.max(0, input.dtS) / this.config.targetSmoothingS);
      this.smoothedW += (raw - this.smoothedW) * alpha;
    }
    return Math.round(this.smoothedW);
  }

  /** Unsmoothed target; exposed for tests and tuning. */
  rawTarget({ cadenceRpm, gradePct, speedMps, massKg }: ShiftingInput): number {
    const { floorW, maxTargetW, lowCadenceRpm, gradeScale, freewheelMarginPct, wheelCircumferenceM } = this.config;
    const gearSpeed = gearSpeedMps(cadenceRpm, this.currentRatio(), wheelCircumferenceM);
    const freewheeling = speedMps > gearSpeed * (1 + freewheelMarginPct / 100);
    const needed = freewheeling ? floorW : requiredPower(gearSpeed, gradePct * gradeScale, massKg, this.physics);
    const capped = Math.min(maxTargetW, Math.max(floorW, needed));
    const cadenceFactor = lowCadenceRpm > 0 ? Math.min(1, Math.max(0, cadenceRpm) / lowCadenceRpm) : 1;
    return Math.max(floorW, capped * cadenceFactor);
  }

  private currentRatio(): number {
    return this.drivetrain.gears[this.gearIndex]?.ratio ?? 1;
  }

  private describe(): ShiftingState {
    const gear = this.drivetrain.gears[this.gearIndex];
    return {
      drivetrainId: this.drivetrain.id,
      gearIndex: this.gearIndex,
      gearCount: this.drivetrain.gears.length,
      label: gear ? gearLabel(gear) : '–',
      ratio: gear?.ratio ?? 1,
    };
  }

  private publish(): void {
    this.state = this.describe();
    this.changes.emit(this.state);
  }
}
