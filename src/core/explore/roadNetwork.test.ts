import { describe, expect, it, vi } from 'vitest';
import { roadKit } from '../../../test/roadKit';
import { flushPromises, ManualClock } from '../time/clock';
import { cellBBox, cellKey, cellsAround, cellsBBox, overlapsBBox } from './cells';
import type { BBox, OsmWay } from './osm';
import { OverpassClient, OverpassError } from './overpass';
import { RoadNetwork, type CachedCell, type RoadCellCache, type RoadNetworkConfig } from './roadNetwork';

const config: RoadNetworkConfig = {
  // The test roads sit at a cell corner (48°N, 11°E): the start area is four cells.
  cells: { cellSizeDeg: 0.04, startRadiusM: 100, loadRadiusM: 5000, maxAgeDays: 30 },
  graph: { junctionMergeM: 15 },
  profile: { resampleSpacingM: 10, elevationSmoothingWindowM: 0, maxGradePct: 20 },
};

const kit = roadKit({ 1: [0, 0], 2: [200, 0], 3: [200, 200] });
const roads: OsmWay[] = [kit.way(1, [1, 2]), kit.way(2, [2, 3])];

class MemoryCache implements RoadCellCache {
  readonly cells = new Map<string, CachedCell>();
  async get(key: string) {
    return this.cells.get(key);
  }
  async put(cell: CachedCell) {
    this.cells.set(cell.key, cell);
  }
}

const terrain = { load: vi.fn(async () => {}), heightAt: () => 100 };

function setup() {
  const clock = new ManualClock(1_000_000);
  const cache = new MemoryCache();
  const overpass = { query: (b: BBox) => `q ${b.south}`, fetchRoads: vi.fn(async (_b: BBox) => roads) };
  const network = new RoadNetwork(cache, overpass, terrain, clock, config);
  return { clock, cache, overpass, network };
}

describe('cells', () => {
  it('keys and boxes cells on a degree grid', () => {
    expect(cellKey({ lat: 48.01, lon: 11.05 }, 0.04)).toBe('1200:276');
    expect(cellBBox('1200:276', 0.04)).toEqual({ south: 48, west: 11.04, north: 48.04, east: 11.08 });
  });

  it('lists the cells around a point, nearest first', () => {
    const p = { lat: 48.039, lon: 11.079 }; // near the north-east corner of 1200:276
    const keys = cellsAround(p, 500, 0.04);
    expect(keys).toHaveLength(4);
    expect(keys[0]).toBe('1200:276');
    expect(cellsAround({ lat: 48.02, lon: 11.06 }, 500, 0.04)).toEqual(['1200:276']);
  });
});

describe('cell boxes', () => {
  it('joins cells into one box', () => {
    expect(cellsBBox(['1200:275', '1201:276'], 0.04)).toEqual({ south: 48, west: 11, north: 48.08, east: 11.08 });
  });

  it('tells which cells a road may cross', () => {
    const box = cellBBox('1200:275', 0.04);
    expect(overlapsBBox([{ lat: 47.99, lon: 11.01 }, { lat: 48.01, lon: 11.01 }], box)).toBe(true);
    expect(overlapsBBox([{ lat: 47.99, lon: 11.01 }, { lat: 47.98, lon: 11.02 }], box)).toBe(false);
  });
});

/** Lets the background load run to the end. */
async function settle() {
  for (let i = 0; i < 5; i++) await flushPromises();
}

