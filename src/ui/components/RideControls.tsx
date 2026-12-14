import type { RideEngine, RideSnapshot } from '../../core/engine/rideEngine';

export function RideControls({ engine, ride }: { engine: RideEngine; ride: RideSnapshot }) {
  return (
    <div className="ride-controls">
      <span className={`status status--${ride.status}`}>
        {ride.status}
        {ride.autoPaused && ' (auto-paused)'}
      </span>
      {ride.status === 'idle' && (
        <button type="button" className="primary" onClick={() => engine.start()}>
          Start ride
        </button>
      )}
      {ride.status === 'riding' && (
        <button type="button" onClick={() => engine.pause()}>
          Pause
        </button>
      )}
      {ride.status === 'paused' && (
        <button type="button" className="primary" onClick={() => engine.resume()}>
          Resume
        </button>
      )}
      {(ride.status === 'riding' || ride.status === 'paused') && (
        <button type="button" onClick={() => engine.stop()}>
          Stop
        </button>
      )}
      {ride.status === 'finished' && (
        <>
          <span>{ride.sampleCount} samples recorded</span>
          <button type="button" onClick={() => engine.reset()}>
            New ride
          </button>
        </>
      )}
    </div>
  );
}
