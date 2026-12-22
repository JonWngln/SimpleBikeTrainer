import { lazy, Suspense, useCallback, useState } from 'react';
import type { Session } from '../app/session';
import { mapConfig, powerChartConfig, profileWindowConfig } from '../config';
import { DeviceButtons } from './components/DeviceButtons';
import { ElevationProfile } from './components/ElevationProfile';
import { PowerChart } from './components/PowerChart';
import { Hud } from './components/Hud';
import { Icon } from './components/Icon';
import { LapPanel } from './components/LapPanel';
import { LapToast } from './components/LapToast';
import { ErrorBoundary } from './components/ErrorBoundary';
import { MapView } from './components/MapView';
import { ProfileOverlay, type ProfileTab } from './components/ProfileOverlay';
import { OnboardingTour } from './components/OnboardingTour';
import { RecoveryBanner } from './components/RecoveryBanner';
import { RideControls } from './components/RideControls';
import { SegmentOverlay } from './components/SegmentOverlay';
import { JunctionOverlay, useExploreRide } from './components/JunctionOverlay';
import { FreeRideControls } from './components/FreeRideControls';
import { useRide, useStore } from './hooks';
import { useRoutes } from './useRoutes';
import { useWorkouts } from './useWorkouts';
import { WorkoutPanel } from './components/WorkoutPanel';
import { SwitchUserDialog } from './components/SwitchUserDialog';
import { initialsOf } from '../core/users/userRegistry';

const WorldView = lazy(() => import('./components/WorldView'));

