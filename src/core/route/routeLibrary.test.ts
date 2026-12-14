import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { SbtDatabase } from '../storage/db';
import { GpxParseError } from './gpx';
import type { RouteConfig } from './route';
import { RouteLibrary } from './routeLibrary';
import { syntheticLoop } from './synthetic';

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
const dbs: SbtDatabase[] = [];
function library() {
  const db = new SbtDatabase(`test-${counter++}`);
  dbs.push(db);
  return new RouteLibrary(db, config);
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
});
