import type { FreeRideModes } from '../core/control/freeRideMode';
import type { WattLock } from '../core/control/wattLock';
import type { RideEngine } from '../core/engine/rideEngine';
import type { Unsubscribe } from '../core/util/emitter';
import type { WorkoutPlayer } from '../core/workout/workoutPlayer';

export interface WorkoutRideDeps {
  workout: Pick<WorkoutPlayer, 'subscribe' | 'onFinish' | 'onStartMidRide' | 'ergActive'>;
  engine: Pick<RideEngine, 'getSnapshot' | 'markLap'>;
  wattLock: Pick<WattLock, 'disable'>;
  freeRide: Pick<FreeRideModes, 'select'>;
}

/**
 * Ties a workout to the ride around it (SPEC §3.2, §8):
 * - a step with a target takes over from the watt lock;
 * - a workout started mid-ride starts a lap, and one that ends during the ride (last step
 *   done or ended early) starts a lap too, so the workout is its own FIT lap;
 * - after the end the ride continues without a workout in manual shifting.
 */
export function bindWorkoutToRide({ workout, engine, wattLock, freeRide }: WorkoutRideDeps): Unsubscribe {
  const unsubscribes = [
    workout.subscribe(() => {
      if (workout.ergActive) wattLock.disable();
    }),
    workout.onStartMidRide(() => engine.markLap()),
    workout.onFinish(() => {
      if (engine.getSnapshot().status === 'finished') return;
      engine.markLap();
      freeRide.select('manual');
    }),
  ];
  return () => unsubscribes.forEach((unsubscribe) => unsubscribe());
}
