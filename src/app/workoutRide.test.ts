import { describe, expect, it } from 'vitest';
import { FakeRide } from '../../test/fakeRide';
import { FreeRideModes } from '../core/control/freeRideMode';
import { WattLock } from '../core/control/wattLock';
import type { ShiftingMode } from '../core/settings/riderSettings';
import { Emitter } from '../core/util/emitter';
import { WorkoutPlayer } from '../core/workout/workoutPlayer';
import { parseZwo } from '../core/workout/zwo';
import { bindWorkoutToRide } from './workoutRide';

const ZWO = `<workout_file><name>Short</name><workout>
  <SteadyState Duration="60" Power="0.8"/>
  <SteadyState Duration="60" Power="1.0"/>
</workout></workout_file>`;

function setup(initial: ShiftingMode = 'virtual') {
  const ride = new FakeRide();
  const laps: number[] = [];
  const engine = {
    getSnapshot: ride.getSnapshot,
    markLap: () => {
      laps.push(ride.getSnapshot().movingTimeS);
      return true;
    },
  };
  const wattLock = new WattLock({ stepW: 5, largeStepW: 50, minW: 50, maxW: 1000, roundToW: 5, fallbackTargetW: 150 }, () => 180);
  let mode = initial;
  const changes = new Emitter<void>();
  const freeRide = new FreeRideModes(wattLock, {
    subscribe: (listener) => changes.on(listener),
    get: () => mode,
    set: (next) => {
      mode = next;
      changes.emit();
    },
  });
  const workout = new WorkoutPlayer(ride, { intensityStepPct: 5, minIntensityPct: 50, maxIntensityPct: 150, messageDurationS: 10 }, () => 250);
  bindWorkoutToRide({ workout, engine, wattLock, freeRide });
  return { ride, workout, wattLock, freeRide, laps };
}

describe('bindWorkoutToRide', () => {
  it('continues in manual shifting after the last step, with laps at start and end', () => {
    const { ride, workout, freeRide, laps } = setup('virtual');
    ride.set({ status: 'riding' });
    ride.ride(300);
    workout.start(parseZwo(ZWO));
    ride.ride(120);
    expect(workout.getSnapshot().status).toBe('finished');
    expect(freeRide.getSnapshot()).toBe('manual');
    expect(laps).toEqual([300, 420]);
  });

  it('continues in manual shifting when the rider ends the workout, also from the watt lock', () => {
    const { ride, workout, wattLock, freeRide, laps } = setup('manual');
    ride.set({ status: 'riding' });
    wattLock.enable(200);
    workout.start(parseZwo(ZWO));
    expect(wattLock.getSnapshot().enabled).toBe(false); // the workout step takes over
    ride.ride(30);
    wattLock.enable(200); // e.g. ERG switched off and the watt lock picked
    workout.stop();
    expect(freeRide.getSnapshot()).toBe('manual');
    expect(laps).toEqual([0, 30]);
  });

  it('sets no lap when a workout chosen in the start dialog begins with the ride', () => {
    const { ride, workout, laps } = setup();
    workout.load(parseZwo(ZWO));
    ride.set({ status: 'riding' });
    ride.ride(10);
    expect(laps).toEqual([]);
  });

  it('leaves the mode alone when stopping the ride ends the workout', () => {
    const { ride, workout, freeRide, laps } = setup('virtual');
    ride.set({ status: 'riding' });
    workout.start(parseZwo(ZWO));
    ride.ride(10);
    ride.set({ status: 'finished' });
    expect(freeRide.getSnapshot()).toBe('virtual');
    expect(laps).toEqual([0]);
  });
});
