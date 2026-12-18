import type { RideAction } from '../core/control/buttonMapping';
import type { FreeRideModes } from '../core/control/freeRideMode';
import type { VirtualShifting } from '../core/control/virtualShifting';
import type { WattLock } from '../core/control/wattLock';
import type { RideEngine } from '../core/engine/rideEngine';
import type { WorkoutPlayer } from '../core/workout/workoutPlayer';
import type { ViewState } from './viewState';

export interface RideActionTargets {
  engine: Pick<RideEngine, 'getSnapshot' | 'pause' | 'resume' | 'markLap'>;
  wattLock: Pick<WattLock, 'enable' | 'disable' | 'toggle' | 'step' | 'largeStep'>;
  shifting: Pick<VirtualShifting, 'shift' | 'shiftMany'>;
  freeRide: Pick<FreeRideModes, 'cycle'>;
  view: Pick<ViewState, 'toggleHeadingUp'>;
  workout: Pick<WorkoutPlayer, 'adjustIntensity' | 'skipStep'>;
  /** The Explore junction choice (SPEC §7.1); does nothing outside an Explore ride. */
  junction: { steer(delta: number): void };
}

/** Executes the actions that buttons and keys are mapped to. */
export function rideActionHandler({ engine, wattLock, shifting, freeRide, view, workout, junction }: RideActionTargets): (action: RideAction) => void {
  const handlers: Record<RideAction, () => void> = {
    shiftHarder: () => shifting.shift(1),
    shiftEasier: () => shifting.shift(-1),
    shiftHarderMany: () => shifting.shiftMany(1),
    shiftEasierMany: () => shifting.shiftMany(-1),
    wattLockOn: () => wattLock.enable(),
    wattLockOff: () => wattLock.disable(),
    wattLockToggle: () => wattLock.toggle(),
    cycleFreeRideMode: () => freeRide.cycle(),
    wattUp: () => wattLock.step(1),
    wattDown: () => wattLock.step(-1),
    wattUpLarge: () => wattLock.largeStep(1),
    wattDownLarge: () => wattLock.largeStep(-1),
    toggleMapOrientation: () => view.toggleHeadingUp(),
    markLap: () => void engine.markLap(),
    togglePause: () => {
      const { status } = engine.getSnapshot();
      if (status === 'riding') engine.pause();
      else if (status === 'paused') engine.resume();
    },
    intensityUp: () => workout.adjustIntensity(1),
    intensityDown: () => workout.adjustIntensity(-1),
    skipInterval: () => workout.skipStep(),
    junctionLeft: () => junction.steer(-1),
    junctionRight: () => junction.steer(1),
  };
  return (action) => handlers[action]();
}
