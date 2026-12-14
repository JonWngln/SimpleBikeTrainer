export interface PhysicsConfig {
  riderMassKg: number;
  bikeMassKg: number;
  cdaM2: number;
  crr: number;
  airDensityKgM3: number;
  gravityMS2: number;
  drivetrainEfficiency: number;
}

export interface SpeedInput {
  powerW: number;
  dtS: number;
  /** Grade at the rider's position. Ignored by the milestone-1 flat model. */
  gradePct: number;
}

/** Turns rider power into road speed. Swapped for the full dynamic model in milestone 4. */
export interface SpeedModel {
  update(input: SpeedInput): number;
  reset(): void;
}

/** Wheel power needed to hold `speedMps` on a flat road with no wind. */
export function flatRoadPower(speedMps: number, config: PhysicsConfig): number {
  const mass = config.riderMassKg + config.bikeMassKg;
  const rolling = config.crr * mass * config.gravityMS2;
  const aero = 0.5 * config.airDensityKgM3 * config.cdaM2 * speedMps * speedMps;
  return (rolling + aero) * speedMps;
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
 * Milestone-1 placeholder: speed jumps straight to the flat-road steady state.
 * No grade, no inertia; good enough to drive the ride engine with the simulator.
 */
export class SteadyStateFlatSpeedModel implements SpeedModel {
  constructor(private readonly config: PhysicsConfig) {}

  update({ powerW }: SpeedInput): number {
    return steadyStateFlatSpeed(powerW, this.config);
  }

  reset(): void {}
}
