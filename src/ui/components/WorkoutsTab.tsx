import type { RideStatus } from '../../core/engine/rideEngine';
import type { WorkoutPlayer } from '../../core/workout/workoutPlayer';
import { formatDuration } from '../format';
import { useStore } from '../hooks';
import type { WorkoutsState } from '../useWorkouts';
import { WorkoutLibraryPanel } from './WorkoutLibraryPanel';

/** Why Start is disabled, or null when the selected workout can start now. */
function startBlocker(rideStatus: RideStatus, running: boolean, selected: boolean): string | null {
  if (rideStatus !== 'riding' && rideStatus !== 'paused') return 'Choose a workout in the start dialog to ride it.';
  if (running) return 'End the running workout first.';
  if (!selected) return 'Pick a workout to start it.';
  return null;
}

/**
 * Profile → Workouts (SPEC §8): the workout library, starting a workout during the ride and
 * ending the running one. After the end the ride continues in manual shifting.
 */
export function WorkoutsTab({ workouts, player, rideStatus, onStarted }: { workouts: WorkoutsState; player: WorkoutPlayer; rideStatus: RideStatus; onStarted: () => void }) {
  const state = useStore(player);
  const running = state.status === 'running';
  const blocker = startBlocker(rideStatus, running, workouts.selected !== null);

  return (
    <section className="workouts-tab">
      {running && state.workout && (
        <div className="workouts-tab__running">
          <span className="workouts-tab__running-text">
            <small>Running</small>
            <strong>{state.workout.name}</strong>
            <small>
              {formatDuration(state.elapsedS)} / {formatDuration(state.workout.totalDurationS)}
            </small>
          </span>
          <button type="button" onClick={() => player.stop()} title="End the workout and continue in manual shifting">
            End workout
          </button>
        </div>
      )}
      <WorkoutLibraryPanel state={workouts} title="Workouts" hint="Drop .zwo files here to import them." offerNone={false} />
      <div className="workouts-tab__start">
        <button
          type="button"
          className="primary"
          disabled={blocker !== null}
          onClick={() => {
            if (workouts.selected && player.start(workouts.selected)) onStarted();
          }}
        >
          Start workout
        </button>
        {blocker && <p className="routes__hint">{blocker}</p>}
      </div>
    </section>
  );
}
