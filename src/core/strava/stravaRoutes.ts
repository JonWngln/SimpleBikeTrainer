import { parseGpx } from '../route/gpx';
import { toGpx } from '../route/gpxWriter';
import { outlineOf, type RouteLibrary, type RouteSummary } from '../route/routeLibrary';
import type { Clock } from '../time/clock';
import { decodePolyline } from './polyline';
import type { StravaAccount, StravaConfig } from './stravaAccount';
import {
  exportRouteGpx,
  listRoutes,
  READ_ALL_SCOPE,
  routeStreams,
  STRAVA_ROUTE_TYPE_RIDE,
  StravaError,
  type Fetch,
  type StravaRouteSummary,
} from './stravaApi';

export interface StravaRouteItem extends StravaRouteSummary {
  /** Thumbnail outline in the library's preview format. */
  preview: [number, number][];
}

/** The athlete's Strava routes for the start dialog, and their import into the route library (SPEC §9). */
export class StravaRoutes {
  private cache: { at: number; athleteId: number; routes: StravaRouteItem[] } | null = null;

  constructor(
    private readonly account: StravaAccount,
    private readonly library: RouteLibrary,
    private readonly fetch: Fetch,
    private readonly clock: Clock,
    private readonly config: StravaConfig,
  ) {}

  /** Private routes are only listed with the `read_all` scope. */
  canSeePrivateRoutes(): boolean {
    return this.account.getSnapshot().scopes.includes(READ_ALL_SCOPE);
  }

  /** Newest ride routes first. Cached for `routeListTtlMin` unless `force`d. */
  async list(force = false): Promise<StravaRouteItem[]> {
    const athleteId = this.account.getSnapshot().athlete?.id;
    if (!athleteId) throw new StravaError('Not connected to Strava.');
    const fresh = this.cache && this.cache.athleteId === athleteId && this.clock.now() - this.cache.at < this.config.routeListTtlMin * 60_000;
    if (fresh && !force) return this.cache!.routes;

    const token = await this.account.accessToken();
    const all = await listRoutes(this.fetch, token, athleteId, this.config.routeFetchSize);
    const routes = all
      .filter((r) => r.type === STRAVA_ROUTE_TYPE_RIDE)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, this.config.routeListSize)
      .map((r) => ({ ...r, preview: r.summaryPolyline ? outlineOf(decodePolyline(r.summaryPolyline)) : [] }));
    this.cache = { at: this.clock.now(), athleteId, routes };
    return routes;
  }

  /** The library's copy, if this route was imported before and hasn't changed on Strava since. */
  async findImported(route: StravaRouteSummary): Promise<RouteSummary | null> {
    const existing = await this.library.findStrava(route.id);
    return existing && (existing.stravaUpdatedAt ?? '') >= route.updatedAt ? existing : null;
  }

  /** Downloads the route into the library, unless an up-to-date copy is there already. */
  async import(route: StravaRouteSummary): Promise<RouteSummary> {
    const current = await this.findImported(route);
    if (current) return current;
    const token = await this.account.accessToken();
    let xml = await exportRouteGpx(this.fetch, token, route.id);
    if (!hasElevation(xml)) {
      const streams = await routeStreams(this.fetch, token, route.id);
      if (streams.altitude) {
        const altitude = streams.altitude;
        xml = toGpx({ name: route.name, points: streams.latlng.map(([lat, lon], i) => ({ lat, lon, ele: altitude[i]! })) });
      }
    }
    return this.library.importStrava(route, xml);
  }
}

function hasElevation(xml: string): boolean {
  try {
    return parseGpx(xml).points.some((p) => p.ele !== null);
  } catch {
    // Let the import report the parse error.
    return true;
  }
}
