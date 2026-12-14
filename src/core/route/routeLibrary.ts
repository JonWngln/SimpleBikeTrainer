import type { SbtDatabase, StoredRoute } from '../storage/db';
import { parseGpx, type GpxTrack } from './gpx';
import { toGpx } from './gpxWriter';
import { buildRoute, type Route, type RouteConfig } from './route';

export type RouteSummary = Omit<StoredRoute, 'gpx'>;

const SELECTED_KEY = 'selectedRouteId';
const PREVIEW_POINTS = 80;

/** Persists imported GPX routes in IndexedDB and turns them back into rideable routes. */
export class RouteLibrary {
  constructor(
    private readonly db: SbtDatabase,
    private readonly config: RouteConfig,
  ) {}

  /** All routes, newest first, without the (large) GPX text. */
  async list(): Promise<RouteSummary[]> {
    const routes = await this.db.routes.orderBy('createdAt').reverse().toArray();
    return routes.map(({ gpx: _gpx, ...summary }) => summary);
  }

  /** Validates and stores a GPX file. Throws GpxParseError / RouteError for unusable files. */
  async importGpx(fileName: string, xml: string, builtIn = false): Promise<RouteSummary> {
    const track = parseGpx(xml);
    const fallbackName = fileName.replace(/\.gpx$/i, '') || 'Unnamed route';
    const route = buildRoute(track, this.config, fallbackName);
    const record: Omit<StoredRoute, 'id'> = {
      name: route.name,
      gpx: xml,
      createdAt: Date.now(),
      totalDistanceM: route.totalDistanceM,
      elevationGainM: route.elevationGainM,
      isLoop: route.isLoop,
      preview: previewOutline(route),
      builtIn,
    };
    const id = await this.db.routes.add(record as StoredRoute);
    const { gpx: _gpx, ...summary } = { ...record, id };
    return summary;
  }

  async importTrack(track: GpxTrack, builtIn = false): Promise<RouteSummary> {
    return this.importGpx(`${track.name ?? 'route'}.gpx`, toGpx(track), builtIn);
  }

  async load(id: number): Promise<Route | null> {
    const stored = await this.db.routes.get(id);
    if (!stored) return null;
    return buildRoute(parseGpx(stored.gpx), this.config, stored.name);
  }

  async remove(id: number): Promise<void> {
    await this.db.routes.delete(id);
    if ((await this.getSelectedId()) === id) await this.db.settings.delete(SELECTED_KEY);
  }

  async getSelectedId(): Promise<number | null> {
    const setting = await this.db.settings.get(SELECTED_KEY);
    return typeof setting?.value === 'number' ? setting.value : null;
  }

  async setSelectedId(id: number | null): Promise<void> {
    if (id === null) await this.db.settings.delete(SELECTED_KEY);
    else await this.db.settings.put({ key: SELECTED_KEY, value: id });
  }

  /** Adds the built-in routes if the library is empty (first start). */
  async seedIfEmpty(tracks: GpxTrack[]): Promise<void> {
    // One read-write transaction, so concurrent calls (e.g. React StrictMode) can't seed twice.
    await this.db.transaction('rw', this.db.routes, async () => {
      if ((await this.db.routes.count()) > 0) return;
      for (const track of tracks) await this.importTrack(track, true);
    });
  }
}

function previewOutline(route: Route): [number, number][] {
  const step = Math.max(1, Math.floor(route.points.length / PREVIEW_POINTS));
  const sampled = route.points.filter((_, i) => i % step === 0 || i === route.points.length - 1);
  // Equirectangular projection around the route's mean latitude.
  const meanLat = sampled.reduce((sum, p) => sum + p.lat, 0) / sampled.length;
  const kx = Math.cos((meanLat * Math.PI) / 180);
  const xs = sampled.map((p) => p.lon * kx);
  const ys = sampled.map((p) => -p.lat);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const size = Math.max(Math.max(...xs) - minX, Math.max(...ys) - minY) || 1;
  return sampled.map((_, i) => [round((xs[i]! - minX) / size), round((ys[i]! - minY) / size)]);
}

const round = (v: number) => Math.round(v * 1000) / 1000;
