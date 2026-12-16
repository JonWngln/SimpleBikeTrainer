import { describe, expect, it } from 'vitest';
import { testPhysics } from '../../../test/testPhysics';
import { flatRoadPower, requiredPower, riderCdaM2, RoadSpeedModel, steadyStateFlatSpeed, type PhysicsConfig, type SpeedInput } from './speedModel';

const config: PhysicsConfig = testPhysics;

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

describe('requiredPower', () => {
  const mass = 83;
  it('matches flatRoadPower on the flat (pedal side, before drivetrain loss)', () => {
    expect(requiredPower(10, 0, mass, config) * config.drivetrainEfficiency).toBeCloseTo(flatRoadPower(10, config), 6);
  });

  it('needs far more power uphill and goes negative on steep descents', () => {
    expect(requiredPower(4, 8, mass, config)).toBeGreaterThan(250);
    expect(requiredPower(10, -8, mass, config)).toBeLessThan(0);
  });
});

describe('riderCdaM2', () => {
  it('is the configured CdA at the reference height', () => {
    expect(riderCdaM2(config.cdaReferenceHeightCm, config)).toBeCloseTo(config.cdaM2, 10);
  });

  it('grows with height, damped by the exponent', () => {
    const tall = riderCdaM2(195, config);
    expect(tall).toBeGreaterThan(config.cdaM2);
    expect(tall).toBeLessThan(config.cdaM2 * 1.05);
    expect(riderCdaM2(165, config)).toBeLessThan(config.cdaM2);
  });

  it('ignores height when the exponent is 0', () => {
    expect(riderCdaM2(200, { ...config, cdaHeightExponent: 0 })).toBe(config.cdaM2);
  });
});

describe('RoadSpeedModel', () => {
  const settle = (model: RoadSpeedModel, input: Omit<SpeedInput, 'dtS'>, seconds = 300) => {
    let v = 0;
    for (let t = 0; t < seconds; t++) v = model.update({ ...input, dtS: 1 });
    return v;
  };

  it('accelerates gradually instead of jumping to speed', () => {
    const model = new RoadSpeedModel(config, () => 83);
    const first = model.update({ powerW: 200, gradePct: 0, dtS: 1 });
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(steadyStateFlatSpeed(200, config) / 2);
  });

  it('settles at the flat-road steady state', () => {
    const model = new RoadSpeedModel(config, () => 83);
    expect(settle(model, { powerW: 200, gradePct: 0 })).toBeCloseTo(steadyStateFlatSpeed(200, config), 2);
  });

  it('settles at the speed where required power equals pedal power on a climb', () => {
    const model = new RoadSpeedModel(config, () => 83);
    const v = settle(model, { powerW: 250, gradePct: 6 });
    expect(requiredPower(v, 6, 83, config)).toBeCloseTo(250, 0);
    expect(v * 3.6).toBeGreaterThan(10);
    expect(v * 3.6).toBeLessThan(16);
  });

  it('rolls downhill without pedaling and stops on a climb', () => {
    const down = new RoadSpeedModel(config, () => 83);
    expect(settle(down, { powerW: 0, gradePct: -6 }) * 3.6).toBeGreaterThan(50);
    const up = new RoadSpeedModel(config, () => 83);
    settle(up, { powerW: 200, gradePct: 0 }, 60);
    expect(settle(up, { powerW: 0, gradePct: 5 }, 60)).toBe(0);
  });

  it('is slower uphill for a heavier rider', () => {
    const light = settle(new RoadSpeedModel(config, () => 70), { powerW: 250, gradePct: 8 });
    const heavy = settle(new RoadSpeedModel(config, () => 100), { powerW: 250, gradePct: 8 });
    expect(heavy).toBeLessThan(light);
  });

  it('is a little slower on the flat for a taller rider (larger CdA)', () => {
    const reference = settle(new RoadSpeedModel(config, () => 83), { powerW: 250, gradePct: 0 });
    const tall = settle(new RoadSpeedModel(config, () => 83, () => riderCdaM2(195, config)), { powerW: 250, gradePct: 0 });
    expect(tall).toBeLessThan(reference);
    // Damped on purpose: 15 cm taller costs only around 1 % of speed.
    expect(tall / reference).toBeGreaterThan(0.98);
  });

  it('resets to standstill', () => {
    const model = new RoadSpeedModel(config, () => 83);
    settle(model, { powerW: 200, gradePct: 0 }, 10);
    model.reset();
    expect(model.speed).toBe(0);
  });
});
