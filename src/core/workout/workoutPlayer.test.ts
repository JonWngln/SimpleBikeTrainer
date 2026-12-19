import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { testPhysics } from '../../../test/testPhysics';
import { FakeRide } from '../../../test/fakeRide';
import { TrainerControl } from '../control/trainerControl';
import { VirtualShifting } from '../control/virtualShifting';
import { WattLock } from '../control/wattLock';
import type { ResistanceCommand, Trainer } from '../devices/types';
import { buildDrivetrain } from '../physics/drivetrain';
import { SbtDatabase } from '../storage/db';
import { ManualClock } from '../time/clock';
import { WorkoutLibrary } from './workoutLibrary';
import { WorkoutPlayer, type WorkoutConfig } from './workoutPlayer';
import { parseZwo } from './zwo';

const config: WorkoutConfig = { intensityStepPct: 5, minIntensityPct: 50, maxIntensityPct: 150, messageDurationS: 10 };

const ZWO = `<workout_file><name>Test</name><workout>
  <Warmup Duration="100" PowerLow="0.5" PowerHigh="1.0"/>
  <SteadyState Duration="60" Power="1.0" Cadence="95"><textevent timeoffset="5" message="Hold"/></SteadyState>
  <FreeRide Duration="30"/>
  <SteadyState Duration="40" Power="0.6"/>
</workout></workout_file>`;

function setup() {
  const ride = new FakeRide();
  const player = new WorkoutPlayer(ride, config, () => 200);
  player.load(parseZwo(ZWO));
  return { ride, player };
}

describe('WorkoutPlayer', () => {
  it('waits for the ride to start, then follows moving time', () => {
    const { ride, player } = setup();
    expect(player.getSnapshot().status).toBe('ready');
    ride.set({ status: 'riding', movingTimeS: 0 });
    expect(player.getSnapshot()).toMatchObject({ status: 'running', stepIndex: 0, targetW: 100 }); // 0.5 × 200 W
    ride.ride(50);
    expect(player.getSnapshot()).toMatchObject({ stepIndex: 0, stepElapsedS: 50, stepRemainingS: 50, targetW: 150 }); // ramp halfway
    ride.set({ status: 'paused' });
    expect(player.getSnapshot().elapsedS).toBe(50); // no moving time while paused
  });

  it('shows cadence and text events of the current step', () => {
    const { ride, player } = setup();
    ride.set({ status: 'riding' });
    ride.ride(106);
    expect(player.getSnapshot()).toMatchObject({ stepIndex: 1, targetW: 200, cadenceRpm: 95, message: 'Hold' });
    ride.ride(10);
    expect(player.getSnapshot().message).toBeNull();
  });

  it('releases the target in free-ride steps', () => {
    const { ride, player } = setup();
    ride.set({ status: 'riding' });
    ride.ride(165);
    expect(player.getSnapshot()).toMatchObject({ stepIndex: 2, targetW: null, lastTargetW: 200 });
    expect(player.freeRiding).toBe(true);
  });

  it('scales targets by intensity in 5 % steps, within limits', () => {
    const { ride, player } = setup();
    ride.set({ status: 'riding' });
    ride.ride(110);
    player.adjustIntensity(1);
    expect(player.getSnapshot()).toMatchObject({ intensityPct: 105, targetW: 210 });
    player.adjustIntensity(-20);
    expect(player.getSnapshot()).toMatchObject({ intensityPct: 50, targetW: 100 });
  });

  it('skips to the next step', () => {
    const { ride, player } = setup();
    ride.set({ status: 'riding' });
    ride.ride(10);
    player.skipStep();
    expect(player.getSnapshot()).toMatchObject({ stepIndex: 1, stepElapsedS: 0, elapsedS: 100 });
    ride.ride(1);
    expect(player.getSnapshot().stepElapsedS).toBe(1);
  });

  it('finishes once, with the last target', () => {
    const { ride, player } = setup();
    const finished: (number | null)[] = [];
    player.onFinish((s) => finished.push(s.lastTargetW));
    ride.set({ status: 'riding' });
    ride.ride(229);
    expect(player.getSnapshot()).toMatchObject({ status: 'running', stepIndex: 3, targetW: 120 });
    ride.ride(5);
    expect(player.getSnapshot()).toMatchObject({ status: 'finished', targetW: null });
    expect(finished).toEqual([120]);
  });

  it('stops with the ride and forgets the workout for the next one', () => {
    const { ride, player } = setup();
    const finished: unknown[] = [];
    player.onFinish((s) => finished.push(s));
    ride.set({ status: 'riding' });
    ride.ride(20);
    ride.set({ status: 'finished' });
    expect(player.getSnapshot()).toMatchObject({ status: 'finished', targetW: null });
    expect(finished).toEqual([]);
    ride.set({ status: 'idle', movingTimeS: 0 });
    expect(player.getSnapshot()).toMatchObject({ status: 'none', workout: null });
  });
});

