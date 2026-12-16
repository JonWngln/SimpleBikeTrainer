import { useEffect, useRef, useState } from 'react';
import type { Explore } from '../../app/explore';
import type { LatLon } from '../../core/route/geo';
import type { StravaAccount } from '../../core/strava/stravaAccount';
import type { StravaRoutes } from '../../core/strava/stravaRoutes';
import { useStore } from '../hooks';
import type { RoutesState } from '../useRoutes';
import type { WorkoutsState } from '../useWorkouts';
import { ExplorePanel } from './ExplorePanel';
import { RouteLibraryPanel } from './RouteLibraryPanel';
import { StravaRoutesPanel } from './StravaRoutesPanel';
import { WorkoutLibraryPanel } from './WorkoutLibraryPanel';

export type World = 'route' | 'explore';

/**
 * Opened by "Start ride": choose or import a route, or a start point for Explore (SPEC §7.1),
 * and optionally a workout, then start.
 */
export function RouteDialog({
  routes,
  strava,
  stravaRoutes,
  workouts,
  explore,
  routeStart,
  onStart,
  onCancel,
}: {
  routes: RoutesState;
  strava: StravaAccount;
  stravaRoutes: StravaRoutes;
  workouts: WorkoutsState;
  explore: Explore;
  /** First point of the selected route: where the Explore map opens without a remembered start. */
  routeStart: LatLon | null;
  onStart: (world: World) => void;
  onCancel: () => void;
}) {
  const [world, setWorld] = useState<World>('route');
  const picker = useStore(explore.startPicker);
  const roads = useStore(explore.network);
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  const exploreReady = picker.snapped !== null && roads.status !== 'loading';
  const canStart = world === 'route' ? routes.selectedId !== null : exploreReady;
  const startHint = world === 'explore' ? 'Choose a start point on a road first' : 'Choose a route first';
  return (
    <dialog ref={ref} className="route-dialog" onCancel={onCancel}>
      <nav className="route-dialog__tabs" aria-label="Where to ride">
        <button type="button" aria-pressed={world === 'route'} onClick={() => setWorld('route')}>
          Route
        </button>
        <button type="button" aria-pressed={world === 'explore'} onClick={() => setWorld('explore')}>
          Explore
        </button>
      </nav>
      <div className={`route-dialog__columns${world === 'explore' ? ' route-dialog__columns--explore' : ''}`}>
        {world === 'route' ? (
          <div className="route-dialog__routes">
            <RouteLibraryPanel state={routes} locked={false} />
            <StravaRoutesPanel account={strava} stravaRoutes={stravaRoutes} routes={routes} />
          </div>
        ) : (
          <ExplorePanel explore={explore} fallbackCenter={routeStart} />
        )}
        <WorkoutLibraryPanel state={workouts} />
      </div>
      <div className="route-dialog__actions">
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="primary" disabled={!canStart} title={canStart ? undefined : startHint} onClick={() => onStart(world)}>
          Start ride
        </button>
      </div>
    </dialog>
  );
}
