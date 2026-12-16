import { useState } from 'react';
import type { RideRecorder } from '../../core/recording/recorder';
import { formatDuration, formatKm } from '../format';
import { useStore } from '../hooks';
import type { RoutesState } from '../useRoutes';

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** Offers a ride that was interrupted (crash, closed tab) for resuming, saving or discarding (SPEC §9). */
export function RecoveryBanner({ recorder, routes, canResume }: { recorder: RideRecorder; routes: RoutesState; canResume: boolean }) {
  const { interrupted, error } = useStore(recorder);
  const [busy, setBusy] = useState(false);
  if (!interrupted && !error) return null;
  if (!interrupted) return <div className="recovery recovery--error">Saving rides failed: {error}</div>;

  const routeAvailable = interrupted.routeId !== null && routes.routes.some((r) => r.id === interrupted.routeId);
  const last = interrupted.samples.at(-1);

  const resume = async () => {
    setBusy(true);
    try {
      if (interrupted.routeId !== null) await routes.select(interrupted.routeId);
      recorder.resumeInterrupted();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="recovery" role="alert">
      <span>
        Interrupted ride from {dateFormat.format(interrupted.startedAt)}
        {interrupted.routeName && ` on ${interrupted.routeName}`}: {formatKm(last?.distanceM ?? 0)} km,{' '}
        {formatDuration(last?.movingTimeS ?? 0)}.
      </span>
      <button
        type="button"
        className="primary"
        disabled={busy || !canResume || !routeAvailable}
        title={routeAvailable ? undefined : interrupted.routeName === 'Explore' ? 'Explore rides cannot be resumed; save it instead' : 'The route of this ride is no longer in the library'}
        onClick={() => void resume()}
      >
        Resume
      </button>
      <button type="button" disabled={busy} onClick={() => void recorder.saveInterrupted()}>
        Save
      </button>
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          if (window.confirm('Discard the interrupted ride? It will not be saved.')) void recorder.discardInterrupted();
        }}
      >
        Discard
      </button>
    </div>
  );
}
