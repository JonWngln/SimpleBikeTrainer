import { useEffect, useRef } from 'react';
import type { StravaAccount } from '../../core/strava/stravaAccount';
import type { StravaRoutes } from '../../core/strava/stravaRoutes';
import type { RoutesState } from '../useRoutes';
import type { WorkoutsState } from '../useWorkouts';
import { RouteLibraryPanel } from './RouteLibraryPanel';
import { StravaRoutesPanel } from './StravaRoutesPanel';
import { WorkoutLibraryPanel } from './WorkoutLibraryPanel';

/** Opened by "Start ride": choose or import a route and, optionally, a workout, then start. */
export function RouteDialog({
  routes,
  strava,
  stravaRoutes,
  workouts,
  onStart,
  onCancel,
}: {
  routes: RoutesState;
  strava: StravaAccount;
  stravaRoutes: StravaRoutes;
  workouts: WorkoutsState;
  onStart: () => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  const canStart = routes.selectedId !== null;
  return (
    <dialog ref={ref} className="route-dialog" onCancel={onCancel}>
      <div className="route-dialog__columns">
        <div className="route-dialog__routes">
          <RouteLibraryPanel state={routes} locked={false} />
          <StravaRoutesPanel account={strava} stravaRoutes={stravaRoutes} routes={routes} />
        </div>
        <WorkoutLibraryPanel state={workouts} />
      </div>
      <div className="route-dialog__actions">
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="primary" disabled={!canStart} title={canStart ? undefined : 'Choose a route first'} onClick={onStart}>
          Start ride
        </button>
      </div>
    </dialog>
  );
}
