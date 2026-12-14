import { describe, expect, it } from 'vitest';
import { testPhysics } from '../../../test/testPhysics';
import { SimTrainer } from '../devices/sim/simTrainer';
import { RideEngine } from '../engine/rideEngine';
import { buildDrivetrain, gearSpeedMps } from '../physics/drivetrain';
import { RoadSpeedModel } from '../physics/speedModel';
import { buildRoute } from '../route/route';
import { ManualClock } from '../time/clock';
import { TrainerControl } from './trainerControl';
import { VirtualShifting, type VirtualShiftingConfig } from './virtualShifting';
import { WattLock } from './wattLock';

const shiftingConfig: VirtualShiftingConfig = {
  wheelCircumferenceM: 2.1,
  startRatio: 2.5,
  longPressGears: 3,
  targetSmoothingS: 1.5,
  maxTargetW: 1000,
  floorW: 30,
  lowCadenceRpm: 40,
  gradeScale: 1,
  freewheelMarginPct: 3,
};

/** Closed loop: engine → shifting target → simulated ERG trainer (with lag) → power → road model. */
async function ride(cadenceRpm: number) {
  const clock = new ManualClock(0);
  const trainer = new SimTrainer(clock, {
    updateIntervalMs: 250,
    powerTimeConstantS: 1.2,
    powerNoiseW: 0,
    cadenceNoiseRpm: 0,
    initialRiderPowerW: 150,
    initialCadenceRpm: cadenceRpm,
  });
  await trainer.connect();
  const massKg = () => 83;
  const engine = new RideEngine({
    clock,
    config: { tickMs: 1000, powerAverageWindowS: 3, dataTimeoutS: 3, autoPause: { enabled: true, zeroForS: 3 } },
    speedModel: new RoadSpeedModel(testPhysics, massKg),
    trainer,
  });
  const shifting = new VirtualShifting(
    shiftingConfig,
    testPhysics,
    buildDrivetrain({ id: 'v', name: 'Virtual', kind: 'virtual', count: 24, minRatio: 0.9, maxRatio: 4.8 }),
  );
  const wattLock = new WattLock({ stepW: 5, largeStepW: 50, minW: 50, maxW: 1500, roundToW: 5, fallbackTargetW: 150 }, () => 0);
  const control = new TrainerControl({ clock, config: { minChangeW: 2 }, ride: engine, wattLock, shifting, massKg });
  control.setTrainer(trainer);
  return { clock, trainer, engine, shifting, control };
}

describe('virtual shifting ride', () => {
  it('converges to the gear speed on the flat', async () => {
    const { clock, engine, shifting } = await ride(90);
    engine.start();
    clock.advance(180_000);
    const expected = gearSpeedMps(90, shifting.getSnapshot().ratio, shiftingConfig.wheelCircumferenceM);
    expect(engine.getSnapshot().speedMps).toBeCloseTo(expected, 0);
  });

  it('shifting harder raises power and speed', async () => {
    const { clock, engine, shifting } = await ride(90);
    engine.start();
    clock.advance(120_000);
    const before = engine.getSnapshot();
    shifting.shift(3);
    clock.advance(120_000);
    const after = engine.getSnapshot();
    expect(after.powerAvgW).toBeGreaterThan(before.powerAvgW + 30);
    expect(after.speedMps).toBeGreaterThan(before.speedMps);
  });

  it('a climb costs more power at the same gear and cadence', async () => {
    const { clock, engine } = await ride(90);
    // ~11 m per step north, 0.6 m up: a steady ~5 % ramp.
    const climb = buildRoute(
      { name: 'Ramp', points: Array.from({ length: 200 }, (_, i) => ({ lat: 46 + i * 0.0001, lon: 8, ele: 500 + i * 0.6 })) },
      { resampleSpacingM: 10, elevationSmoothingWindowM: 50, maxGradePct: 20, loopThresholdM: 50, headingLookaheadM: 40, minPointSpacingM: 0.5 },
    );
    const flat = await ride(90);
    flat.engine.start();
    flat.clock.advance(60_000);

    engine.setRoute(climb);
    engine.start();
    clock.advance(60_000);
    expect(engine.getSnapshot().route!.gradePct).toBeGreaterThan(3);
    expect(engine.getSnapshot().powerAvgW).toBeGreaterThan(flat.engine.getSnapshot().powerAvgW + 80);
  });
});
