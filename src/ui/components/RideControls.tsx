import type { RideEngine, RideSnapshot } from '../../core/engine/rideEngine';
import type { RideRecorder } from '../../core/recording/recorder';
import type { RideHistory } from '../../core/recording/rideHistory';
import { useStore } from '../hooks';
import { downloadRideFit } from './RideHistoryPanel';

export function RideControls({
  engine,
  ride,
  canStart,
  recorder,
  history,
}: {
  engine: RideEngine;
  ride: RideSnapshot;
  canStart: boolean;
  recorder: RideRecorder;
  history: RideHistory;
}) {
  const { lastSavedRideId } = useStore(recorder);
  return (
    <div className="ride-controls">
      <span className={`status status--${ride.status}`}>
        {ride.status}
        {ride.autoPaused && ' (auto-paused)'}
      </span>
      {ride.status === 'idle' && (
        <button
          type="button"
          className="primary"
          disabled={!canStart}
          title={canStart ? undefined : 'Choose a route first'}
          onClick={() => engine.start()}
        >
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
          <span>{lastSavedRideId === null ? `${ride.sampleCount} samples, saving…` : 'Saved to rides'}</span>
          {lastSavedRideId !== null && (
            <button type="button" onClick={() => void downloadRideFit(history, lastSavedRideId)}>
              Download FIT
            </button>
          )}
          <button type="button" onClick={() => engine.reset()}>
            New ride
          </button>
        </>
      )}
    </div>
  );
}
