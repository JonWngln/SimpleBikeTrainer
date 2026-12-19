export interface PhysicsConfig {
  /** Default rider mass; the rider settings override it. */
  riderMassKg: number;
  /** Default bike mass; the rider settings override it. */
  bikeMassKg: number;
  /** CdA of a rider of `cdaReferenceHeightCm`; scaled by the rider's height (see `riderCdaM2`). */
  cdaM2: number;
  /** Height at which the rider's CdA equals `cdaM2`. */
  cdaReferenceHeightCm: number;
  /**
   * CdA scales with (height / reference) ^ exponent. Frontal area alone grows roughly with
   * height^0.7; a lower value damps the effect (tall riders often sit low on the bike).
   */
  cdaHeightExponent: number;
  crr: number;
  airDensityKgM3: number;
  gravityMS2: number;
  drivetrainEfficiency: number;
  /** Extra mass that stands in for the rotational inertia of the wheels. */
  rotatingMassKg: number;
  /** Integration sub-steps per engine tick. */
  substeps: number;
  /** Speed used for the drive force P / v below this, so starting from 0 stays finite. */
  minDriveSpeedMps: number;
}

export interface SpeedInput {
  powerW: number;
  dtS: number;
  /** Grade at the rider's position. */
  gradePct: number;
  /** Extra deceleration from the virtual brake (auto-pause, SPEC §9.1); 0 when omitted. */
  brakeMps2?: number;
}

/** Turns rider power into road speed. */
export interface SpeedModel {
  update(input: SpeedInput): number;
  reset(): void;
}

/** The rider's CdA from their height, damped by `cdaHeightExponent` (SPEC §6). */
export function riderCdaM2(heightCm: number, config: PhysicsConfig): number {
  if (!(heightCm > 0) || !(config.cdaReferenceHeightCm > 0)) return config.cdaM2;
  return config.cdaM2 * Math.pow(heightCm / config.cdaReferenceHeightCm, config.cdaHeightExponent);
}

/**
 * Sum of the forces resisting motion at `speedMps` on `gradePct` (gravity, rolling, aero). Negative downhill.
 * `cdaM2` defaults to the config's reference CdA.
 */
export function resistanceForce(speedMps: number, gradePct: number, massKg: number, config: PhysicsConfig, cdaM2 = config.cdaM2): number {
  const angle = Math.atan(gradePct / 100);
  const gravity = massKg * config.gravityMS2 * Math.sin(angle);
  const rolling = config.crr * massKg * config.gravityMS2 * Math.cos(angle);
  const aero = 0.5 * config.airDensityKgM3 * cdaM2 * speedMps * speedMps;
  return gravity + rolling + aero;
}

/** Pedal power needed to hold `speedMps` steadily on `gradePct` (negative when the road does the work). */
export function requiredPower(speedMps: number, gradePct: number, massKg: number, config: PhysicsConfig, cdaM2 = config.cdaM2): number {
  const wheel = resistanceForce(speedMps, gradePct, massKg, config, cdaM2) * speedMps;
  return wheel / config.drivetrainEfficiency;
}

/** Wheel power needed to hold `speedMps` on a flat road with no wind. */
export function flatRoadPower(speedMps: number, config: PhysicsConfig): number {
  const mass = config.riderMassKg + config.bikeMassKg;
  return resistanceForce(speedMps, 0, mass, config) * speedMps;
}

/** Inverse of flatRoadPower: steady-state speed for a given pedal power, solved by bisection. */
export function steadyStateFlatSpeed(powerW: number, config: PhysicsConfig): number {
  const wheelPower = Math.max(0, powerW) * config.drivetrainEfficiency;
  if (wheelPower === 0) return 0;
  let low = 0;
  let high = 40; // m/s, far above any realistic flat-road speed
  for (let i = 0; i < 60; i++) {
    const mid = (low + high) / 2;
    if (flatRoadPower(mid, config) < wheelPower) low = mid;
    else high = mid;
  }
  return (low + high) / 2;
}

/**
 * Simple test model: speed jumps straight to the flat-road steady state.
 * No grade, no inertia. Kept for ride-engine tests.
 */
export class SteadyStateFlatSpeedModel implements SpeedModel {
  constructor(private readonly config: PhysicsConfig) {}

  update({ powerW }: SpeedInput): number {
    return steadyStateFlatSpeed(powerW, this.config);
  }

  reset(): void {}
}

/**
 * Road model (SPEC §3, §6): integrates m·dv/dt = P·η/v − F(v, grade).
 * Climbs slow you down, descents speed you up, and the bike carries momentum.
 */
export class RoadSpeedModel implements SpeedModel {
  private speedMps = 0;

  constructor(
    private readonly config: PhysicsConfig,
    /** Rider + bike mass, read on every update so settings changes apply immediately. */
    private readonly massKg: () => number,
    /** The rider's CdA, read on every update; defaults to the config's reference CdA. */
    private readonly cdaM2: () => number = () => config.cdaM2,
  ) {}

  get speed(): number {
    return this.speedMps;
  }

  update({ powerW, dtS, gradePct, brakeMps2 = 0 }: SpeedInput): number {
    if (dtS <= 0) return this.speedMps;
    const mass = this.massKg();
    const cda = this.cdaM2();
    const inertialMass = mass + this.config.rotatingMassKg;
    const steps = Math.max(1, Math.round(this.config.substeps));
    const h = dtS / steps;
    const drivePower = Math.max(0, powerW) * this.config.drivetrainEfficiency;
    let v = this.speedMps;
    for (let i = 0; i < steps; i++) {
      const drive = drivePower / Math.max(v, this.config.minDriveSpeedMps);
      const acceleration = (drive - resistanceForce(v, gradePct, mass, this.config, cda)) / inertialMass - brakeMps2;
      // No rolling backwards: a stalled bike just stops.
      v = Math.max(0, v + acceleration * h);
    }
    this.speedMps = v;
    return v;
  }

  reset(): void {
    this.speedMps = 0;
  }
}
