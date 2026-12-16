import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { testPhysics } from '../../../test/testPhysics';
import { SimTrainer } from '../devices/sim/simTrainer';
import { RideEngine } from '../engine/rideEngine';
import { SteadyStateFlatSpeedModel } from '../physics/speedModel';
import { buildRoute } from '../route/route';
import { syntheticLoop } from '../route/synthetic';
import { SbtDatabase } from '../storage/db';
import { ManualClock } from '../time/clock';
import { RideRecorder, rideName } from './recorder';
import { RideHistory } from './rideHistory';

const route = buildRoute(
  syntheticLoop({ center: { lat: 47, lon: 8 }, radiusM: 500, pointCount: 80, hills: 1, hillHeightM: 20, baseElevationM: 400 }, 'Test loop'),
  { resampleSpacingM: 10, elevationSmoothingWindowM: 50, maxGradePct: 20, loopThresholdM: 50, headingLookaheadM: 40, minPointSpacingM: 0.5 },
);

let counter = 0;
const dbs: SbtDatabase[] = [];
afterEach(async () => {
  for (const db of dbs.splice(0)) await db.delete();
});

/** One "app session" on a shared database: engine, sim trainer, recorder. */
async function session(db: SbtDatabase, start = 1_800_000_000_000) {
  const clock = new ManualClock(start);
  const trainer = new SimTrainer(clock, {
    updateIntervalMs: 250,
    powerTimeConstantS: 0.001,
    powerNoiseW: 0,
    cadenceNoiseRpm: 0,
    initialRiderPowerW: 200,
    initialCadenceRpm: 90,
  });
  await trainer.connect();
  const engine = new RideEngine({
    clock,
    config: { tickMs: 1000, powerAverageWindowS: 3, dataTimeoutS: 3, autoPause: { enabled: true, zeroForS: 3 } },
    speedModel: new SteadyStateFlatSpeedModel(testPhysics),
    trainer,
  });
  engine.setRoute(route);
  const history = new RideHistory(db);
  const recorder = new RideRecorder(engine, clock, history, { checkpointIntervalS: 10 }, async () => ({ id: 7, name: 'Test loop' }));
  await recorder.init();
  /** Let queued IndexedDB writes finish. */
  const settle = async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await recorder.idle();
  };
  return { clock, engine, history, recorder, settle };
}

function database() {
  const db = new SbtDatabase(`recorder-test-${counter++}`);
  dbs.push(db);
  return db;
}

describe('RideRecorder', () => {
  it('saves a finished ride with summary and laps, and clears the checkpoint', async () => {
    const { clock, engine, history, recorder, settle } = await session(database());
    engine.start();
    await settle();
    clock.advance(30_000);
    engine.markLap();
    clock.advance(30_000);
    engine.stop();
    await settle();

    const [ride] = await history.list();
    expect(ride).toMatchObject({ name: rideName('Test loop'), routeName: 'Test loop', sampleCount: 60 });
    expect(ride!.summary.movingTimeS).toBeCloseTo(60);
    expect(ride!.summary.avgPowerW).toBeCloseTo(200);
    expect(recorder.getSnapshot().lastSavedRideId).toBe(ride!.id);
    const stored = await history.get(ride!.id);
    expect(stored!.data.samples).toHaveLength(60);
    expect(stored!.data.laps).toHaveLength(1);
    expect(await history.loadCheckpoint()).toBeNull();
  });

  it('checkpoints the ride in progress every interval', async () => {
    const { clock, engine, history, settle } = await session(database());
    engine.start();
    await settle();
    clock.advance(25_000);
    await settle();
    const checkpoint = await history.loadCheckpoint();
    expect(checkpoint?.samples).toHaveLength(20);
    expect(checkpoint).toMatchObject({ routeId: 7, routeName: 'Test loop' });
  });

  it('offers an interrupted ride after a restart and can save it', async () => {
    const db = database();
    const first = await session(db);
    first.engine.start();
    await first.settle();
    first.clock.advance(65_000);
    await first.settle(); // the "crash": no stop()

    const second = await session(db, 1_800_000_500_000);
    const interrupted = second.recorder.getSnapshot().interrupted;
    expect(interrupted?.samples).toHaveLength(60);
    await second.recorder.saveInterrupted();
    const [ride] = await second.history.list();
    expect(ride!.sampleCount).toBe(60);
    expect(second.recorder.getSnapshot().interrupted).toBeNull();
    expect(await second.history.loadCheckpoint()).toBeNull();
  });

  it('resumes an interrupted ride where it left off', async () => {
    const db = database();
    const first = await session(db);
    first.engine.start();
    await first.settle();
    first.clock.advance(65_000);
    await first.settle();
    const saved = (await first.history.loadCheckpoint())!;

    const second = await session(db, saved.savedAt + 120_000);
    expect(second.recorder.resumeInterrupted()).toBe(true);
    const resumed = second.engine.getSnapshot();
    expect(resumed.status).toBe('paused');
    expect(resumed.distanceM).toBeCloseTo(saved.snapshot.distanceM);
    expect(resumed.route!.distanceM).toBeCloseTo(saved.snapshot.route!.distanceM);
    expect(resumed.elapsedTimeS).toBeGreaterThan(saved.snapshot.elapsedTimeS + 100);

    second.engine.resume();
    second.clock.advance(10_000);
    second.engine.stop();
    await second.settle();
    const [ride] = await second.history.list();
    expect(ride!.sampleCount).toBe(70);
    expect(ride!.summary.movingTimeS).toBeCloseTo(70);
  });

  it('keeps an interrupted ride when a new one is started instead', async () => {
    const db = database();
    const first = await session(db);
    first.engine.start();
    await first.settle();
    first.clock.advance(20_000);
    await first.settle();

    const second = await session(db, 1_800_001_000_000);
    second.engine.start();
    await second.settle();
    second.clock.advance(5_000);
    second.engine.stop();
    await second.settle();
    expect((await second.history.list()).map((r) => r.sampleCount)).toEqual([5, 20]);
  });

  it('can discard an interrupted ride', async () => {
    const db = database();
    const first = await session(db);
    first.engine.start();
    await first.settle();
    first.clock.advance(20_000);
    await first.settle();
    const second = await session(db, 1_800_001_000_000);
    await second.recorder.discardInterrupted();
    expect(second.recorder.getSnapshot().interrupted).toBeNull();
    expect(await second.history.loadCheckpoint()).toBeNull();
    expect(await second.history.list()).toEqual([]);
  });
});
