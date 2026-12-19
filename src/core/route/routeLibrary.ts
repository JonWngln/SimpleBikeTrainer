import type { SbtDatabase, StoredRoute } from '../storage/db';
import type { SharedDatabase } from '../storage/sharedDb';
import type { LatLon } from './geo';
import { parseGpx, type GpxTrack } from './gpx';
import { toGpx } from './gpxWriter';
import { buildRoute, type Route, type RouteConfig } from './route';

export type RouteSummary = Omit<StoredRoute, 'gpx'>;

const SELECTED_KEY = 'selectedRouteId';
const PREVIEW_POINTS = 80;

/**
 * Persists routes in IndexedDB and turns them back into rideable routes (SPEC §2.1): built-in
 * and GPX routes are shared by all users, Strava routes belong to the user who imported them.
 * The selected route is the user's own.
 */
export class RouteLibrary {
  constructor(
    private readonly db: SharedDatabase,
    private readonly user: { id: number; db: SbtDatabase },
    private readonly config: RouteConfig,
  ) {}

  /** The routes this user sees, newest first, without the (large) GPX text. */
  async list(): Promise<RouteSummary[]> {
    const routes = await this.db.routes
      .orderBy('createdAt')
      .reverse()
      .filter((r) => r.ownerUserId === undefined || r.ownerUserId === this.user.id)
      .toArray();
    return routes.map(({ gpx: _gpx, ...summary }) => summary);
  }

  /** Validates and stores a GPX file. Throws GpxParseError / RouteError for unusable files. */
  async importGpx(fileName: string, xml: string, builtIn = false): Promise<RouteSummary> {
    const fallbackName = fileName.replace(/\.gpx$/i, '') || 'Unnamed route';
    const record = { ...this.recordFrom(xml, fallbackName, null), createdAt: Date.now(), builtIn };
    const id = await this.db.routes.add(record as StoredRoute);
    return summaryOf({ ...record, id });
  }

  /**
   * Stores a route downloaded from Strava under Strava's name. A route imported before is
   * replaced in place (same id), so a selection or ride history keeps pointing at it.
   */
  async importStrava(strava: { id: string; name: string; updatedAt: string }, xml: string): Promise<RouteSummary> {
    const fields = {
      ...this.recordFrom(xml, strava.name, strava.name),
      stravaRouteId: strava.id,
      stravaUpdatedAt: strava.updatedAt,
      ownerUserId: this.user.id,
    };
    const existing = await this.ownStrava(strava.id);
    if (existing) {
      const updated = { ...existing, ...fields };
      await this.db.routes.put(updated);
      return summaryOf(updated);
    }
    const record = { ...fields, createdAt: Date.now(), builtIn: false };
    const id = await this.db.routes.add(record as StoredRoute);
    return summaryOf({ ...record, id });
  }

  /** This user's copy of a Strava route, if imported. */
  async findStrava(stravaRouteId: string): Promise<RouteSummary | null> {
    const stored = await this.ownStrava(stravaRouteId);
    return stored ? summaryOf(stored) : null;
  }

  private ownStrava(stravaRouteId: string): Promise<StoredRoute | undefined> {
    return this.db.routes.where('[ownerUserId+stravaRouteId]').equals([this.user.id, stravaRouteId]).first();
  }

  /** Validates GPX text (throws GpxParseError / RouteError) and derives the stored fields. */
  private recordFrom(xml: string, fallbackName: string, name: string | null) {
    const route = buildRoute(parseGpx(xml), this.config, fallbackName);
    return {
      name: name ?? route.name,
      gpx: xml,
      totalDistanceM: route.totalDistanceM,
      elevationGainM: route.elevationGainM,
      isLoop: route.isLoop,
      preview: outlineOf(route.points),
    };
  }

  async importTrack(track: GpxTrack, builtIn = false): Promise<RouteSummary> {
    return this.importGpx(`${track.name ?? 'route'}.gpx`, toGpx(track), builtIn);
  }

  async load(id: number): Promise<Route | null> {
    const stored = await this.db.routes.get(id);
    if (!stored) return null;
    // The stored name wins over the GPX's own, e.g. for Strava routes imported under Strava's name.
    return { ...buildRoute(parseGpx(stored.gpx), this.config, stored.name), name: stored.name };
  }

  async remove(id: number): Promise<void> {
    await this.db.routes.delete(id);
    if ((await this.getSelectedId()) === id) await this.user.db.settings.delete(SELECTED_KEY);
  }

  async getSelectedId(): Promise<number | null> {
    const setting = await this.user.db.settings.get(SELECTED_KEY);
    return typeof setting?.value === 'number' ? setting.value : null;
  }

  async setSelectedId(id: number | null): Promise<void> {
    if (id === null) await this.user.db.settings.delete(SELECTED_KEY);
    else await this.user.db.settings.put({ key: SELECTED_KEY, value: id });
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

function summaryOf(stored: StoredRoute): RouteSummary {
  const { gpx: _gpx, ...summary } = stored;
  return summary;
}

/** Simplified outline for list thumbnails: [x, y] in 0..1, y pointing down. */
export function outlineOf(points: LatLon[]): [number, number][] {
  if (points.length === 0) return [];
  const step = Math.max(1, Math.floor(points.length / PREVIEW_POINTS));
  const sampled = points.filter((_, i) => i % step === 0 || i === points.length - 1);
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