export function App({ session }: { session: Session }) {
  const { engine, wattLock, shifting, freeRide, trainerControl, settings, drivetrains, trainerSlot, heartRateSlot, controllerSlot, packetLog } = session;
  const { routes: library, builtInRoutes, view, history, recorder, strava, stravaUploader, stravaRoutes, segmentSync, segmentsOnRoute, segmentTracker, laps, energy, workouts: workoutLibrary, workout, explore } = session;
  const ride = useRide(engine);
  const control = useStore(trainerControl);
  const gear = useStore(shifting);
  const { headingUp, threeD, world } = useStore(view);
  const [worldError, setWorldError] = useState<string | null>(null);
  const leaveWorld = useCallback(
    (error: unknown) => {
      console.error('3D world failed', error);
      setWorldError(error instanceof Error ? error.message : String(error));
      view.setWorld(false);
    },
    [view],
  );
  const routes = useRoutes(library, engine, builtInRoutes);
  const workouts = useWorkouts(workoutLibrary);
  const workoutState = useStore(workout);
  const hasLaps = useStore(laps).completed.length > 0;
  const energyState = useStore(energy);
  const onRoute = useStore(segmentsOnRoute);
  const rider = useStore(settings);
  const toggleProfileView = useCallback(
    () => void settings.update({ profileView: settings.getSnapshot().profileView === 'ahead' ? 'route' : 'ahead' }),
    [settings],
  );
  // The bottom shift / watt-lock bar is hidden while the workout sets the target (ERG on).
  const workoutTarget = workoutState.status === 'running' && workoutState.ergEnabled && workoutState.targetW !== null;
  const [profileOpen, setProfileOpen] = useState(false);
  const [profileTab, setProfileTab] = useState<ProfileTab>('rider');
  const closeProfile = useCallback(() => setProfileOpen(false), []);
  const [switchOpen, setSwitchOpen] = useState(false);
  const closeSwitch = useCallback(() => setSwitchOpen(false), []);
  const { users: userList } = useStore(session.users);
  // Follows renames; the session's user itself never changes (switching reloads the page).
  const userName = userList.find((u) => u.id === session.user.id)?.name ?? session.user.name;

  const inRide = ride.status === 'riding' || ride.status === 'paused';
  const autoPaused = ride.status === 'riding' && ride.autoPaused;
  // The engine holds the loaded route; `ride.route` changes whenever it does.
  const route = engine.getRoute();
  const routeSegments = onRoute.route === route ? onRoute.matches : [];
  // While a world (Explore) is set, the engine has no route; the map shows the Explore track instead.
  const exploring = engine.getWorld() !== null;
  const { state: exploreState } = useExploreRide(explore.rides);
  // The 3D world only knows routes so far, and only shows the ride itself.
  const worldAvailable = inRide && route !== null;

  return (
    <div className="app">
      <header className="topbar">
        <h1 className="topbar__name">SimpleBikeTrainer</h1>
        <span className={`status status--${autoPaused ? 'paused' : ride.status}`}>{autoPaused ? 'auto-paused' : ride.status}</span>
        <div className="topbar__spacer" />
        <DeviceButtons trainerSlot={trainerSlot} heartRateSlot={heartRateSlot} controllerSlot={controllerSlot} locked={inRide} simulators={session.flags.debug} />
        <div className="topbar__divider" />
        <RideControls engine={engine} ride={ride} routes={routes} recorder={recorder} history={history} strava={strava} uploader={stravaUploader} stravaRoutes={stravaRoutes} workouts={workouts} player={workout} explore={explore} />
        <div className="topbar__divider" />
        <button
          type="button"
          className={`topbar__profile${profileOpen ? ' topbar__profile--open' : ''}`}
          aria-label={`Profile: ${userName}`}
          title={userName}
          aria-expanded={profileOpen}
          data-tour="profile-button"
          onClick={() => {
            // Each opening starts on the Rider tab, as before the tab was lifted here.
            if (!profileOpen) setProfileTab('rider');
            setProfileOpen(!profileOpen);
          }}
        >
          <span className="user-avatar">{initialsOf(userName)}</span>
        </button>
      </header>
      <RecoveryBanner recorder={recorder} routes={routes} canResume={ride.status === 'idle'} />
      <main className="stage">
        {world && worldAvailable ? (
          <ErrorBoundary onError={leaveWorld}>
            <Suspense fallback={null}>
              <WorldView engine={engine} route={route} terrainLoader={explore.terrainLoader} loadMapTile={session.loadMapTile} showStats={session.flags.debug} onFail={leaveWorld} />
            </Suspense>
          </ErrorBoundary>
        ) : (
          <MapView
            config={mapConfig}
            route={route}
            progress={ride.route}
            follow={inRide}
            headingUp={headingUp}
            threeD={threeD}
            segments={routeSegments}
            trail={exploring ? exploreState.trail : []}
            ahead={exploring && inRide ? exploreState.ahead : []}
          />
        )}
        {/* Everything floating over the map; scaled as one by --overlay-scale (SPEC §4). */}
        <div className={`stage__overlays${route ? ' stage__overlays--profile' : ''}`}>
          <Hud
            ride={ride}
            control={control}
            gear={gear}
            energy={energyState}
            intensityPct={workoutState.status === 'running' ? workoutState.intensityPct : null}
            belowEffort={
              // A running workout owns the slot; otherwise the laps show there from the first lap mark (SPEC §4).
              workoutState.status !== 'running' && hasLaps ? <LapPanel laps={laps} /> : <WorkoutPanel player={workout} />
            }
            belowProgress={
              <div className="map-toggles">
                {worldAvailable && (
                  <button
                    type="button"
                    className={`map-toggle map-toggle--text map-toggle--wide${world ? ' map-toggle--on' : ''}`}
                    aria-label={world ? '3D world (switch to the map)' : 'Map (switch to the 3D world)'}
                    aria-pressed={world}
                    title={worldError ? `3D world (experimental). Last error: ${worldError}` : '3D world (experimental)'}
                    onClick={() => {
                      setWorldError(null);
                      view.setWorld(!world);
                    }}
                  >
                    World
                  </button>
                )}
                <button
                  type="button"
                  className={`map-toggle map-toggle--text${threeD ? ' map-toggle--on' : ''}`}
                  aria-label={threeD ? '3D view (switch to map view)' : 'Map view (switch to 3D view)'}
                  aria-pressed={threeD}
                  title={threeD ? '3D view' : 'Map view'}
                  onClick={() => view.toggleThreeD()}
                >
                  3D
                </button>
                <button
                  type="button"
                  className="map-toggle"
                  aria-label={headingUp ? 'Heading up (switch to north up)' : 'North up (switch to heading up)'}
                  title={headingUp ? 'Heading up' : 'North up'}
                  onClick={() => view.toggleHeadingUp()}
                >
                  <Icon name={headingUp ? 'compass' : 'north'} />
                </button>
              </div>
            }
          />
          {route && (
            <div className="stage__top">
              <ElevationProfile
                route={route}
                progress={ride.route}
                segments={routeSegments}
                view={rider.profileView}
                config={profileWindowConfig}
                onToggle={toggleProfileView}
              />
              <SegmentOverlay tracker={segmentTracker} />
            </div>
          )}
          <JunctionOverlay rides={explore.rides} speedMps={ride.speedMps} riding={inRide && exploring} />
          <LapToast lap={ride.manualLap} />
          {autoPaused && (
            <div className="auto-pause-notice" role="status">
              <strong>Auto-paused</strong>
              <span>Start pedaling to resume</span>
            </div>
          )}
          <div className="stage__bottom">
            {!workoutTarget && (
              <FreeRideControls freeRide={freeRide} wattLock={wattLock} shifting={shifting} trainerControl={trainerControl} settings={settings} />
            )}
            <PowerChart samples={engine.getSamples()} sampleCount={ride.sampleCount} ftpW={rider.ftpW} config={powerChartConfig} />
          </div>
        </div>
        {profileOpen && (
          <ProfileOverlay
            tab={profileTab}
            onTabChange={setProfileTab}
            onClose={closeProfile}
            settings={settings}
            drivetrains={drivetrains}
            history={history}
            strava={strava}
            uploader={stravaUploader}
            segmentSync={segmentSync}
            packetLog={packetLog}
            workouts={workouts}
            player={workout}
            rideStatus={ride.status}
            canLeavePage={ride.status === 'idle' || ride.status === 'finished'}
            onSwitchUser={() => {
              setProfileOpen(false);
              setSwitchOpen(true);
            }}
          />
        )}
        {switchOpen && <SwitchUserDialog users={session.users} canSwitch={ride.status === 'idle' || ride.status === 'finished'} onClose={closeSwitch} />}
      </main>
      <OnboardingTour
        onboarding={session.onboarding}
        users={session.users}
        userId={session.user.id}
        settings={settings}
        strava={strava}
        facts={{ profileOpen, profileTab }}
      />
    </div>
  );
}
