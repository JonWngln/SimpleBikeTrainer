import { describe, expect, it } from 'vitest';
import { flatRoadPower, steadyStateFlatSpeed, type PhysicsConfig } from './speedModel';

const config: PhysicsConfig = {
  riderMassKg: 75,
  bikeMassKg: 8,
  cdaM2: 0.32,
  crr: 0.004,
  airDensityKgM3: 1.225,
  gravityMS2: 9.81,
  drivetrainEfficiency: 0.975,
};

describe('steadyStateFlatSpeed', () => {
  it('is 0 for no power', () => {
    expect(steadyStateFlatSpeed(0, config)).toBe(0);
    expect(steadyStateFlatSpeed(-50, config)).toBe(0);
  });

  it('inverts flatRoadPower (including drivetrain loss)', () => {
    for (const power of [50, 150, 250, 400, 1000]) {
      const speed = steadyStateFlatSpeed(power, config);
      expect(flatRoadPower(speed, config)).toBeCloseTo(power * config.drivetrainEfficiency, 3);
    }
  });

  it('gives plausible road speeds', () => {
    const kmh = (power: number) => steadyStateFlatSpeed(power, config) * 3.6;
    expect(kmh(200)).toBeGreaterThan(31);
    expect(kmh(200)).toBeLessThan(36);
    expect(kmh(100)).toBeLessThan(kmh(200));
  });
});
