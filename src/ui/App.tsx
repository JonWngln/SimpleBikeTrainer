import { useState } from 'react';
import type { Session } from '../app/session';
import { mapConfig } from '../config';
import { SimTrainer } from '../core/devices/sim/simTrainer';
import { BleLogPanel } from './components/BleLogPanel';
import { DeviceTiles } from './components/DeviceTiles';
import { ElevationProfile } from './components/ElevationProfile';
import { Hud } from './components/Hud';
import { MapView } from './components/MapView';
import { RideControls } from './components/RideControls';
import { RiderSettingsPanel } from './components/RiderSettingsPanel';
import { RouteLibraryPanel } from './components/RouteLibraryPanel';
import { SimPanel } from './components/SimPanel';
import { WattLockControls } from './components/WattLockControls';
import { useRide, useSlot, useStore } from './hooks';
import { useRoutes } from './useRoutes';

export function App({ session }: { session: Session }) {
  const { engine, wattLock, shifting, trainerControl, settings, drivetrains, trainerSlot, heartRateSlot, controller, packetLog } = session;
  const { routes: library, builtInRoutes } = session;
  const ride = useRide(engine);
  const control = useStore(trainerControl);
  const gear = useStore(shifting);
  const { device: trainer } = useSlot(trainerSlot);
  const routes = useRoutes(library, engine, builtInRoutes);
  const [headingUp, setHeadingUp] = useState(mapConfig.headingUpByDefault);

  const inRide = ride.status === 'riding' || ride.status === 'paused';
  // The engine holds the loaded route; `ride.route` changes whenever it does.
  const route = engine.getRoute();

  return (
    <div className="app">
      <header className="app__header">
        <h1>SimpleBikeTrainer</h1>
        <RideControls engine={engine} ride={ride} canStart={route !== null} />
      </header>
      <main className="app__main">
        <div className="app__ride">
          <div className="map-wrap">
            <MapView config={mapConfig} route={route} progress={ride.route} follow={inRide} headingUp={headingUp} />
            <button type="button" className="map-toggle" onClick={() => setHeadingUp((v) => !v)}>
              {headingUp ? 'Heading up' : 'North up'}
            </button>
            <WattLockControls wattLock={wattLock} shifting={shifting} />
          </div>
          {route && <ElevationProfile route={route} progress={ride.route} />}
          <Hud ride={ride} control={control} gear={gear} />
        </div>
        <div className="app__side">
          <DeviceTiles trainerSlot={trainerSlot} heartRateSlot={heartRateSlot} controller={controller} locked={inRide} />
          <RouteLibraryPanel state={routes} locked={inRide} />
          <RiderSettingsPanel store={settings} drivetrains={drivetrains} />
          <SimPanel trainer={trainer instanceof SimTrainer ? trainer : null} controller={controller} />
          <BleLogPanel log={packetLog} />
        </div>
      </main>
    </div>
  );
}
