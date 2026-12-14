import type { Session } from '../app/session';
import { DeviceTiles } from './components/DeviceTiles';
import { Hud } from './components/Hud';
import { RideControls } from './components/RideControls';
import { SimPanel } from './components/SimPanel';
import { useRide } from './hooks';

export function App({ session }: { session: Session }) {
  const { engine, trainer, heartRate, controller } = session;
  const ride = useRide(engine);

  return (
    <div className="app">
      <header className="app__header">
        <h1>SimpleBikeTrainer</h1>
        <RideControls engine={engine} ride={ride} />
      </header>
      <main className="app__main">
        <div className="app__ride">
          {/* Milestone 2 puts the map and elevation profile here. */}
          <div className="map-placeholder">Map comes in milestone 2</div>
          <Hud ride={ride} />
        </div>
        <div className="app__side">
          <DeviceTiles trainer={trainer} heartRate={heartRate} controller={controller} />
          <SimPanel trainer={trainer} controller={controller} />
        </div>
      </main>
    </div>
  );
}
