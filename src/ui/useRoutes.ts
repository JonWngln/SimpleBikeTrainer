import { useCallback, useEffect, useState } from 'react';
import type { RideEngine } from '../core/engine/rideEngine';
import type { GpxTrack } from '../core/route/gpx';
import type { RouteLibrary, RouteSummary } from '../core/route/routeLibrary';

export interface RoutesState {
  routes: RouteSummary[];
  selectedId: number | null;
  loading: boolean;
  error: string | null;
  select(id: number): Promise<void>;
  importFiles(files: FileList | File[]): Promise<void>;
  remove(id: number): Promise<void>;
  /** Reloads the list after a route was added elsewhere (e.g. from Strava) and selects it. */
  adopt(id: number): Promise<void>;
  dismissError(): void;
}

/** Keeps the route list in sync with IndexedDB and pushes the selected route into the engine. */
export function useRoutes(library: RouteLibrary, engine: RideEngine, builtIn: GpxTrack[]): RoutesState {
  const [routes, setRoutes] = useState<RouteSummary[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const activate = useCallback(
    async (id: number | null) => {
      const route = id === null ? null : await library.load(id);
      if (!engine.setRoute(route)) return false;
      setSelectedId(route ? id : null);
      await library.setSelectedId(route ? id : null);
      return true;
    },
    [library, engine],
  );

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        await library.seedIfEmpty(builtIn);
        const list = await library.list();
        if (cancelled) return;
        setRoutes(list);
        const stored = await library.getSelectedId();
        const initial = list.find((r) => r.id === stored)?.id ?? list[0]?.id ?? null;
        await activate(initial);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [library, builtIn, activate]);

  const select = useCallback(
    async (id: number) => {
      try {
        if (!(await activate(id))) setError('Stop the ride before choosing another route.');
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    },
    [activate],
  );

  const importFiles = useCallback(
    async (files: FileList | File[]) => {
      const failures: string[] = [];
      let lastImported: number | null = null;
      for (const file of Array.from(files)) {
        try {
          const summary = await library.importGpx(file.name, await file.text());
          lastImported = summary.id;
        } catch (e) {
          failures.push(`${file.name}: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
      setRoutes(await library.list());
      if (lastImported !== null) await activate(lastImported);
      setError(failures.length > 0 ? failures.join('\n') : null);
    },
    [library, activate],
  );

  const remove = useCallback(
    async (id: number) => {
      await library.remove(id);
      const list = await library.list();
      setRoutes(list);
      if (id === selectedId) await activate(list[0]?.id ?? null);
    },
    [library, activate, selectedId],
  );

  const adopt = useCallback(
    async (id: number) => {
      setRoutes(await library.list());
      await select(id);
    },
    [library, select],
  );

  return { routes, selectedId, loading, error, select, importFiles, remove, adopt, dismissError: () => setError(null) };
}