describe('RoadNetwork', () => {
  it('loads the start area in one request, then the wider area in one more', async () => {
    const { network, overpass, cache } = setup();
    const states: string[] = [];
    network.subscribe(() => states.push(network.getSnapshot().status));
    await network.loadAround(kit.at(1));
    const snap = network.getSnapshot();
    expect(snap.status).toBe('ready');
    expect(snap.graph!.edges).toHaveLength(2);
    expect(snap.profiles[0]!.elevationM.every((h) => h === 100)).toBe(true);
    expect(states[0]).toBe('loading');
    expect(overpass.fetchRoads).toHaveBeenCalledTimes(1);
    expect(overpass.fetchRoads.mock.calls[0]![0]).toEqual({ south: 47.96, west: 10.96, north: 48.04, east: 11.04 });
    expect(network.getSnapshot().background).toBe(true);

    await settle();
    expect(overpass.fetchRoads).toHaveBeenCalledTimes(2);
    expect(network.getSnapshot().background).toBe(false);
    // 5 km around a corner at 0.04° cells: 4 × 4 cells, all cached.
    expect(cache.cells.size).toBe(16);
    expect(network.covers(kit.at(1))).toBe(true);
  });

  it('caches each cell with only the roads that reach it', async () => {
    const { network, cache } = setup();
    await network.loadAround(kit.at(1));
    await settle();
    // Both roads lie north-east of the corner, in cell 1200:275, and start on its southern edge.
    expect(cache.cells.get('1200:275')!.ways.map((w) => w.id)).toEqual([1, 2]);
    expect(cache.cells.get('1199:275')!.ways.map((w) => w.id)).toEqual([1, 2]);
    expect(cache.cells.get('1198:274')!.ways).toEqual([]);
  });

  it('uses fresh cached cells and refetches stale or changed ones', async () => {
    const first = setup();
    await first.network.loadAround(kit.at(1));
    await settle();
    expect(first.overpass.fetchRoads).toHaveBeenCalledTimes(2);

    // Same cache, new session: nothing to fetch.
    const again = new RoadNetwork(first.cache, first.overpass, terrain, first.clock, config);
    await again.loadAround(kit.at(1));
    await settle();
    expect(first.overpass.fetchRoads).toHaveBeenCalledTimes(2);
    expect(again.getSnapshot().graph!.edges).toHaveLength(2);

    // Too old: fetched again.
    first.clock.advance(31 * 86_400_000);
    await new RoadNetwork(first.cache, first.overpass, terrain, first.clock, config).loadAround(kit.at(1));
    expect(first.overpass.fetchRoads).toHaveBeenCalledTimes(3);
    await settle();

    // Road filter changed (different query): fetched again.
    const changed = { ...first.overpass, query: (b: BBox) => `new ${b.south}` };
    await new RoadNetwork(first.cache, changed, terrain, first.clock, config).loadAround(kit.at(1));
    expect(first.overpass.fetchRoads).toHaveBeenCalledTimes(5);
  });

  it('does not wait for the background load or fetch its cells twice', async () => {
    const { network, overpass } = setup();
    let release: () => void = () => {};
    const hanging = new Promise<OsmWay[]>((resolve) => (release = () => resolve(roads)));
    // The start area loads, the background request hangs.
    overpass.fetchRoads.mockResolvedValueOnce(roads).mockImplementationOnce(() => hanging);
    await network.loadAround(kit.at(1));
    await settle();
    expect(overpass.fetchRoads).toHaveBeenCalledTimes(2);
    expect(network.getSnapshot().background).toBe(true);

    // A start a few km away, inside the background area: waits for those cells, no new request.
    let done = false;
    const elsewhere = network.loadAround({ lat: 48.05, lon: 11.05 }).then(() => (done = true));
    await settle();
    expect(done).toBe(false);
    expect(overpass.fetchRoads).toHaveBeenCalledTimes(2);
    release();
    await elsewhere;

    // A start outside it, while another background request hangs: asked for at once, not queued.
    await settle();
    overpass.fetchRoads.mockReset();
    overpass.fetchRoads.mockImplementation(() => new Promise(() => {}));
    void network.loadAround({ lat: 49, lon: 12 });
    await settle();
    expect(overpass.fetchRoads).toHaveBeenCalledTimes(1);
    const box = overpass.fetchRoads.mock.calls[0]![0];
    expect(box.south < 49 && box.north > 49 && box.west < 12 && box.east > 12).toBe(true);
  });

  it('reports a failed start area and keeps what it had', async () => {
    const { network, overpass } = setup();
    await network.loadAround(kit.at(1));
    await settle();
    overpass.fetchRoads.mockRejectedValueOnce(new OverpassError('busy'));
    await expect(network.loadAround({ lat: 49, lon: 12 })).rejects.toThrow('busy');
    const snap = network.getSnapshot();
    expect(snap.status).toBe('error');
    expect(snap.error).toBe('busy');
    expect(snap.graph!.edges).toHaveLength(2);
  });

  it('reports a failed background load without blocking the start', async () => {
    const { network, overpass } = setup();
    overpass.fetchRoads.mockResolvedValueOnce(roads).mockRejectedValueOnce(new OverpassError('busy'));
    await network.loadAround(kit.at(1));
    await settle();
    const snap = network.getSnapshot();
    expect(snap.status).toBe('ready');
    expect(snap.background).toBe(false);
    expect(snap.error).toBe('busy');
  });
});

