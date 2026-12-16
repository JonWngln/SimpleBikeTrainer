import { useCallback, useEffect, useState } from 'react';
import { messageOf, type StravaAccount } from '../../core/strava/stravaAccount';
import type { StravaRouteItem, StravaRoutes } from '../../core/strava/stravaRoutes';
import { formatKm } from '../format';
import { useStore } from '../hooks';
import type { RoutesState } from '../useRoutes';
import { Preview } from './RouteLibraryPanel';

/** "From Strava" in the start dialog: the athlete's newest routes, imported on click (SPEC §9). */
export function StravaRoutesPanel({ account, stravaRoutes, routes }: { account: StravaAccount; stravaRoutes: StravaRoutes; routes: RoutesState }) {
  const { loaded, connected } = useStore(account);
  const [items, setItems] = useState<StravaRouteItem[] | null>(null);
  /** Strava route id → library id of an up-to-date import. */
  const [imported, setImported] = useState<Map<string, number>>(new Map());
  const [loading, setLoading] = useState(false);
  const [importingId, setImportingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (force: boolean) => {
      setLoading(true);
      setError(null);
      try {
        const list = await stravaRoutes.list(force);
        const found = await Promise.all(list.map(async (r) => [r.id, (await stravaRoutes.findImported(r))?.id] as const));
        setImported(new Map(found.filter((e): e is readonly [string, number] => e[1] !== undefined)));
        setItems(list);
      } catch (e) {
        setError(messageOf(e));
      } finally {
        setLoading(false);
      }
    },
    [stravaRoutes],
  );

  useEffect(() => {
    if (connected) void load(false);
  }, [connected, load]);

  const choose = async (route: StravaRouteItem) => {
    setImportingId(route.id);
    setError(null);
    try {
      const summary = await stravaRoutes.import(route);
      setImported((m) => new Map(m).set(route.id, summary.id));
      await routes.adopt(summary.id);
    } catch (e) {
      setError(`${route.name}: ${messageOf(e)}`);
    } finally {
      setImportingId(null);
    }
  };

  if (!loaded) return null;

  return (
    <section className="routes strava-routes">
      <header>
        <h2>From Strava</h2>
        {connected && (
          <button type="button" disabled={loading} onClick={() => void load(true)}>
            Refresh
          </button>
        )}
      </header>
      {!connected ? (
        <p className="routes__hint">Connect Strava (profile → Connections) to pick your Strava routes here.</p>
      ) : (
        <>
          {!stravaRoutes.canSeePrivateRoutes() && (
            <p className="routes__hint">Only public routes are listed. Disconnect and connect Strava again (profile → Connections) to include private routes.</p>
          )}
          {error && (
            <div className="routes__error" role="alert">
              <pre>{error}</pre>
              <button type="button" onClick={() => setError(null)}>
                Dismiss
              </button>
            </div>
          )}
          {loading && <p className="routes__hint">Loading…</p>}
          {items && items.length === 0 && !loading && <p className="routes__hint">No ride routes on Strava.</p>}
          <ul className="routes__list">
            {items?.map((route) => {
              const libraryId = imported.get(route.id);
              const selected = libraryId !== undefined && libraryId === routes.selectedId;
              const busy = importingId === route.id;
              return (
                <li key={route.id} className={`route-item${selected ? ' route-item--selected' : ''}`}>
                  <button
                    type="button"
                    className="route-item__main"
                    aria-pressed={selected}
                    disabled={importingId !== null}
                    title={libraryId === undefined ? 'Download from Strava and select' : 'Select'}
                    onClick={() => void choose(route)}
                  >
                    <Preview points={route.preview} />
                    <span className="route-item__text">
                      <strong>{route.name}</strong>
                      <small>
                        {formatKm(route.distanceM)} km · {Math.round(route.elevationGainM)} m ↑
                        {busy ? ' · downloading…' : libraryId !== undefined ? ' · in library' : ''}
                      </small>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
