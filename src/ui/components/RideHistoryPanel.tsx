import { useEffect, useState } from 'react';
import { exportAllRidesZip, exportRideFit } from '../../app/rideExport';
import type { RideHistory } from '../../core/recording/rideHistory';
import type { RideRecord, SegmentEffortResult } from '../../core/recording/types';
import type { StravaAccount } from '../../core/strava/stravaAccount';
import type { StravaUploader } from '../../core/strava/stravaUploader';
import { StravaUpload } from './StravaUpload';
import { downloadFile } from '../download';
import { formatDuration, formatGap, formatKm } from '../format';

export function useRideList(history: RideHistory): RideRecord[] {
  const [rides, setRides] = useState<RideRecord[]>([]);
  useEffect(() => {
    let cancelled = false;
    const load = () => void history.list().then((list) => !cancelled && setRides(list));
    load();
    const unsubscribe = history.onChange(load);
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [history]);
  return rides;
}

export async function downloadRideFit(history: RideHistory, id: number): Promise<void> {
  const file = await exportRideFit(history, id);
  downloadFile(file.name, file.data as Uint8Array<ArrayBuffer>);
}

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** Ride history (SPEC §9): list, FIT download, delete, export all. */
export function RideHistoryPanel({ history, strava, uploader }: { history: RideHistory; strava: StravaAccount; uploader: StravaUploader }) {
  const rides = useRideList(history);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await task();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = (ride: RideRecord) => {
    const label = `${ride.name} (${dateFormat.format(ride.startedAt)})`;
    if (window.confirm(`Delete ${label}? This cannot be undone.`)) void run(() => history.remove(ride.id));
  };

  const exportAll = () =>
    run(async () => {
      const file = await exportAllRidesZip(history);
      downloadFile(file.name, file.data as Uint8Array<ArrayBuffer>, 'application/zip');
    });

  return (
    <section className="history">
      <header>
        <h2>Rides</h2>
        <button type="button" disabled={rides.length === 0 || busy} onClick={() => void exportAll()}>
          Export all
        </button>
      </header>
      {error && <p className="tile__error">{error}</p>}
      {rides.length === 0 ? (
        <p className="routes__hint">Finished rides appear here.</p>
      ) : (
        <ul className="history__list">
          {rides.map((ride) => (
            <li key={ride.id} className="history__item">
              <div className="history__main">
                <span className="history__name">{ride.name}</span>
                <span className="history__meta">
                  {dateFormat.format(ride.startedAt)} · {formatKm(ride.summary.distanceM)} km · {formatDuration(ride.summary.movingTimeS)} ·{' '}
                  {Math.round(ride.summary.avgPowerW)} W
                </span>
                {ride.segmentEfforts && ride.segmentEfforts.length > 0 && (
                  <span className="history__segments" title={ride.segmentEfforts.map(segmentLine).join('\n')}>
                    {ride.segmentEfforts.map((e) => `${e.name} ${formatDuration(e.elapsedS)}`).join(' · ')}
                  </span>
                )}
                {ride.strava?.state === 'error' && <span className="history__error">{ride.strava.error}</span>}
              </div>
              <StravaUpload ride={ride} account={strava} uploader={uploader} />
              <button type="button" disabled={busy} onClick={() => void run(() => downloadRideFit(history, ride.id))}>
                FIT
              </button>
              <button type="button" className="route-item__delete" aria-label={`Delete ${ride.name}`} disabled={busy} onClick={() => remove(ride)}>
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function segmentLine(e: SegmentEffortResult): string {
  const vs = [e.prS !== null ? `PR ${formatGap(e.elapsedS - e.prS)}` : null, e.komS !== null ? `KOM ${formatGap(e.elapsedS - e.komS)}` : null].filter(Boolean);
  return `${e.name}: ${formatDuration(e.elapsedS)}, ${Math.round(e.avgPowerW)} W${vs.length > 0 ? ` (${vs.join(', ')})` : ''}`;
}
