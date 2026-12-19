import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { FakeStrava } from '../../../test/fakeStrava';
import { toGpx } from '../route/gpxWriter';
import type { RouteConfig } from '../route/route';
import { RouteLibrary } from '../route/routeLibrary';
import { syntheticLoop } from '../route/synthetic';
import type Dexie from 'dexie';
import { SbtDatabase } from '../storage/db';
import { SharedDatabase } from '../storage/sharedDb';
import { ManualClock } from '../time/clock';
import { decodePolyline } from './polyline';
import { StravaAccount, type StravaConfig } from './stravaAccount';
import { StravaRoutes } from './stravaRoutes';

const config: StravaConfig = { refreshMarginS: 300, pollIntervalMs: 2000, pollTimeoutMs: 10_000, routeListSize: 2, routeFetchSize: 30, routeListTtlMin: 10 };
const routeConfig: RouteConfig = { resampleSpacingM: 10, elevationSmoothingWindowM: 100, maxGradePct: 20, loopThresholdM: 50, headingLookaheadM: 40, minPointSpacingM: 0.5 };
const NOW = 1_900_000_000_000;
/** Larger than Number.MAX_SAFE_INTEGER, like real Strava route ids. */
const BIG_ID = '3344556677889900112';

const loop = syntheticLoop({ center: { lat: 48, lon: 11 }, radiusM: 800, pointCount: 120, hills: 2, hillHeightM: 30, baseElevationM: 400 }, 'GPX name');
const loopGpx = toGpx(loop);

let counter = 0;
const dbs: Dexie[] = [];
afterEach(async () => {
  for (const db of dbs.splice(0)) await db.delete();
});

function apiRoute(id: string, name: string, createdAt: string, extra: Record<string, unknown> = {}) {
  return { id: Number(id), id_str: id, name, distance: 5000, elevation_gain: 60, type: 1, created_at: createdAt, updated_at: createdAt, map: { summary_polyline: '_p~iF~ps|U_ulLnnqC_mqNvxq`@' }, ...extra };
}

async function setup(scope = 'read,read_all,activity:read_all,activity:write') {
  const db = new SbtDatabase(`strava-routes-test-${counter++}`);
  dbs.push(db);
  const strava = new FakeStrava();
  const clock = new ManualClock(NOW);
  const account = new StravaAccount(db, strava.fetch, clock, config, () => 'state-1');
  await account.load();
  await account.setApp('12345', 'a'.repeat(40));
  await account.beginConnect('http://localhost:5173/');
  await account.completeConnect(new URLSearchParams({ state: 'state-1', code: 'the-code', scope }));
  const shared = new SharedDatabase(`strava-routes-shared-${counter++}`);
  dbs.push(shared);
  const library = new RouteLibrary(shared, { id: 1, db }, routeConfig);
  const routes = new StravaRoutes(account, library, strava.fetch, clock, config);
  return { db, strava, clock, account, library, routes };
}

const apiCalls = (strava: FakeStrava, part: string) => strava.requests.filter((r) => r.url.includes(part)).length;

describe('decodePolyline', () => {
  it('decodes the reference example', () => {
    expect(decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@')).toEqual([
      { lat: 38.5, lon: -120.2 },
      { lat: 40.7, lon: -120.95 },
      { lat: 43.252, lon: -126.453 },
    ]);
  });

  it('stops at malformed input instead of throwing', () => {
    expect(decodePolyline('')).toEqual([]);
    expect(decodePolyline('_p~iF~ps|U_ulL')).toHaveLength(1);
  });
});

describe('Strava scopes', () => {
  it('stores the granted scopes and assumes the old ones for older connections', async () => {
    const { db, strava, clock, account, routes } = await setup();
    expect(account.getSnapshot().scopes).toContain('read_all');
    expect(routes.canSeePrivateRoutes()).toBe(true);

    // A connection saved before scopes were stored.
    const row = await db.settings.get('strava');
    await db.settings.put({ key: 'strava', value: { ...(row!.value as object), scopes: undefined } });
    const reloaded = new StravaAccount(db, strava.fetch, clock, config);
    await reloaded.load();
    expect(reloaded.getSnapshot().scopes).toEqual(['read', 'activity:write']);
  });

  it('reports when private routes are not readable', async () => {
    const { routes } = await setup('read,activity:write');
    expect(routes.canSeePrivateRoutes()).toBe(false);
  });
});

