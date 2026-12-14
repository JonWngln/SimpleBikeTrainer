import { describe, expect, it } from 'vitest';
import { SimHeartRate } from '../devices/sim/simHeartRate';
import { SimTrainer } from '../devices/sim/simTrainer';
import { steadyStateFlatSpeed, SteadyStateFlatSpeedModel, type PhysicsConfig } from '../physics/speedModel';
import { ManualClock } from '../time/clock';
import { RideEngine, type EngineConfig } from './rideEngine';

const physics: PhysicsConfig = {
  riderMassKg: 75,
  bikeMassKg: 8,
  cdaM2: 0.32,
  crr: 0.004,
  airDensityKgM3: 1.225,
  gravityMS2: 9.81,
  drivetrainEfficiency: 0.975,
};

const engineConfig: EngineConfig = {
  tickMs: 1000,
  powerAverageWindowS: 3,
  dataTimeoutS: 3,
  autoPause: { enabled: true, zeroForS: 3 },
};

async function setup(overrides: Partial<EngineConfig> = {}) {
  const clock = new ManualClock(1_700_000_000_000);
  const trainer = new SimTrainer(clock, {
    updateIntervalMs: 250,
    // Effectively no lag so expected values are exact.
    powerTimeConstantS: 0.001,
    powerNoiseW: 0,
    cadenceNoiseRpm: 0,
    initialRiderPowerW: 200,
    initialCadenceRpm: 90,
  });
  const heartRate = new SimHeartRate(
    clock,
    { updateIntervalMs: 1000, restBpm: 60, maxBpm: 180, powerAtMaxW: 400, timeConstantS: 0.001 },
    () => trainer.riderPower,
  );
  await trainer.connect();
  await heartRate.connect();
  const engine = new RideEngine({
    clock,
    config: { ...engineConfig, ...overrides },
    speedModel: new SteadyStateFlatSpeedModel(physics),
    trainer,
    heartRate,
  });
  return { clock, trainer, engine, snap: () => engine.getSnapshot() };
}

describe('RideEngine', () => {
  it('starts idle and does nothing until started', async () => {
    const { clock, snap } = await setup();
    clock.advance(10_000);
    expect(snap()).toMatchObject({ status: 'idle', distanceM: 0, sampleCount: 0 });
  });

  it('records one sample per second and integrates distance', async () => {
    const { clock, engine, snap } = await setup();
    engine.start();
    clock.advance(60_000);

    const expectedSpeed = steadyStateFlatSpeed(200, physics);
    const s = snap();
    expect(s.status).toBe('riding');
    expect(s.sampleCount).toBe(60);
    expect(s.movingTimeS).toBeCloseTo(60);
    expect(s.elapsedTimeS).toBeCloseTo(60);
    expect(s.powerW).toBe(200);
    expect(s.cadenceRpm).toBe(90);
    expect(s.heartRateBpm).toBe(120);
    expect(s.speedMps).toBeCloseTo(expectedSpeed);
    expect(s.distanceM).toBeCloseTo(expectedSpeed * 60);

    const samples = engine.getSamples();
    expect(samples).toHaveLength(60);
    expect(samples[0]?.timestamp).toBe(1_700_000_001_000);
    expect(samples.at(-1)?.distanceM).toBeCloseTo(s.distanceM);
  });

  it('averages power over the configured window', async () => {
    const { clock, trainer, engine, snap } = await setup();
    engine.start();
    clock.advance(5_000);
    trainer.setRiderPower(300);
    clock.advance(1_000);
    expect(snap().powerAvgW).toBeCloseTo((200 + 200 + 300) / 3);
    clock.advance(2_000);
    expect(snap().powerAvgW).toBeCloseTo(300);
  });

  it('manual pause stops distance and moving time but not elapsed time', async () => {
    const { clock, engine, snap } = await setup();
    engine.start();
    clock.advance(10_000);
    const before = snap();

    engine.pause();
    clock.advance(30_000);
    expect(snap()).toMatchObject({ status: 'paused', distanceM: before.distanceM, movingTimeS: before.movingTimeS });
    expect(snap().elapsedTimeS).toBeCloseTo(40);

    engine.resume();
    clock.advance(10_000);
    expect(snap().movingTimeS).toBeCloseTo(20);
    expect(snap().sampleCount).toBe(20);
  });

  it('auto-pauses after the configured time without pedaling and resumes when pedaling again', async () => {
    const { clock, trainer, engine, snap } = await setup();
    engine.start();
    clock.advance(10_000);

    trainer.setCadence(0);
    clock.advance(2_000);
    expect(snap().autoPaused).toBe(false);
    clock.advance(1_000);
    expect(snap().autoPaused).toBe(true);

    const pausedAt = snap();
    clock.advance(20_000);
    expect(snap().distanceM).toBe(pausedAt.distanceM);
    expect(snap().movingTimeS).toBe(pausedAt.movingTimeS);

    trainer.setCadence(90);
    clock.advance(1_000);
    expect(snap().autoPaused).toBe(false);
    expect(snap().distanceM).toBeGreaterThan(pausedAt.distanceM);
  });

  it('does not auto-pause when disabled', async () => {
    const { clock, trainer, engine, snap } = await setup({ autoPause: { enabled: false, zeroForS: 3 } });
    engine.start();
    trainer.setCadence(0);
    clock.advance(10_000);
    expect(snap()).toMatchObject({ autoPaused: false, speedMps: 0, sampleCount: 10 });
  });

  it('treats stale device data as missing', async () => {
    const { clock, trainer, engine, snap } = await setup({ autoPause: { enabled: false, zeroForS: 3 } });
    engine.start();
    clock.advance(5_000);
    await trainer.disconnect();
    clock.advance(3_000);
    expect(snap().powerW).toBe(200);
    clock.advance(1_000);
    expect(snap()).toMatchObject({ powerW: 0, cadenceRpm: 0, speedMps: 0 });
  });

  it('stop finishes the ride and freezes the snapshot; reset returns to idle', async () => {
    const { clock, engine, snap } = await setup();
    const notifications: string[] = [];
    engine.subscribe(() => notifications.push(snap().status));

    engine.start();
    clock.advance(5_000);
    engine.stop();
    const finished = snap();
    clock.advance(5_000);

    expect(snap()).toBe(finished);
    expect(finished.status).toBe('finished');
    expect(engine.getSamples()).toHaveLength(5);
    expect(notifications.at(0)).toBe('riding');
    expect(notifications.at(-1)).toBe('finished');

    engine.reset();
    expect(snap()).toMatchObject({ status: 'idle', sampleCount: 0 });
    expect(engine.getSamples()).toHaveLength(0);
  });
});
