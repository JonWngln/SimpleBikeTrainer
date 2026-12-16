import { useState } from 'react';
import type { Explore } from '../../app/explore';
import type { RideEngine, RideSnapshot } from '../../core/engine/rideEngine';
import type { RideRecorder } from '../../core/recording/recorder';
import type { RideHistory } from '../../core/recording/rideHistory';
import type { StravaAccount } from '../../core/strava/stravaAccount';
import type { StravaRoutes } from '../../core/strava/stravaRoutes';
import type { StravaUploader } from '../../core/strava/stravaUploader';
import type { WorkoutPlayer } from '../../core/workout/workoutPlayer';
import type { WorkoutsState } from '../useWorkouts';
import { useStore } from '../hooks';
import type { RoutesState } from '../useRoutes';
import { Icon } from './Icon';
import { downloadRideFit, useRideList } from './RideHistoryPanel';
import { RouteDialog } from './RouteDialog';
import { StravaUpload } from './StravaUpload';

/** Ride buttons in the top bar: start (via the route dialog), pause/resume, stop, and the finished-ride actions. */
export function RideControls({
  engine,
  ride,
  routes,
  recorder,
  history,
  strava,
  uploader,
  stravaRoutes,
  workouts,
  player,
  explore,
}: {
  engine: RideEngine;
  ride: RideSnapshot;
  routes: RoutesState;
  recorder: RideRecorder;
  history: RideHistory;
  strava: StravaAccount;
  uploader: StravaUploader;
  stravaRoutes: StravaRoutes;
  workouts: WorkoutsState;
  player: WorkoutPlayer;
  explore: Explore;
}) {
  const { lastSavedRideId } = useStore(recorder);
  const savedRide = useRideList(history).find((r) => r.id === lastSavedRideId);
  const [choosingRoute, setChoosingRoute] = useState(false);

  return (
    <div className="ride-controls">
      {ride.status === 'idle' && (
        <>
          <button type="button" className="primary" onClick={() => setChoosingRoute(true)}>
            <Icon name="play" size={16} />
            Start ride
          </button>
          {choosingRoute && (
            <RouteDialog
              routes={routes}
              strava={strava}
              stravaRoutes={stravaRoutes}
              workouts={workouts}
              explore={explore}
              routeStart={engine.getRoute()?.points[0] ?? null}
              onCancel={() => setChoosingRoute(false)}
              onStart={(world) => {
                setChoosingRoute(false);
                // Explore rides the road network from the chosen start; a route clears it (SPEC §7.1).
                if (world === 'explore') {
                  const ride = explore.rides.create();
                  if (!ride) return;
                  engine.setWorld(ride);
                } else {
                  explore.rides.clear();
                  engine.setWorld(null);
                }
                player.load(workouts.selected);
                engine.start();
              }}
            />
          )}
        </>
      )}
      {ride.status === 'riding' && (
        <button type="button" onClick={() => engine.pause()}>
          <Icon name="pause" size={16} />
          Pause
        </button>
      )}
      {ride.status === 'paused' && (
        <button type="button" className="primary" onClick={() => engine.resume()}>
          <Icon name="play" size={16} />
          Resume
        </button>
      )}
      {(ride.status === 'riding' || ride.status === 'paused') && (
        <button type="button" onClick={() => engine.stop()}>
          <Icon name="stop" size={16} />
          Stop
        </button>
      )}
      {ride.status === 'finished' && (
        <>
          <span className="ride-controls__note">{lastSavedRideId === null ? `${ride.sampleCount} samples, saving…` : 'Saved to rides'}</span>
          {lastSavedRideId !== null && (
            <button type="button" onClick={() => void downloadRideFit(history, lastSavedRideId)}>
              <Icon name="download" size={16} />
              FIT
            </button>
          )}
          {savedRide && <StravaUpload ride={savedRide} account={strava} uploader={uploader} />}
          <button type="button" className="primary" onClick={() => engine.reset()}>
            New ride
          </button>
        </>
      )}
    </div>
  );
}