describe('WorkoutPlayer during a ride', () => {
  function freeRide() {
    const ride = new FakeRide();
    const player = new WorkoutPlayer(ride, config, () => 200);
    const starts: number[] = [];
    player.onStartMidRide(() => starts.push(ride.getSnapshot().movingTimeS));
    return { ride, player, starts };
  }

  it('starts at the current moving time with fresh intensity and ERG', () => {
    const { ride, player, starts } = freeRide();
    ride.set({ status: 'riding' });
    ride.ride(600);
    expect(player.start(parseZwo(ZWO))).toBe(true);
    expect(player.getSnapshot()).toMatchObject({ status: 'running', elapsedS: 0, stepIndex: 0, targetW: 100, intensityPct: 100, ergEnabled: true });
    expect(starts).toEqual([600]);
    ride.ride(50);
    expect(player.getSnapshot()).toMatchObject({ elapsedS: 50, targetW: 150 });
  });

  it('starts while paused and holds until the ride moves', () => {
    const { ride, player } = freeRide();
    ride.set({ status: 'riding' });
    ride.ride(30);
    ride.set({ status: 'paused' });
    expect(player.start(parseZwo(ZWO))).toBe(true);
    expect(player.getSnapshot().elapsedS).toBe(0);
    ride.set({ status: 'riding' });
    ride.ride(10);
    expect(player.getSnapshot().elapsedS).toBe(10);
  });

  it('refuses to start outside a ride or while another workout runs', () => {
    const { ride, player, starts } = freeRide();
    expect(player.start(parseZwo(ZWO))).toBe(false);
    ride.set({ status: 'riding' });
    expect(player.start(parseZwo(ZWO))).toBe(true);
    expect(player.start(parseZwo(ZWO))).toBe(false);
    expect(starts).toHaveLength(1);
    ride.set({ status: 'finished' });
    expect(player.start(parseZwo(ZWO))).toBe(false);
  });

  it('ends early like a finished workout, then a next one can start', () => {
    const { ride, player } = freeRide();
    const finished: unknown[] = [];
    player.onFinish((s) => finished.push(s.lastTargetW));
    ride.set({ status: 'riding' });
    player.start(parseZwo(ZWO));
    ride.ride(120);
    player.stop();
    expect(player.getSnapshot()).toMatchObject({ status: 'finished', targetW: null });
    expect(finished).toEqual([200]);
    expect(player.start(parseZwo(ZWO))).toBe(true);
    expect(player.getSnapshot()).toMatchObject({ status: 'running', elapsedS: 0 });
  });

  it('does not announce a workout chosen for the start of the ride as a mid-ride start', () => {
    const { ride, player, starts } = freeRide();
    player.load(parseZwo(ZWO));
    ride.set({ status: 'riding' });
    expect(player.running).toBe(true);
    expect(starts).toEqual([]);
  });
});

