import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { afterEach, describe, expect, it } from 'vitest';
import { SharedDatabase } from '../core/storage/sharedDb';
import { ManualClock } from '../core/time/clock';
import { mapTileLoader } from './mapTiles';

const NAME = 'map-tiles-test';
const DAY = 86_400_000;
const config = { sourceUrl: 'https://tiles.test/source', maxAgeDays: 10, attribution: '' };

afterEach(() => Dexie.delete(NAME));

function setup() {
  const clock = new ManualClock(1000 * DAY);
  const requests: string[] = [];
  const net = { online: true, status: 200, content: 7 };
  const load = mapTileLoader(
    new SharedDatabase(NAME),
    async (url) => {
      requests.push(url);
      if (!net.online) throw new TypeError('offline');
      if (url === config.sourceUrl) return new Response(JSON.stringify({ tiles: ['https://tiles.test/v1/{z}/{x}/{y}.pbf'] }));
      return new Response(net.status === 200 ? new Uint8Array([net.content]) : null, { status: net.status });
    },
    clock,
    config,
  );
  return { clock, requests, net, load: async () => [...new Uint8Array(await load(14, 1, 2))] };
}

describe('mapTileLoader', () => {
  it('downloads a tile once and then takes it from the cache', async () => {
    const { requests, load } = setup();
    expect(await load()).toEqual([7]);
    expect(await load()).toEqual([7]);
    expect(requests).toEqual([config.sourceUrl, 'https://tiles.test/v1/14/1/2.pbf']);
  });

  it('refreshes old tiles, but keeps using them while offline', async () => {
    const { clock, net, load } = setup();
    await load();
    clock.advance(11 * DAY);
    net.online = false;
    expect(await load()).toEqual([7]);
    net.online = true;
    net.content = 8;
    expect(await load()).toEqual([8]);
  });

  it('recovers after a failed start and does not store errors', async () => {
    const { net, load } = setup();
    net.online = false;
    await expect(load()).rejects.toThrow('offline');
    net.online = true;
    net.status = 503;
    await expect(load()).rejects.toThrow('503');
    net.status = 200;
    expect(await load()).toEqual([7]);
  });

  it('treats a tile that does not exist as empty', async () => {
    const { net, load } = setup();
    net.status = 404;
    expect(await load()).toEqual([]);
  });
});
