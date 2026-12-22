import type { SharedDatabase } from '../core/storage/sharedDb';
import type { MapTileLoader } from '../core/world/landscape';
import { tileUrl } from '../core/explore/terrain';
import type { FetchFn } from '../core/explore/overpass';
import type { Clock } from '../core/time/clock';

export interface MapTilesConfig {
  /** TileJSON describing where the current tiles are. */
  sourceUrl: string;
  /** Cached tiles older than this are fetched again. */
  maxAgeDays: number;
  attribution: string;
}

/** OpenStreetMap vector tiles for the 3D world, cached in IndexedDB. */
export function mapTileLoader(db: SharedDatabase, fetchFn: FetchFn, clock: Clock, config: MapTilesConfig): MapTileLoader {
  let template: Promise<string> | null = null;
  const findTemplate = async (): Promise<string> => {
    const response = await fetchFn(config.sourceUrl);
    if (!response.ok) throw new Error(`Map tile source failed: HTTP ${response.status}`);
    const url = ((await response.json()) as { tiles?: unknown[] }).tiles?.[0];
    if (typeof url !== 'string') throw new Error('Map tile source has no tile address');
    return url;
  };
  return async (z, x, y) => {
    const key = `${z}/${x}/${y}`;
    const cached = await db.mapTiles.get(key);
    if (cached && clock.now() - cached.fetchedAt < config.maxAgeDays * 86_400_000) return cached.data;
    try {
      template ??= findTemplate();
      const url = await template.catch((error: unknown) => {
        template = null;
        throw error;
      });
      const response = await fetchFn(tileUrl(url, z, x, y));
      // Tiles without any content don't exist.
      if (!response.ok && response.status !== 404) throw new Error(`Map tile ${key} failed: HTTP ${response.status}`);
      const data = response.ok ? await response.arrayBuffer() : new ArrayBuffer(0);
      await db.mapTiles.put({ key, data, fetchedAt: clock.now() });
      return data;
    } catch (error) {
      // An old tile beats none, e.g. offline.
      if (cached) return cached.data;
      throw error;
    }
  };
}
