import { describe, expect, it, vi } from 'vitest';
import { roadKit } from '../../../test/roadKit';
import { flushPromises, ManualClock } from '../time/clock';
import { ExploreRide, type ExploreRideConfig } from './exploreRide';
import type { BBox, OsmWay } from './osm';
import { RoadNetwork, type CachedCell } from './roadNetwork';

const config: ExploreRideConfig = {
  junctionMergeM: 15,
  bearingSampleM: 30,
  straightMaxDeg: 45,
  tieDeg: 20,
  uTurnMinDeg: 150,
  headingLookaheadM: 40,
  planAheadM: 2000,
  trailSpacingM: 5,
  relocateMaxM: 50,
};

// A road east from the origin with a junction at 300 m (north / south / straight on).
const kit = roadKit({ 1: [0, 0], 2: [300, 0], 3: [600, 0], 4: [300, 300], 5: [300, -300] });
const roads: OsmWay[] = [kit.way(1, [1, 2, 3]), kit.way(2, [4, 2, 5])];

function network(fetchRoads = vi.fn(async (_b: BBox) => roads)) {
  const cells = new Map<string, CachedCell>();
  return new RoadNetwork(
    { get: async (k) => cells.get(k), put: async (c) => void cells.set(c.key, c) },
    { query: () => 'q', fetchRoads },
    { load: async () => {}, heightAt: () => 0 },
    new ManualClock(),
    {
      cells: { cellSizeDeg: 0.04, startRadiusM: 100, loadRadiusM: 100, maxAgeDays: 30 },
      graph: { junctionMergeM: 15 },
      profile: { resampleSpacingM: 10, elevationSmoothingWindowM: 0, maxGradePct: 20 },
    },
  );
}

describe('ExploreRide', () => {
  it('starts at the chosen point and direction and rides on', async () => {
    const net = network();
    await net.loadAround(kit.at(1));
    const ride = new ExploreRide(net, { ...kit.point(100, 5), headingDeg: 80 }, config);
    const start = ride.start();
    expect(start.lon).toBeCloseTo(kit.point(100, 0).lon, 6);
    expect(start.headingDeg).toBeCloseTo(90, 0);
    expect(start.distanceM).toBe(0);
    const later = ride.advance(100);
    expect(later.distanceM).toBe(100);
    expect(later.lon).toBeCloseTo(kit.point(200, 0).lon, 6);
    expect(ride.getSnapshot().upcoming!.distanceM).toBeCloseTo(100, 0);
    expect(ride.getSnapshot().trail.length).toBeGreaterThan(1);
  });

  it('turns where the rider steers', async () => {
    const net = network();
    await net.loadAround(kit.at(1));
    const ride = new ExploreRide(net, { ...kit.point(100, 0), headingDeg: 90 }, config);
    ride.start();
    const changes = vi.fn();
    ride.subscribe(changes);
    ride.steer(1); // right = south
    expect(changes).toHaveBeenCalled();
    const p = ride.advance(300);
    expect(p.lat).toBeCloseTo(kit.point(300, -100).lat, 6);
    expect(p.headingDeg).toBeCloseTo(180, 0);
    // The line ahead runs to the dead end of the southern road (and back from there).
    const southEnd = kit.point(300, -300).lat;
    expect(ride.getSnapshot().ahead.some((q) => Math.abs(q.lat - southEnd) < 1e-6)).toBe(true);
  });

  it('heads the other way when the start heading says so', async () => {
    const net = network();
    await net.loadAround(kit.at(1));
    const ride = new ExploreRide(net, { ...kit.point(100, 0), headingDeg: 260 }, config);
    expect(ride.start().headingDeg).toBeCloseTo(270, 0);
  });

  it('keeps the rider in place when more roads load during the ride', async () => {
    const k2 = roadKit({ 3: [600, 0], 6: [600, 200] });
    const more: OsmWay[] = [...roads, k2.way(3, [3, 6])];
    const fetchRoads = vi.fn(async (b: BBox) => (b.north > 48.05 ? more : roads));
    const net = network(fetchRoads);
    await net.loadAround(kit.at(1));
    const ride = new ExploreRide(net, { ...kit.point(100, 0), headingDeg: 90 }, config);
    ride.start();
    const before = ride.advance(50);
    // Load an area further north that returns the extra road: the graph is rebuilt.
    await net.loadAround({ lat: 48.06, lon: 11.0 });
    await flushPromises();
    const after = ride.advance(0);
    expect(after.lon).toBeCloseTo(before.lon, 7);
    expect(after.lat).toBeCloseTo(before.lat, 7);
    expect(after.headingDeg).toBeCloseTo(90, 0);
    ride.dispose();
  });

  it('fails to start where there is no road', async () => {
    const net = network();
    await net.loadAround(kit.at(1));
    const ride = new ExploreRide(net, { ...kit.point(100, 500), headingDeg: 0 }, config);
    expect(() => ride.start()).toThrow(/No road/);
  });
});
