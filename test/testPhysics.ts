import type { PhysicsConfig } from '../src/core/physics/speedModel';

/** Fixed physics constants for tests, independent of the tunable JSON config. */
export const testPhysics: PhysicsConfig = {
  riderMassKg: 75,
  bikeMassKg: 8,
  cdaM2: 0.32,
  cdaReferenceHeightCm: 180,
  cdaHeightExponent: 0.4,
  crr: 0.004,
  airDensityKgM3: 1.225,
  gravityMS2: 9.81,
  drivetrainEfficiency: 0.975,
  rotatingMassKg: 1.2,
  substeps: 10,
  minDriveSpeedMps: 1,
};
