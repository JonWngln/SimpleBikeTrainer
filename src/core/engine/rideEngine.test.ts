import { describe, expect, it } from 'vitest';
import { testPhysics } from '../../../test/testPhysics';
import { SimHeartRate } from '../devices/sim/simHeartRate';
import { SimTrainer } from '../devices/sim/simTrainer';
import { testAutoPause } from '../../../test/testEngine';
import { RoadSpeedModel, steadyStateFlatSpeed, SteadyStateFlatSpeedModel, type PhysicsConfig, type SpeedInput } from '../physics/speedModel';
import { buildRoute, type RouteConfig } from '../route/route';
import { syntheticLoop } from '../route/synthetic';
import { ManualClock } from '../time/clock';
import { RideEngine, type EngineConfig } from './rideEngine';

const physics: PhysicsConfig = testPhysics;

const engineConfig: EngineConfig = {
  tickMs: 1000,
  powerAverageWindowS: 3,
  dataTimeoutS: 3,
  autoPause: testAutoPause,
};
const autoPauseOff: Partial<EngineConfig> = { autoPause: { ...testAutoPause, defaultEnabled: false } };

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

  it('averages power and speed over the moving time; coasting counts, pauses do not', async () => {
    const { clock, trainer, engine, snap } = await setup(autoPauseOff);
    engine.start();
    clock.advance(10_000);
    expect(snap().averagePowerW).toBeCloseTo(200);
    expect(snap().averageSpeedMps).toBeCloseTo(steadyStateFlatSpeed(200, physics));

    engine.pause();
    trainer.setRiderPower(500);
    clock.advance(30_000);
    expect(snap().averagePowerW).toBeCloseTo(200);
    engine.resume();
    trainer.setRiderPower(0);
    clock.advance(10_000);
    expect(snap().averagePowerW).toBeCloseTo(100);
    expect(snap().averageSpeedMps).toBeCloseTo(snap().distanceM / 20);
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

  it('auto-pauses once the bike stops without pedaling and resumes when pedaling again', async () => {
    const { clock, trainer, engine, snap } = await setup();
    engine.start();
    clock.advance(10_000);

    // The flat steady-state model stops at once without power.
    trainer.setCadence(0);
    clock.advance(1_000);
    expect(snap()).toMatchObject({ status: 'riding', autoPaused: true, speedMps: 0 });

    const pausedAt = snap();
    clock.advance(20_000);
    expect(snap().distanceM).toBe(pausedAt.distanceM);
    expect(snap().movingTimeS).toBe(pausedAt.movingTimeS);

    trainer.setCadence(90);
    clock.advance(1_000);
    expect(snap().autoPaused).toBe(false);
    expect(snap().distanceM).toBeGreaterThan(pausedAt.distanceM);
  });

  it('auto-pauses at the start until the rider pedals', async () => {
    const { clock, trainer, engine, snap } = await setup();
    trainer.setCadence(0);
    engine.start();
    clock.advance(5_000);
    expect(snap()).toMatchObject({ autoPaused: true, movingTimeS: 0, sampleCount: 0 });
  });

  it('reads the auto-pause setting on every tick', async () => {
    const { clock, trainer } = await setup();
    let enabled = false;
    const engine = new RideEngine({ clock, config: engineConfig, speedModel: new SteadyStateFlatSpeedModel(physics), trainer, autoPause: () => enabled });
    engine.start();
    trainer.setCadence(0);
    clock.advance(3_000);
    expect(engine.getSnapshot()).toMatchObject({ autoPaused: false, sampleCount: 3 });
    enabled = true;
    clock.advance(1_000);
    expect(engine.getSnapshot()).toMatchObject({ autoPaused: true, sampleCount: 3 });
  });

  it('does not auto-pause when disabled', async () => {
    const { clock, trainer, engine, snap } = await setup(autoPauseOff);
    engine.start();
    trainer.setCadence(0);
    clock.advance(10_000);
    expect(snap()).toMatchObject({ autoPaused: false, speedMps: 0, sampleCount: 10 });
  });

  it('treats stale device data as missing', async () => {
    const { clock, trainer, engine, snap } = await setup(autoPauseOff);
    engine.start();
    clock.advance(5_000);
    await trainer.disconnect();
    clock.advance(3_000);
    expect(snap().powerW).toBe(200);
    clock.advance(1_000);
    expect(snap()).toMatchObject({ powerW: 0, cadenceRpm: 0, speedMps: 0 });
  });

  describe('route', () => {
    const routeConfig: RouteConfig = {
      resampleSpacingM: 10,
      elevationSmoothingWindowM: 0,
      maxGradePct: 20,
      loopThresholdM: 50,
      headingLookaheadM: 30,
      minPointSpacingM: 0.5,
    };
    // ~500 m straight line north, 2 % climb; not a loop.
    const line = buildRoute(
      { name: 'line', points: Array.from({ length: 51 }, (_, i) => ({ lat: (i * 10) / 111_195, lon: 0, ele: i * 0.2 })) },
      routeConfig,
    );

    it('shows the route start before the ride begins', async () => {
      const { engine, snap } = await setup();
      expect(engine.setRoute(line)).toBe(true);
      expect(snap().route).toMatchObject({ distanceM: 0, lap: 1, lat: 0, lon: 0 });
    });

    it('moves along the route, records positions and passes grade to the speed model', async () => {
      const { clock, trainer, engine, snap } = await setup();
      const grades: number[] = [];
      const model = new SteadyStateFlatSpeedModel(physics);
      const spy = { update: (input: SpeedInput) => (grades.push(input.gradePct), model.update(input)), reset: () => {} };
      const engineWithSpy = new RideEngine({ clock, config: engineConfig, speedModel: spy, trainer });
      engineWithSpy.setRoute(line);
      engineWithSpy.start();
      clock.advance(2_000);
      expect(grades.at(-1)).toBeCloseTo(2);

      engine.setRoute(line);
      engine.start();
      clock.advance(10_000);
      const s = snap();
      expect(s.route?.distanceM).toBeCloseTo(s.distanceM);
      expect(s.route?.elevationM).toBeCloseTo(s.distanceM * 0.02, 1);
      const sample = engine.getSamples().at(-1);
      expect(sample?.lat).toBeCloseTo(s.route!.lat);
      expect(sample?.altitudeM).toBeCloseTo(s.route!.elevationM);
    });

    it('turns around at the end of an A→B route and rides back without jumping', async () => {
      const { clock, engine, snap } = await setup();
      engine.setRoute(line);
      engine.start();
      // ~9.3 m/s at 200 W → the 500 m route takes ~54 s.
      clock.advance(60_000);
      const s = snap();
      expect(s.route).toMatchObject({ lap: 2, direction: 'reverse' });
      expect(s.route?.distanceM).toBeCloseTo(2 * line.totalDistanceM - s.distanceM);
      // Riding back down the 2 % climb, heading south.
      expect(s.route?.gradePct).toBeCloseTo(-2);
      expect(s.route?.headingDeg).toBeCloseTo(180, 3);

      // The recorded track is continuous: no step is longer than one second of riding.
      const samples = engine.getSamples();
      for (let i = 1; i < samples.length; i++) {
        const a = samples[i - 1]!;
        const b = samples[i]!;
        const stepM = Math.abs(b.lat! - a.lat!) * 111_195;
        expect(stepM).toBeLessThanOrEqual(b.speedMps * 1.01);
      }
    });

    it('sums climbing only: riding back down an A→B route adds no elevation gain', async () => {
      const { clock, engine, snap } = await setup();
      engine.setRoute(line);
      engine.start();
      clock.advance(30_000);
      // Counted from the first recorded sample, like the saved ride summary.
      const firstAltitude = engine.getSamples()[0]!.altitudeM!;
      expect(snap().elevationGainM).toBeCloseTo(snap().route!.elevationM - firstAltitude, 3);
      clock.advance(60_000); // past the top (10 m) and back down
      expect(snap().route?.direction).toBe('reverse');
      // Sampled once a second, so the very top can fall between two samples.
      expect(snap().elevationGainM).toBeCloseTo(10 - firstAltitude, 1);
    });

    it('rebuilds averages and elevation gain from the samples when a ride is restored', async () => {
      const { clock, engine, snap } = await setup();
      engine.setRoute(line);
      engine.start();
      clock.advance(20_000);
      const saved = { startedAt: snap().startedAt!, snapshot: snap(), samples: [...engine.getSamples()], laps: [] };
      engine.stop();
      engine.reset();

      const restored = (await setup()).engine;
      restored.setRoute(line);
      // A checkpoint written before these fields existed.
      const { averagePowerW: _p, averageSpeedMps: _s, elevationGainM: _e, ...old } = saved.snapshot;
      expect(restored.restore({ ...saved, snapshot: old as typeof saved.snapshot })).toBe(true);
      expect(restored.getSnapshot().averagePowerW).toBeCloseTo(saved.snapshot.averagePowerW);
      expect(restored.getSnapshot().averageSpeedMps).toBeCloseTo(saved.snapshot.averageSpeedMps);
      expect(restored.getSnapshot().elevationGainM).toBeCloseTo(saved.snapshot.elevationGainM);
    });

    it('turns around again at the start and keeps counting passes', async () => {
      const { clock, engine, snap } = await setup();
      engine.setRoute(line);
      engine.start();
      clock.advance(115_000); // ~1070 m: out (500), back (500), out again
      const s = snap();
      expect(s.route).toMatchObject({ lap: 3, direction: 'forward' });
      expect(s.route?.distanceM).toBeCloseTo(s.distanceM - 2 * line.totalDistanceM);
    });

    it('wraps loops seamlessly in the forward direction', async () => {
      const { clock, engine, snap } = await setup();
      const loop = buildRoute(
        syntheticLoop({ center: { lat: 0, lon: 0 }, radiusM: 80, pointCount: 60, hills: 1, hillHeightM: 0, baseElevationM: 0 }),
        routeConfig,
      );
      engine.setRoute(loop);
      engine.start();
      clock.advance(60_000); // ~560 m on a ~500 m loop
      const s = snap();
      expect(s.route).toMatchObject({ lap: 2, direction: 'forward' });
      expect(s.route?.distanceM).toBeCloseTo(s.distanceM - loop.totalDistanceM);
    });

    it('cannot change the route during a ride', async () => {
      const { engine } = await setup();
      engine.setRoute(line);
      engine.start();
      expect(engine.setRoute(null)).toBe(false);
      expect(engine.getRoute()).toBe(line);
      engine.stop();
      expect(engine.setRoute(null)).toBe(true);
    });

    it('records null positions without a route', async () => {
      const { clock, engine } = await setup();
      engine.start();
      clock.advance(1_000);
      expect(engine.getSamples()[0]).toMatchObject({ lat: null, lon: null, altitudeM: null });
    });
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

describe('RideEngine manual laps', () => {
  it('marks laps only during a ride and clears them on a new ride', async () => {
    const { clock, engine, snap } = await setup();
    expect(engine.markLap()).toBe(false);
    engine.start();
    clock.advance(10_000);
    expect(engine.markLap()).toBe(true);
    clock.advance(5_000);
    engine.markLap();
    expect(snap().manualLap).toBe(3);
    expect(engine.getLapMarks().map((m) => Math.round(m.movingTimeS))).toEqual([10, 15]);
    engine.stop();
    expect(engine.markLap()).toBe(false);
    engine.reset();
    expect(snap().manualLap).toBe(1);
    expect(engine.getLapMarks()).toEqual([]);
  });
});

describe('RideEngine with a world (Explore)', () => {
  const testLoop = () =>
    buildRoute(syntheticLoop({ center: { lat: 0, lon: 0 }, radiusM: 80, pointCount: 60, hills: 1, hillHeightM: 0, baseElevationM: 0 }), {
      resampleSpacingM: 10,
      elevationSmoothingWindowM: 0,
      maxGradePct: 20,
      loopThresholdM: 50,
      headingLookaheadM: 30,
      minPointSpacingM: 0.5,
    });

  /** A straight road going north with a constant grade. */
  function fakeWorld(gradePct = 0) {
    let distance = 0;
    const at = (d: number) => ({ lat: 48 + d / 111_195, lon: 11, distanceM: d, elevationM: 500 + (d * gradePct) / 100, gradePct, headingDeg: 0, direction: 'forward' as const, lap: 1 });
    const world = {
      starts: 0,
      start() {
        this.starts++;
        distance = 0;
        return at(0);
      },
      advance(meters: number) {
        distance += meters;
        return at(distance);
      },
    };
    return world;
  }

  it('takes positions from the world instead of the route', async () => {
    const { clock, engine, snap } = await setup();
    engine.setRoute(testLoop());
    const world = fakeWorld();
    expect(engine.setWorld(world)).toBe(true);
    expect(engine.getRoute()).toBeNull();
    engine.start();
    expect(world.starts).toBe(1);
    clock.advance(10_000);
    expect(snap().route!.distanceM).toBeCloseTo(snap().distanceM, 6);
    expect(engine.getSamples().at(-1)!.lat).toBeCloseTo(48 + snap().distanceM / 111_195, 9);
  });

  it('feeds the world grade into the physics and counts the climb', async () => {
    const { clock, engine, snap } = await setup();
    engine.setWorld(fakeWorld(5));
    engine.start();
    clock.advance(20_000);
    expect(snap().elevationGainM).toBeGreaterThan(0);
    expect(snap().route!.gradePct).toBe(5);
  });

  it('cannot switch worlds during a ride and goes back to the route when cleared', async () => {
    const { engine } = await setup();
    const route = testLoop();
    engine.setRoute(route);
    engine.setWorld(fakeWorld());
    engine.start();
    expect(engine.setWorld(null)).toBe(false);
    engine.stop();
    engine.reset();
    expect(engine.setWorld(null)).toBe(true);
    expect(engine.getRoute()).toBe(route);
    expect(engine.getSnapshot().route!.distanceM).toBe(0);
  });
});

describe('RideEngine auto-pause with the road model (SPEC §9.1)', () => {
  /** A straight road with a constant grade, long enough to coast on. */
  function slope(gradePct: number) {
    let distance = 0;
    const at = (d: number) => ({ lat: 48 + d / 111_195, lon: 11, distanceM: d, elevationM: 500 + (d * gradePct) / 100, gradePct, headingDeg: 0, direction: 'forward' as const, lap: 1 });
    return {
      start: () => at((distance = 0)),
      advance: (meters: number) => at((distance += meters)),
    };
  }

  async function ride(gradePct: number, autoPause = true) {
    const clock = new ManualClock(1_700_000_000_000);
    const trainer = new SimTrainer(clock, {
      updateIntervalMs: 250,
      powerTimeConstantS: 0.001,
      powerNoiseW: 0,
      cadenceNoiseRpm: 0,
      initialRiderPowerW: 250,
      initialCadenceRpm: 90,
    });
    await trainer.connect();
    const engine = new RideEngine({
      clock,
      config: engineConfig,
      speedModel: new RoadSpeedModel(physics, () => physics.riderMassKg + physics.bikeMassKg),
      trainer,
      autoPause: () => autoPause,
    });
    engine.setWorld(slope(gradePct));
    engine.start();
    clock.advance(60_000);
    return { clock, trainer, engine, snap: () => engine.getSnapshot() };
  }

  it('coasts for the coast time, then brakes to a stop and pauses on the flat', async () => {
    const { clock, trainer, snap } = await ride(0);
    const cruising = snap().speedMps;
    expect(cruising).toBeGreaterThan(8);

    trainer.setCadence(0);
    clock.advance(4_000);
    // Rolling out: still moving and recording, only aero and rolling slow the bike.
    expect(snap()).toMatchObject({ autoPaused: false, sampleCount: 64 });
    expect(snap().speedMps).toBeGreaterThan(cruising - 2);

    const braking = snap().speedMps;
    clock.advance(1_000);
    expect(snap().speedMps).toBeLessThan(braking - 1.5);

    clock.advance(10_000);
    const stopped = snap();
    expect(stopped).toMatchObject({ autoPaused: true, speedMps: 0 });
    clock.advance(30_000);
    expect(snap()).toMatchObject({ distanceM: stopped.distanceM, movingTimeS: stopped.movingTimeS, sampleCount: stopped.sampleCount });

    trainer.setCadence(90);
    clock.advance(1_000);
    expect(snap().autoPaused).toBe(false);
    expect(snap().distanceM).toBeGreaterThan(stopped.distanceM);
  });

  it('coasts freely on a descent until the coast limit, then brakes and pauses', async () => {
    const { clock, trainer, snap } = await ride(-5);
    trainer.setCadence(0);
    clock.advance(119_000);
    expect(snap().autoPaused).toBe(false);
    expect(snap().speedMps).toBeGreaterThan(10);

    clock.advance(15_000);
    expect(snap()).toMatchObject({ autoPaused: true, speedMps: 0 });
  });

  it('pauses right away when the trainer data goes missing', async () => {
    const { clock, trainer, snap } = await ride(-5);
    await trainer.disconnect();
    clock.advance(3_000);
    expect(snap().autoPaused).toBe(false);
    clock.advance(1_000);
    expect(snap()).toMatchObject({ autoPaused: true, speedMps: 0 });
  });

  it('just rolls out without the brake when auto-pause is off', async () => {
    const { clock, trainer, snap } = await ride(0, false);
    trainer.setCadence(0);
    clock.advance(10_000);
    expect(snap().autoPaused).toBe(false);
    expect(snap().speedMps).toBeGreaterThan(5);
  });
});
