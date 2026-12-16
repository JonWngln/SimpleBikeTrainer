import { useEffect, useState } from 'react';
import type { SegmentSync } from '../../core/strava/segmentSync';
import type { StoredSegment } from '../../core/storage/db';
import { formatDuration, formatKm } from '../format';
import { useStore } from '../hooks';

/** Starred segments in the Strava settings: sync status, the Update button and the synced list (SPEC §9). */
export function SegmentSyncSection({ sync, canSync, missingScopes }: { sync: SegmentSync; canSync: boolean; missingScopes: boolean }) {
  const state = useStore(sync);
  const [segments, setSegments] = useState<StoredSegment[]>([]);

  // Reload the list whenever the sync made progress.
  useEffect(() => {
    void sync.segments().then(setSegments);
  }, [sync, state.done, state.starred, state.complete, state.running]);

  if (!state.loaded) return null;

  return (
    <div className="segment-sync">
      <h3>Starred segments</h3>
      <p className="strava__status">{status(state)}</p>
      {state.error && <p className="tile__error">{state.error}</p>}
      {missingScopes && <p className="routes__hint">Private segments and PR power need more permissions: disconnect and connect again.</p>}
      <div className="strava__actions">
        <button
          type="button"
          disabled={state.running || !canSync}
          title={canSync ? 'Fetch the starred list; only new or changed segments are downloaded' : 'Finish the ride first'}
          onClick={() => void sync.update()}
        >
          {state.running ? 'Updating…' : 'Update'}
        </button>
      </div>
      {segments.length > 0 && (
        <details className="segment-sync__list">
          <summary>{segments.length} segments</summary>
          <table>
            <thead>
              <tr>
                <th>Segment</th>
                <th>km</th>
                <th>%</th>
                <th>KOM</th>
                <th>PR</th>
                <th>PR W</th>
              </tr>
            </thead>
            <tbody>
              {segments.map((s) => (
                <tr key={s.id}>
                  <td title={s.name}>{s.name}</td>
                  <td>{formatKm(s.distanceM)}</td>
                  <td>{s.averageGradePct.toFixed(1)}</td>
                  <td>{s.komS === null ? (s.detailFetchedAt === null ? '…' : '–') : formatDuration(s.komS)}</td>
                  <td>{s.prElapsedS === null ? '–' : formatDuration(s.prElapsedS)}</td>
                  <td title={s.prDeviceWatts === false ? 'Estimated by Strava' : undefined}>
                    {s.prWatts === null ? (s.prActivityId !== null && s.prWattsForDate !== s.prDate ? '…' : '–') : `${Math.round(s.prWatts)}${s.prDeviceWatts === false ? '*' : ''}`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </div>
  );
}

function status(state: ReturnType<SegmentSync['getSnapshot']>): string {
  if (state.lastListAt === null && !state.running) return 'Not synced yet.';
  const counts = `${state.complete} / ${state.starred} complete`;
  if (state.running) return `Updating: ${counts}, ${state.pending} calls left.`;
  if (state.waitingForRide) return `${counts}. Continues after the ride.`;
  if (state.waitingUntil !== null) {
    const minutes = Math.max(1, Math.ceil((state.waitingUntil - Date.now()) / 60_000));
    return `${counts}. Strava's read limit reached: continues in ${minutes} min.`;
  }
  const last = new Date(state.lastListAt!).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' });
  return `${counts}${state.pending > 0 ? `, ${state.pending} calls left` : ''}. Last update ${last}.`;
}