describe('OverpassClient', () => {
  const roadsConfig = { highways: ['residential'], excludeTags: {} };
  const overpassConfig = { endpoints: ['https://a/api', 'https://b/api'], timeoutS: 60, attempts: 3, retryBaseMs: 1000 };
  const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
  const bbox = { south: 48, west: 11, north: 48.04, east: 11.04 };
  const element = { type: 'way', id: 1, nodes: [1, 2], geometry: [{ lat: 48, lon: 11 }, { lat: 48, lon: 11.001 }], tags: { highway: 'residential' } };

  it('posts the query and parses the roads', async () => {
    const fetchFn = vi.fn(async (_url: string, _init?: RequestInit) => ok({ elements: [element] }));
    const client = new OverpassClient(fetchFn, new ManualClock(), overpassConfig, roadsConfig);
    const ways = await client.fetchRoads(bbox);
    expect(ways.map((w) => w.id)).toEqual([1]);
    const [url, init] = fetchFn.mock.calls[0]!;
    expect(url).toBe('https://a/api');
    expect(init?.method).toBe('POST');
    expect(new URLSearchParams(init?.body as string).get('data')).toBe(client.query(bbox));
  });

  it('backs off and moves to the next server when busy', async () => {
    const clock = new ManualClock();
    const fetchFn = vi
      .fn<(url: string) => Promise<Response>>()
      .mockResolvedValueOnce(new Response('busy', { status: 504 }))
      .mockResolvedValueOnce(ok({ elements: [element], remark: 'runtime error: Query timed out' }))
      .mockResolvedValueOnce(ok({ elements: [element] }));
    const client = new OverpassClient(fetchFn, clock, overpassConfig, roadsConfig);
    const result = client.fetchRoads(bbox);
    await clock.advanceAsync(999);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    await clock.advanceAsync(1);
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(fetchFn.mock.calls[1]![0]).toBe('https://b/api');
    await clock.advanceAsync(2000);
    expect(await result).toHaveLength(1);
    // The server that answered (a, after b failed) is asked first next time.
    await client.fetchRoads(bbox).catch(() => {});
    expect(fetchFn.mock.calls[3]![0]).toBe('https://a/api');
  });

  it('starts with the server that answered last', async () => {
    const fetchFn = vi
      .fn<(url: string) => Promise<Response>>()
      .mockResolvedValueOnce(new Response('busy', { status: 502 }))
      .mockImplementation(async () => ok({ elements: [element] }));
    const clock = new ManualClock();
    const client = new OverpassClient(fetchFn, clock, overpassConfig, roadsConfig);
    const first = client.fetchRoads(bbox);
    await clock.advanceAsync(1000);
    await first;
    await client.fetchRoads(bbox);
    expect(fetchFn.mock.calls.map((c) => c[0])).toEqual(['https://a/api', 'https://b/api', 'https://b/api']);
  });

  it('gives up after the configured attempts', async () => {
    const clock = new ManualClock();
    const fetchFn = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    const client = new OverpassClient(fetchFn, clock, overpassConfig, roadsConfig);
    const result = client.fetchRoads(bbox);
    const check = expect(result).rejects.toThrow(/network error/);
    await clock.advanceAsync(10_000);
    await check;
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });

  it('does not retry client errors', async () => {
    const fetchFn = vi.fn(async () => new Response('bad query', { status: 400 }));
    const client = new OverpassClient(fetchFn, new ManualClock(), overpassConfig, roadsConfig);
    await expect(client.fetchRoads(bbox)).rejects.toThrow(/HTTP 400/);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
});
