import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import type Dexie from 'dexie';
import { SbtDatabase } from '../storage/db';
import { SharedDatabase } from '../storage/sharedDb';
import { GpxParseError } from './gpx';
import type { RouteConfig } from './route';
import { RouteLibrary } from './routeLibrary';
import { syntheticLoop } from './synthetic';
import { toGpx } from './gpxWriter';

const config: RouteConfig = {
  resampleSpacingM: 10,
  elevationSmoothingWindowM: 100,
  maxGradePct: 20,
  loopThresholdM: 50,
  headingLookaheadM: 40,
  minPointSpacingM: 0.5,
};

const loop = syntheticLoop({ center: { lat: 48, lon: 11 }, radiusM: 800, pointCount: 120, hills: 2, hillHeightM: 30, baseElevationM: 400 }, 'Test loop');

let counter = 0;
const dbs: Dexie[] = [];
function track<T extends Dexie>(db: T): T {
  dbs.push(db);
  return db;
}

/** A library for user 1 on a fresh shared database; `forUser` gives another user's view of it. */
function library() {
  const shared = track(new SharedDatabase(`shared-test-${counter++}`));
  const forUser = (id: number) => new RouteLibrary(shared, { id, db: track(new SbtDatabase(`user-test-${counter++}`)) }, config);
  return Object.assign(forUser(1), { forUser });
}

afterEach(async () => {
  for (const db of dbs.splice(0)) await db.delete();
});

describe('RouteLibrary', () => {
  it('imports, lists and loads a route', async () => {
    const lib = library();
    const summary = await lib.importTrack(loop);
    expect(summary).toMatchObject({ name: 'Test loop', isLoop: true, builtIn: false });
    expect(summary.totalDistanceM).toBeGreaterThan(4900);
    expect(summary.preview.length).toBeGreaterThan(10);
    for (const [x, y] of summary.preview) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(1);
    }

    const list = await lib.list();
    expect(list).toHaveLength(1);
    expect(list[0]).not.toHaveProperty('gpx');

    const route = await lib.load(summary.id);
    expect(route?.name).toBe('Test loop');
    expect(route?.totalDistanceM).toBeCloseTo(summary.totalDistanceM);
  });

  it('uses the file name when the GPX has no name', async () => {
    const lib = library();
    const xml = '<gpx><trk><trkseg><trkpt lat="1" lon="2"/><trkpt lat="1.01" lon="2"/></trkseg></trk></gpx>';
    expect((await lib.importGpx('Alpe.gpx', xml)).name).toBe('Alpe');
  });

  it('rejects invalid files without storing them', async () => {
    const lib = library();
    await expect(lib.importGpx('bad.gpx', '<nope')).rejects.toThrow(GpxParseError);
    expect(await lib.list()).toHaveLength(0);
  });

  it('remembers the selected route and clears it on delete', async () => {
    const lib = library();
    const { id } = await lib.importTrack(loop);
    await lib.setSelectedId(id);
    expect(await lib.getSelectedId()).toBe(id);
    await lib.remove(id);
    expect(await lib.getSelectedId()).toBeNull();
    expect(await lib.load(id)).toBeNull();
  });

  it('seeds built-in routes only into an empty library', async () => {
    const lib = library();
    await Promise.all([lib.seedIfEmpty([loop]), lib.seedIfEmpty([loop])]);
    await lib.seedIfEmpty([loop]);
    const list = await lib.list();
    expect(list).toHaveLength(1);
    expect(list[0]?.builtIn).toBe(true);
  });

  it('shares GPX routes but keeps Strava routes and the selection per user', async () => {
    const lib = library();
    const other = lib.forUser(2);
    const gpx = await lib.importTrack(loop);
    const xml = toGpx(loop);
    const mine = await lib.importStrava({ id: '42', name: 'Mine', updatedAt: 'a' }, xml);
    const theirs = await other.importStrava({ id: '42', name: 'Theirs', updatedAt: 'a' }, xml);

    expect(theirs.id).not.toBe(mine.id);
    expect((await lib.list()).map((r) => r.name).sort()).toEqual(['Mine', 'Test loop']);
    expect((await other.list()).map((r) => r.name).sort()).toEqual(['Test loop', 'Theirs']);
    expect((await lib.findStrava('42'))?.id).toBe(mine.id);
    expect((await other.findStrava('42'))?.id).toBe(theirs.id);

    // Re-importing replaces only the user's own copy.
    const updated = await other.importStrava({ id: '42', name: 'Theirs v2', updatedAt: 'b' }, xml);
    expect(updated.id).toBe(theirs.id);
    expect((await lib.findStrava('42'))?.name).toBe('Mine');

    await lib.setSelectedId(gpx.id);
    expect(await other.getSelectedId()).toBeNull();
  });
});
