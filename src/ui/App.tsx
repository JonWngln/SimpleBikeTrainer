import type { Session } from '../app/session';
import { mapConfig } from '../config';
import { SimController } from '../core/devices/sim/simController';
import { SimTrainer } from '../core/devices/sim/simTrainer';
import { BleLogPanel } from './components/BleLogPanel';
import { DeviceTiles } from './components/DeviceTiles';
import { ElevationProfile } from './components/ElevationProfile';
import { Hud } from './components/Hud';
import { LapToast } from './components/LapToast';
import { MapView } from './components/MapView';
import { RecoveryBanner } from './components/RecoveryBanner';
import { RideControls } from './components/RideControls';
import { RideHistoryPanel } from './components/RideHistoryPanel';
import { StravaPanel } from './components/StravaPanel';
import { RiderSettingsPanel } from './components/RiderSettingsPanel';
import { RouteLibraryPanel } from './components/RouteLibraryPanel';
import { SimPanel } from './components/SimPanel';
import { WattLockControls } from './components/WattLockControls';
import { useRide, useSlot, useStore } from './hooks';
import { useRoutes } from './useRoutes';

export function App({ session }: { session: Session }) {
  const { engine, wattLock, shifting, trainerControl, settings, drivetrains, trainerSlot, heartRateSlot, controllerSlot, packetLog } = session;
  const { routes: library, builtInRoutes, view, history, recorder, strava, stravaUploader } = session;
  const ride = useRide(engine);
  const control = useStore(trainerControl);
  const gear = useStore(shifting);
  const { device: trainer } = useSlot(trainerSlot);
  const { device: controller } = useSlot(controllerSlot);
  const { headingUp } = useStore(view);
  const routes = useRoutes(library, engine, builtInRoutes);

  const inRide = ride.status === 'riding' || ride.status === 'paused';
  // The engine holds the loaded route; `ride.route` changes whenever it does.
  const route = engine.getRoute();

  return (
    <div className="app">
      <header className="app__header">
        <h1>SimpleBikeTrainer</h1>
        <RideControls engine={engine} ride={ride} canStart={route !== null} recorder={recorder} history={history} strava={strava} uploader={stravaUploader} />
      </header>
      <RecoveryBanner recorder={recorder} routes={routes} canResume={ride.status === 'idle'} />
      <main className="app__main">
        <div className="app__ride">
          <div className="map-wrap">
            <MapView config={mapConfig} route={route} progress={ride.route} follow={inRide} headingUp={headingUp} />
            <button type="button" className="map-toggle" onClick={() => view.toggleHeadingUp()}>
              {headingUp ? 'Heading up' : 'North up'}
            </button>
            <WattLockControls wattLock={wattLock} shifting={shifting} />
            <LapToast lap={ride.manualLap} />
          </div>
          {route && <ElevationProfile route={route} progress={ride.route} />}
          <Hud ride={ride} control={control} gear={gear} />
        </div>
        <div className="app__side">
          <DeviceTiles trainerSlot={trainerSlot} heartRateSlot={heartRateSlot} controllerSlot={controllerSlot} locked={inRide} />
          <RouteLibraryPanel state={routes} locked={inRide} />
          <RideHistoryPanel history={history} strava={strava} uploader={stravaUploader} />
          <RiderSettingsPanel store={settings} drivetrains={drivetrains} />
          <StravaPanel account={strava} canLeavePage={ride.status === 'idle' || ride.status === 'finished'} />
          <SimPanel
            trainer={trainer instanceof SimTrainer ? trainer : null}
            controller={controller instanceof SimController ? controller : null}
          />
          <BleLogPanel log={packetLog} />
        </div>
      </main>
    </div>
  );
}
