import { describe, expect, it, vi } from 'vitest';
import { roadKit } from '../../../test/roadKit';
import { ManualClock } from '../time/clock';
import type { BBox } from './osm';
import { RoadNetwork, type CachedCell } from './roadNetwork';
import { angleBetween, StartPicker, type ExploreStart } from './startPicker';

// An east-west road (1→2) and a north-south one (2→3).
const kit = roadKit({ 1: [0, 0], 2: [300, 0], 3: [300, 300] });

function setup(
  saved: ExploreStart | null = null,
  fetchRoads = vi.fn(async (_b: BBox) => [kit.way(1, [1, 2]), kit.way(2, [2, 3])]),
  cached: CachedCell[] = [],
) {
  const cells = new Map<string, CachedCell>(cached.map((c) => [c.key, c]));
  const network = new RoadNetwork(
    { get: async (k) => cells.get(k), put: async (c) => void cells.set(c.key, c) },
    { query: () => 'q', fetchRoads },
    { load: async () => {}, heightAt: () => 0 },
    new ManualClock(),
    {
      cells: { cellSizeDeg: 0.04, startRadiusM: 200, loadRadiusM: 200, maxAgeDays: 30 },
      graph: { junctionMergeM: 15 },
      profile: { resampleSpacingM: 10, elevationSmoothingWindowM: 0, maxGradePct: 20 },
    },
  );
  const store = { load: vi.fn(async () => saved), save: vi.fn(async (_s: ExploreStart) => {}) };
  const picker = new StartPicker(network, store, { snapMaxM: 50 });
  return { network, store, picker };
}

describe('StartPicker', () => {
  it('snaps a click to the nearest road, heading along it', async () => {
    const { picker, store } = setup();
    await picker.pick(kit.point(100, 10));
    const { snapped, start, error } = picker.getSnapshot();
    expect(error).toBeNull();
    expect(snapped!.distanceM).toBeCloseTo(10, 0);
    expect(snapped!.direction).toBe('forward');
    expect(snapped!.headingDeg).toBeCloseTo(90, 0);
    expect(start!.lat).toBeCloseTo(kit.point(100, 0).lat, 7);
    expect(store.save).toHaveBeenCalledWith(start);
  });

  it('reverses the direction', async () => {
    const { picker } = setup();
    await picker.pick(kit.point(100, 10));
    picker.reverse();
    const { snapped, start } = picker.getSnapshot();
    expect(snapped!.direction).toBe('reverse');
    expect(snapped!.headingDeg).toBeCloseTo(270, 0);
    expect(start!.headingDeg).toBeCloseTo(270, 0);
  });

  it('keeps the previous heading where the new road allows', async () => {
    const { picker } = setup();
    await picker.pick(kit.point(100, 10));
    picker.reverse(); // heading west
    await picker.pick(kit.point(200, -5));
    expect(picker.getSnapshot().snapped!.headingDeg).toBeCloseTo(270, 0);
  });

  it('rejects clicks far from any road', async () => {
    const { picker } = setup();
    await picker.pick(kit.point(100, 200));
    expect(picker.getSnapshot().error).toMatch(/No road/);
    expect(picker.getSnapshot().snapped).toBeNull();
  });

  it('restores the saved start and snaps it once activated', async () => {
    const saved = { ...kit.point(300, 150), headingDeg: 180 };
    const { picker } = setup(saved);
    await picker.init();
    expect(picker.getSnapshot().start).toEqual(saved);
    expect(picker.getSnapshot().snapped).toBeNull();
    await picker.activate();
    const snapped = picker.getSnapshot().snapped!;
    expect(snapped.headingDeg).toBeCloseTo(180, 0);
    expect(snapped.direction).toBe('reverse');
  });

  it('shows load errors', async () => {
    const { picker } = setup(null, vi.fn(async () => Promise.reject(new Error('Could not load roads'))));
    await picker.pick(kit.point(100, 10));
    expect(picker.getSnapshot().error).toBe('Could not load roads');
  });
});

describe('StartPicker with a partial load', () => {
  it('snaps to the roads that did load and reports the rest', async () => {
    // The test roads sit at a cell corner (48°N, 11°E): four cells. One is cached, the request for the rest fails.
    const cached: CachedCell = { key: '1200:275', query: 'q', fetchedAt: 0, ways: [kit.way(1, [1, 2]), kit.way(2, [2, 3])] };
    const fetchRoads = vi.fn(async (_b: BBox) => Promise.reject(new Error('Could not load roads')));
    const { picker } = setup(null, fetchRoads, [cached]);
    await picker.pick(kit.point(100, 10));
    const snap = picker.getSnapshot();
    expect(fetchRoads).toHaveBeenCalledTimes(1);
    expect(snap.snapped).not.toBeNull();
    expect(snap.error).toBe('Some roads nearby are missing. Could not load roads');
  });
});

describe('angleBetween', () => {
  it('measures the smaller angle', () => {
    expect(angleBetween(10, 350)).toBe(20);
    expect(angleBetween(90, 270)).toBe(180);
    expect(angleBetween(0, 0)).toBe(0);
  });
});
