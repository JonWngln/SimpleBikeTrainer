import type { RideEngine, RideSnapshot } from '../../core/engine/rideEngine';
import type { RideRecorder } from '../../core/recording/recorder';
import type { RideHistory } from '../../core/recording/rideHistory';
import { useStore } from '../hooks';
import type { StravaAccount } from '../../core/strava/stravaAccount';
import type { StravaUploader } from '../../core/strava/stravaUploader';
import { downloadRideFit, useRideList } from './RideHistoryPanel';
import { StravaUpload } from './StravaUpload';

export function RideControls({
  engine,
  ride,
  canStart,
  recorder,
  history,
  strava,
  uploader,
}: {
  engine: RideEngine;
  ride: RideSnapshot;
  canStart: boolean;
  recorder: RideRecorder;
  history: RideHistory;
  strava: StravaAccount;
  uploader: StravaUploader;
}) {
  const { lastSavedRideId } = useStore(recorder);
  const savedRide = useRideList(history).find((r) => r.id === lastSavedRideId);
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
          {savedRide && <StravaUpload ride={savedRide} account={strava} uploader={uploader} />}
          <button type="button" onClick={() => engine.reset()}>
            New ride
          </button>
        </>
      )}
    </div>
  );
}
