import { useState } from 'react';
import type { Session } from '../app/session';
import { mapConfig } from '../config';
import { DeviceTiles } from './components/DeviceTiles';
import { ElevationProfile } from './components/ElevationProfile';
import { Hud } from './components/Hud';
import { MapView } from './components/MapView';
import { RideControls } from './components/RideControls';
import { RouteLibraryPanel } from './components/RouteLibraryPanel';
import { SimPanel } from './components/SimPanel';
import { useRide } from './hooks';
import { useRoutes } from './useRoutes';

export function App({ session }: { session: Session }) {
  const { engine, trainer, heartRate, controller, routes: library, builtInRoutes } = session;
  const ride = useRide(engine);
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
          </div>
          {route && <ElevationProfile route={route} progress={ride.route} />}
          <Hud ride={ride} />
        </div>
        <div className="app__side">
          <DeviceTiles trainer={trainer} heartRate={heartRate} controller={controller} />
          <RouteLibraryPanel state={routes} locked={inRide} />
          <SimPanel trainer={trainer} controller={controller} />
        </div>
      </main>
    </div>
  );
}
