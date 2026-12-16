import { useCallback, useState } from 'react';
import type { Session } from '../app/session';
import { mapConfig } from '../config';
import { DeviceButtons } from './components/DeviceButtons';
import { ElevationProfile } from './components/ElevationProfile';
import { Hud } from './components/Hud';
import { Icon } from './components/Icon';
import { LapToast } from './components/LapToast';
import { MapView } from './components/MapView';
import { ProfileOverlay } from './components/ProfileOverlay';
import { RecoveryBanner } from './components/RecoveryBanner';
import { RideControls } from './components/RideControls';
import { WattLockControls } from './components/WattLockControls';
import { useRide, useStore } from './hooks';
import { useRoutes } from './useRoutes';

export function App({ session }: { session: Session }) {
  const { engine, wattLock, shifting, trainerControl, settings, drivetrains, trainerSlot, heartRateSlot, controllerSlot, packetLog } = session;
  const { routes: library, builtInRoutes, view, history, recorder, strava, stravaUploader } = session;
  const ride = useRide(engine);
  const control = useStore(trainerControl);
  const gear = useStore(shifting);
  const { headingUp } = useStore(view);
  const routes = useRoutes(library, engine, builtInRoutes);
  const [profileOpen, setProfileOpen] = useState(false);
  const closeProfile = useCallback(() => setProfileOpen(false), []);

  const inRide = ride.status === 'riding' || ride.status === 'paused';
  // The engine holds the loaded route; `ride.route` changes whenever it does.
  const route = engine.getRoute();

  return (
    <div className="app">
      <header className="topbar">
        <h1 className="topbar__name">SimpleBikeTrainer</h1>
        <span className={`status status--${ride.status}`}>
          {ride.status}
          {ride.autoPaused && ' (auto-paused)'}
        </span>
        <div className="topbar__spacer" />
        <DeviceButtons trainerSlot={trainerSlot} heartRateSlot={heartRateSlot} controllerSlot={controllerSlot} locked={inRide} />
        <div className="topbar__divider" />
        <RideControls engine={engine} ride={ride} routes={routes} recorder={recorder} history={history} strava={strava} uploader={stravaUploader} />
        <div className="topbar__divider" />
        <button
          type="button"
          className={`topbar__profile${profileOpen ? ' topbar__profile--open' : ''}`}
          aria-label="Profile"
          aria-expanded={profileOpen}
          onClick={() => setProfileOpen((open) => !open)}
        >
          <Icon name="user" />
        </button>
      </header>
      <RecoveryBanner recorder={recorder} routes={routes} canResume={ride.status === 'idle'} />
      <main className="stage">
        <MapView config={mapConfig} route={route} progress={ride.route} follow={inRide} headingUp={headingUp} />
        <Hud ride={ride} control={control} gear={gear} />
        <button
          type="button"
          className="map-toggle"
          aria-label={headingUp ? 'Heading up (switch to north up)' : 'North up (switch to heading up)'}
          title={headingUp ? 'Heading up' : 'North up'}
          onClick={() => view.toggleHeadingUp()}
        >
          <Icon name={headingUp ? 'compass' : 'north'} />
        </button>
        <LapToast lap={ride.manualLap} />
        <div className="stage__bottom">
          <WattLockControls wattLock={wattLock} shifting={shifting} />
          {route && <ElevationProfile route={route} progress={ride.route} />}
        </div>
        {profileOpen && (
          <ProfileOverlay
            onClose={closeProfile}
            settings={settings}
            drivetrains={drivetrains}
            history={history}
            strava={strava}
            uploader={stravaUploader}
            packetLog={packetLog}
            canLeavePage={ride.status === 'idle' || ride.status === 'finished'}
          />
        )}
      </main>
    </div>
  );
}
