import type { ExploreConfig } from '../config';
import type { RouteConfig } from '../core/route/route';
import { ExploreRide } from '../core/explore/exploreRide';
import { OverpassClient, type FetchFn } from '../core/explore/overpass';
import { RoadNetwork, type RoadCellCache } from '../core/explore/roadNetwork';
import { StartPicker, type ExploreStart, type StartStore } from '../core/explore/startPicker';
import { TerrainSampler, tileUrl, type TerrainTile, type TerrainTileLoader } from '../core/explore/terrain';
import type { SbtDatabase } from '../core/storage/db';
import type { SharedDatabase } from '../core/storage/sharedDb';
import type { Clock } from '../core/time/clock';
import { Emitter, type Unsubscribe } from '../core/util/emitter';

const START_KEY = 'exploreStart';

/**
 * Wires the Explore road network and start picker to IndexedDB and the network (SPEC §7.1).
 * Road and elevation caches are shared by all users; the start point is the user's own.
 */
export function createExplore(shared: SharedDatabase, db: SbtDatabase, fetchFn: FetchFn, clock: Clock, config: ExploreConfig, routeConfig: RouteConfig) {
  const cache: RoadCellCache = {
    get: (key) => shared.exploreCells.get(key),
    put: async (cell) => void (await shared.exploreCells.put(cell)),
  };
  const overpass = new OverpassClient(fetchFn, clock, config.overpass, config.roads);
  const terrainLoader = browserTerrainLoader(shared, fetchFn, config.terrain.tileUrl);
  const terrain = new TerrainSampler(terrainLoader, config.terrain.zoom);
  const network = new RoadNetwork(cache, overpass, terrain, clock, {
    cells: config.cells,
    graph: config.graph,
    profile: routeConfig,
  });
  const store: StartStore = {
    async load() {
      const value = (await db.settings.get(START_KEY))?.value;
      return isStart(value) ? value : null;
    },
    save: async (start) => void (await db.settings.put({ key: START_KEY, value: start })),
  };
  const startPicker = new StartPicker(network, store, config.start);
  void startPicker.init().catch((error: unknown) => console.warn('Failed to load the Explore start', error));
  const rides = new ExploreRides(network, startPicker, { ...config.riding, junctionMergeM: config.graph.junctionMergeM, headingLookaheadM: routeConfig.headingLookaheadM });
  return { network, startPicker, rides, terrainLoader };
}

/** The current Explore ride, if any: created when a ride starts in Explore (store for the UI). */
export class ExploreRides {
  private current: ExploreRide | null = null;
  private readonly changes = new Emitter<ExploreRide | null>();

  constructor(
    private readonly network: RoadNetwork,
    private readonly startPicker: StartPicker,
    private readonly config: ConstructorParameters<typeof ExploreRide>[2],
  ) {}

  subscribe = (listener: () => void): Unsubscribe => this.changes.on(listener);

  getSnapshot = (): ExploreRide | null => this.current;

  /** A new ride from the chosen start; null if no start is chosen. */
  create(): ExploreRide | null {
    const start = this.startPicker.getSnapshot().start;
    if (!start) return null;
    this.set(new ExploreRide(this.network, start, this.config));
    return this.current;
  }

  /** Ends Explore (a route is ridden instead). */
  clear(): void {
    this.set(null);
  }

  /** Arrow keys: move the junction choice. */
  steer(delta: number): void {
    this.current?.steer(delta);
  }

  private set(ride: ExploreRide | null): void {
    this.current?.dispose();
    this.current = ride;
    this.changes.emit(ride);
  }
}

function isStart(value: unknown): value is ExploreStart {
  const v = value as Partial<ExploreStart> | null;
  return typeof v?.lat === 'number' && typeof v.lon === 'number' && typeof v.headingDeg === 'number';
}

/** Loads Terrarium PNG tiles (cached as bytes in IndexedDB) and decodes their pixels. Browser only. */
function browserTerrainLoader(db: SharedDatabase, fetchFn: FetchFn, template: string): TerrainTileLoader {
  return async (z, x, y) => {
    const key = `${z}/${x}/${y}`;
    let png = (await db.terrainTiles.get(key))?.png;
    if (!png) {
      const response = await fetchFn(tileUrl(template, z, x, y));
      if (!response.ok) throw new Error(`Elevation tile ${key} failed: HTTP ${response.status}`);
      png = await response.arrayBuffer();
      await db.terrainTiles.put({ key, png, fetchedAt: Date.now() });
    }
    return decodePng(png);
  };
}

async function decodePng(png: ArrayBuffer): Promise<TerrainTile> {
  // Heights are encoded in the colour channels: they must reach us unchanged.
  const bitmap = await createImageBitmap(new Blob([png], { type: 'image/png' }), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  // Read the size before close(), which resets it to 0.
  const { width, height } = bitmap;
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('No 2D canvas for decoding elevation tiles');
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  const { data } = context.getImageData(0, 0, width, height);
  return { size: width, data };
}

export type Explore = ReturnType<typeof createExplore>;