describe('StravaRoutes', () => {
  it('lists the newest ride routes and keeps ids as strings', async () => {
    const { strava, routes } = await setup();
    strava.routes = [
      apiRoute('11', 'Old', '2026-01-01T10:00:00Z'),
      apiRoute(BIG_ID, 'Newest', '2026-12-01T10:00:00Z'),
      apiRoute('12', 'A run', '2026-12-10T10:00:00Z', { type: 2 }),
      apiRoute('13', 'Middle', '2026-06-01T10:00:00Z'),
    ];
    const list = await routes.list();
    expect(list.map((r) => r.name)).toEqual(['Newest', 'Middle']);
    expect(list[0]!.id).toBe(BIG_ID);
    expect(list[0]!.preview.length).toBe(3);
    expect(strava.requests.find((r) => r.url.includes('/routes?'))!.url).toBe('https://www.strava.com/api/v3/athletes/42/routes?page=1&per_page=30');
  });

  it('reuses the list until it expires or a refresh is forced', async () => {
    const { strava, clock, routes } = await setup();
    strava.routes = [apiRoute('11', 'A', '2026-01-01T10:00:00Z')];
    await routes.list();
    await routes.list();
    expect(apiCalls(strava, '/routes?')).toBe(1);
    await routes.list(true);
    expect(apiCalls(strava, '/routes?')).toBe(2);
    clock.advance(10 * 60_000);
    await routes.list();
    expect(apiCalls(strava, '/routes?')).toBe(3);
  });

  it('imports a route under its Strava name and does not download it twice', async () => {
    const { strava, library, routes } = await setup();
    const route = apiRoute(BIG_ID, 'Strava name', '2026-12-01T10:00:00Z');
    strava.routes = [route];
    strava.routeGpx.set(BIG_ID, loopGpx);
    const [item] = await routes.list();

    const imported = await routes.import(item!);
    expect(imported).toMatchObject({ name: 'Strava name', stravaRouteId: BIG_ID, stravaUpdatedAt: '2026-12-01T10:00:00Z', isLoop: true });
    expect(await routes.findImported(item!)).toMatchObject({ id: imported.id });

    const again = await routes.import(item!);
    expect(again.id).toBe(imported.id);
    expect(apiCalls(strava, '/export_gpx')).toBe(1);
    expect(await library.list()).toHaveLength(1);
    expect((await library.load(imported.id))!.name).toBe('Strava name');
  });

  it('replaces an import in place when the route changed on Strava', async () => {
    const { strava, library, routes } = await setup();
    strava.routeGpx.set('11', loopGpx);
    strava.routes = [apiRoute('11', 'Before', '2026-01-01T10:00:00Z')];
    const first = await routes.import((await routes.list())[0]!);

    strava.routes = [{ ...apiRoute('11', 'After', '2026-01-01T10:00:00Z'), updated_at: '2026-12-01T10:00:00Z' }];
    const item = (await routes.list(true))[0]!;
    expect(await routes.findImported(item)).toBeNull();
    const second = await routes.import(item);
    expect(second.id).toBe(first.id);
    expect(second.name).toBe('After');
    expect(apiCalls(strava, '/export_gpx')).toBe(2);
    expect(await library.list()).toHaveLength(1);
  });

  it('takes the elevation from the streams when the GPX has none', async () => {
    const { strava, library, routes } = await setup();
    const flat = toGpx({ name: 'x', points: loop.points.map((p) => ({ ...p, ele: null })) });
    strava.routeGpx.set('11', flat);
    strava.routeStreams.set('11', [
      { type: 'latlng', data: loop.points.map((p) => [p.lat, p.lon]) },
      { type: 'altitude', data: loop.points.map((p) => p.ele) },
    ]);
    strava.routes = [apiRoute('11', 'No elevation', '2026-01-01T10:00:00Z')];
    const summary = await routes.import((await routes.list())[0]!);
    expect(summary.elevationGainM).toBeGreaterThan(20);
    expect((await library.load(summary.id))!.name).toBe('No elevation');
  });
});
