import { closestGear, gearLabel, gearSpeedMps, type Drivetrain, type Gear } from '../physics/drivetrain';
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
  /** The rider's CdA; defaults to the physics config's reference CdA. */
  cdaM2?: number | undefined;
  dtS: number;
}

export interface ShiftingState {
  drivetrainId: string;
  /** "34×21" or a ratio for virtual drivetrains. */
  label: string;
  ratio: number;
  /** Current chainring and cog teeth; null for virtual drivetrains. */
  chainring: number | null;
  cog: number | null;
  /** Teeth, smallest first; empty for virtual drivetrains. */
  chainrings: readonly number[];
  cassette: readonly number[];
  /** Ratios of the neighbouring gears in the shift sequence (virtual drivetrains), null at the ends. */
  easierRatio: number | null;
  harderRatio: number | null;
}

const EPSILON = 1e-9;

/**
 * Virtual shifting (SPEC §3.1): a modeled drivetrain turns cadence into a wheel speed, and the
 * power needed to ride that speed on the current grade becomes the ERG target.
 */
export class VirtualShifting {
  private drivetrain: Drivetrain;
  private gear: Gear;
  private smoothedW: number | null = null;
  private state: ShiftingState;
  private readonly changes = new Emitter<ShiftingState>();

  constructor(
    private readonly config: VirtualShiftingConfig,
    private readonly physics: PhysicsConfig,
    drivetrain: Drivetrain,
  ) {
    this.drivetrain = drivetrain;
    this.gear = this.sequenceGear(closestGear(drivetrain, config.startRatio));
    this.state = this.describe();
  }

  subscribe = (listener: () => void): Unsubscribe => this.changes.on(listener);

  getSnapshot = (): ShiftingState => this.state;

  /** Swaps the drivetrain, keeping the closest ratio to the current gear. */
  setDrivetrain(drivetrain: Drivetrain): void {
    if (drivetrain.id === this.drivetrain.id) return;
    const ratio = this.gear.ratio;
    this.drivetrain = drivetrain;
    this.gear = this.sequenceGear(closestGear(drivetrain, ratio));
    this.publish();
  }

  /**
   * Shift buttons: positive = harder. With chainrings they move the rear cog on the current
   * ring, and only at the end of the cassette change to the next ring (to its closest gear in
   * that direction). Virtual drivetrains step through their gear list.
   */
  shift(gears: number): void {
    const before = this.gear;
    for (let i = 0; i < Math.abs(gears); i++) this.step(gears > 0 ? 1 : -1);
    if (this.gear !== before) this.publish();
  }

  private step(direction: 1 | -1): void {
    const { gears, chainrings, cassette } = this.drivetrain;
    const { chainring, cog, ratio } = this.gear;
    if (chainring === null || cog === null) {
      const index = closestGear(this.drivetrain, ratio) + direction;
      if (index >= 0 && index < gears.length) this.gear = this.sequenceGear(index);
      return;
    }
    // Cassette is smallest first: a smaller cog is harder.
    const nextCog = cassette[cassette.indexOf(cog) - direction];
    if (nextCog !== undefined) {
      this.gear = { ratio: chainring / nextCog, chainring, cog: nextCog };
      return;
    }
    const nextRing = chainrings[chainrings.indexOf(chainring) + direction];
    if (nextRing === undefined) return;
    const candidates = cassette
      .map((c) => ({ ratio: nextRing / c, chainring: nextRing, cog: c }))
      .filter((g) => (direction > 0 ? g.ratio > ratio + EPSILON : g.ratio < ratio - EPSILON))
      .sort((a, b) => direction * (a.ratio - b.ratio));
    const next = candidates[0];
    if (next) this.gear = next;
  }

  /** On-screen front shift: keeps the cog. Ignored for virtual drivetrains. */
  selectChainring(teeth: number): void {
    if (!this.drivetrain.chainrings.includes(teeth) || this.gear.cog === null) return;
    this.select(teeth, this.gear.cog);
  }

  /** On-screen rear shift: keeps the chainring. Ignored for virtual drivetrains. */
  selectCog(teeth: number): void {
    if (!this.drivetrain.cassette.includes(teeth) || this.gear.chainring === null) return;
    this.select(this.gear.chainring, teeth);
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
  rawTarget({ cadenceRpm, gradePct, speedMps, massKg, cdaM2 }: ShiftingInput): number {
    const { floorW, maxTargetW, lowCadenceRpm, gradeScale, freewheelMarginPct, wheelCircumferenceM } = this.config;
    const gearSpeed = gearSpeedMps(cadenceRpm, this.currentRatio(), wheelCircumferenceM);
    const freewheeling = speedMps > gearSpeed * (1 + freewheelMarginPct / 100);
    const needed = freewheeling ? floorW : requiredPower(gearSpeed, gradePct * gradeScale, massKg, this.physics, cdaM2);
    const capped = Math.min(maxTargetW, Math.max(floorW, needed));
    const cadenceFactor = lowCadenceRpm > 0 ? Math.min(1, Math.max(0, cadenceRpm) / lowCadenceRpm) : 1;
    return Math.max(floorW, capped * cadenceFactor);
  }

  private currentRatio(): number {
    return this.gear.ratio;
  }

  private select(chainring: number, cog: number): void {
    if (chainring === this.gear.chainring && cog === this.gear.cog) return;
    this.gear = { ratio: chainring / cog, chainring, cog };
    this.publish();
  }

  private sequenceGear(index: number): Gear {
    return this.drivetrain.gears[index] ?? { ratio: 1, chainring: null, cog: null };
  }

  private describe(): ShiftingState {
    const { gears, chainrings, cassette } = this.drivetrain;
    const ratio = this.gear.ratio;
    const easier = gears.filter((g) => g.ratio < ratio - EPSILON).at(-1);
    const harder = gears.find((g) => g.ratio > ratio + EPSILON);
    return {
      drivetrainId: this.drivetrain.id,
      label: gearLabel(this.gear),
      ratio,
      chainring: this.gear.chainring,
      cog: this.gear.cog,
      chainrings,
      cassette,
      easierRatio: easier?.ratio ?? null,
      harderRatio: harder?.ratio ?? null,
    };
  }

  private publish(): void {
    this.state = this.describe();
    this.changes.emit(this.state);
  }
}