describe('TrainerControl with a workout', () => {
  it('uses the workout target, shifting in free-ride steps, and beats the watt lock', () => {
    const clock = new ManualClock(1000);
    const ride = new FakeRide();
    const player = new WorkoutPlayer(ride, config, () => 200);
    player.load(parseZwo(ZWO));
    const wattLock = new WattLock({ stepW: 5, largeStepW: 50, minW: 50, maxW: 1000, roundToW: 5, fallbackTargetW: 150 }, () => 200);
    const shifting = new VirtualShifting(
      { wheelCircumferenceM: 2.1, startRatio: 2, longPressGears: 3, targetSmoothingS: 0, maxTargetW: 800, floorW: 30, lowCadenceRpm: 40, gradeScale: 1, freewheelMarginPct: 3 },
      testPhysics,
      buildDrivetrain({ id: 'v', name: 'V', kind: 'virtual', count: 9, minRatio: 1, maxRatio: 3 }),
    );
    const control = new TrainerControl({ clock, config: { minChangeW: 3 }, ride, wattLock, shifting, massKg: () => 83, workout: player });
    const sent: (number | null)[] = [];
    control.setTrainer({
      setResistance: async (command: ResistanceCommand) => void sent.push(command.kind === 'erg' ? command.watts : null),
    } as unknown as Trainer);

    const tick = (n = 1) => {
      for (let i = 0; i < n; i++) {
        clock.advance(1000);
        ride.ride(1);
      }
    };
    ride.set({ status: 'riding' });
    expect(control.getSnapshot()).toEqual({ mode: 'workout', targetW: 100, gradePct: null });
    wattLock.enable(300);
    expect(control.getSnapshot()).toEqual({ mode: 'workout', targetW: 100, gradePct: null });
    tick(2);
    expect(control.getSnapshot().targetW).toBe(102); // ramp: +1 W/s, sent every change
    tick(170); // free-ride step: the watt lock (still on here) or shifting takes over
    expect(control.getSnapshot()).toEqual({ mode: 'wattLock', targetW: 300, gradePct: null });
    wattLock.disable();
    expect(control.getSnapshot().mode).toBe('shifting');
    ride.set({ status: 'paused' });
    expect(control.getSnapshot()).toEqual({ mode: 'off', targetW: null, gradePct: null });
    expect(sent.at(-1)).toBeNull();
  });
});

describe('WorkoutLibrary', () => {
  const dbs: SbtDatabase[] = [];
  afterEach(async () => {
    for (const db of dbs.splice(0)) await db.delete();
  });

  it('imports, lists, loads and seeds samples once', async () => {
    const db = new SbtDatabase('workout-library-test');
    dbs.push(db);
    const library = new WorkoutLibrary(db);
    const samples = [{ fileName: 'sample.zwo', xml: ZWO }];
    await library.seedBuiltIn(samples);
    const own = await library.importZwo('my-intervals.zwo', ZWO.replace('<name>Test</name>', ''));
    expect(own).toMatchObject({ name: 'my-intervals', totalDurationS: 230, builtIn: false });
    const list = await library.list();
    expect(list.map((w) => [w.name, w.builtIn])).toEqual([
      ['Test', true],
      ['my-intervals', false],
    ]);
    expect((await library.load(own.id))?.steps).toHaveLength(4);

    await library.remove(list[0]!.id);
    await library.seedBuiltIn(samples); // a deleted sample stays deleted
    expect((await library.list()).map((w) => w.name)).toEqual(['my-intervals']);
  });
});

describe('ERG switch', () => {
  it('keeps the workout running but hands resistance to shifting when ERG is off', () => {
    const clock = new ManualClock(1000);
    const ride = new FakeRide();
    const player = new WorkoutPlayer(ride, config, () => 200);
    player.load(parseZwo(ZWO));
    const wattLock = new WattLock({ stepW: 5, largeStepW: 50, minW: 50, maxW: 1000, roundToW: 5, fallbackTargetW: 150 }, () => 200);
    const shifting = new VirtualShifting(
      { wheelCircumferenceM: 2.1, startRatio: 2, longPressGears: 3, targetSmoothingS: 0, maxTargetW: 800, floorW: 30, lowCadenceRpm: 40, gradeScale: 1, freewheelMarginPct: 3 },
      testPhysics,
      buildDrivetrain({ id: 'v', name: 'V', kind: 'virtual', count: 9, minRatio: 1, maxRatio: 3 }),
    );
    const control = new TrainerControl({ clock, config: { minChangeW: 3 }, ride, wattLock, shifting, massKg: () => 83, workout: player });
    ride.set({ status: 'riding' });
    expect(player.ergActive).toBe(true);
    expect(control.getSnapshot().mode).toBe('workout');

    player.toggleErg();
    expect(player.ergActive).toBe(false);
    expect(control.getSnapshot().mode).toBe('shifting');
    clock.advance(1000);
    ride.ride(10);
    expect(player.getSnapshot()).toMatchObject({ status: 'running', elapsedS: 10, targetW: 110, ergEnabled: false });

    player.setErg(true);
    expect(control.getSnapshot()).toEqual({ mode: 'workout', targetW: 110, gradePct: null });
  });

  it('starts every workout with ERG on', () => {
    const { player } = setup();
    player.setErg(false);
    player.load(parseZwo(ZWO));
    expect(player.getSnapshot().ergEnabled).toBe(true);
  });
});
