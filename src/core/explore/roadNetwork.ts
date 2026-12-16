import type { RouteConfig } from '../route/route';
import type { LatLon } from '../route/geo';
import type { Clock } from '../time/clock';
import { Emitter, type Unsubscribe } from '../util/emitter';
import { cellBBox, cellsAround, cellsBBox, overlapsBBox, type CellConfig } from './cells';
import { profileEdge, type EdgeProfile } from './edgeProfile';
import type { OsmWay } from './osm';
import type { OverpassClient } from './overpass';
import { buildRoadGraph, type RoadGraph, type RoadGraphConfig } from './roadGraph';
import type { TerrainSampler } from './terrain';

/** Roads of one cell as fetched from Overpass. */
export interface CachedCell {
  key: string;
  /** The Overpass query for this cell; a different query (changed road filter) means the cell is stale. */
  query: string;
  fetchedAt: number;
  ways: OsmWay[];
}

export interface RoadCellCache {
  get(key: string): Promise<CachedCell | undefined>;
  put(cell: CachedCell): Promise<void>;
}

export interface RoadNetworkConfig {
  cells: CellConfig;
  graph: RoadGraphConfig;
  profile: Pick<RouteConfig, 'resampleSpacingM' | 'elevationSmoothingWindowM' | 'maxGradePct'>;
}

export interface RoadNetworkSnapshot {
  /** 'loading': the roads around a start are being fetched (the rider waits for these). */
  status: 'empty' | 'loading' | 'ready' | 'error';
  /** The wider area is being fetched in the background. */
  background: boolean;
  /** Last load error, also from a background load. */
  error: string | null;
  graph: RoadGraph | null;
  /** Elevation per edge, indexed like `graph.edges`. */
  profiles: EdgeProfile[];
}

const EMPTY: RoadNetworkSnapshot = { status: 'empty', background: false, error: null, graph: null, profiles: [] };

/**
 * The roads around the rider for Explore (SPEC §7.1): loads cells from the cache or Overpass,
 * builds the road graph and samples elevation for every edge. Framework-free store.
 *
 * All missing cells of one load are fetched in a single Overpass request (public servers
 * queue each request, so fewer requests is what makes loading fast). Cells being fetched are
 * shared, so a later load never asks for them twice.
 */
export class RoadNetwork {
  private snapshot: RoadNetworkSnapshot = EMPTY;
  private readonly changes = new Emitter<RoadNetworkSnapshot>();
  private readonly cells = new Map<string, OsmWay[]>();
  private readonly pending = new Map<string, Promise<void>>();
  private foreground = 0;
  /** The last start-area load failed (shown until the next one). */
  private foregroundFailed = false;
  private backgroundLoads = 0;
  private rebuilds = 0;

  constructor(
    private readonly cache: RoadCellCache,
    private readonly overpass: Pick<OverpassClient, 'fetchRoads' | 'query'>,
    private readonly terrain: Pick<TerrainSampler, 'load' | 'heightAt'>,
    private readonly clock: Clock,
    private readonly config: RoadNetworkConfig,
  ) {}

  subscribe = (listener: () => void): Unsubscribe => this.changes.on(listener);

  getSnapshot = (): RoadNetworkSnapshot => this.snapshot;

  /** True if the cell containing `p` is loaded. */
  covers(p: LatLon): boolean {
    return this.cells.has(cellsAround(p, 0, this.config.cells.cellSizeDeg)[0]!);
  }

  /**
   * Loads the roads within `startRadiusM` of `p` and resolves once they are in; the roads up to
   * `loadRadiusM` then follow in the background. Rejects if the start area could not be loaded
   * (roads that did load stay usable).
   */
  async loadAround(p: LatLon): Promise<void> {
    const { cellSizeDeg, startRadiusM, loadRadiusM } = this.config.cells;
    await this.ensure(cellsAround(p, startRadiusM, cellSizeDeg), 'foreground');
    // Only after success: a failed start area means the servers are busy, so don't add to it.
    void this.ensure(cellsAround(p, loadRadiusM, cellSizeDeg), 'background').catch(() => {});
  }

  private async ensure(keys: string[], mode: 'foreground' | 'background'): Promise<void> {
    const needed = keys.filter((key) => !this.cells.has(key));
    if (needed.length === 0) return;
    const toFetch = needed.filter((key) => !this.pending.has(key));
    if (toFetch.length > 0) {
      const batch = this.fetchCells(toFetch);
      for (const key of toFetch) this.pending.set(key, batch);
      void batch.catch(() => {}).finally(() => toFetch.forEach((key) => this.pending.delete(key)));
    }
    const waits = [...new Set(needed.map((key) => this.pending.get(key)!))];

    this.begin(mode);
    try {
      await Promise.all(waits);
      await this.rebuild();
      this.end(mode, null);
    } catch (error) {
      // Cells that did load (from the cache) are still worth showing.
      await this.rebuild().catch((e: unknown) => console.warn('Failed to build the Explore roads', e));
      this.end(mode, error instanceof Error ? error.message : String(error));
      throw error;
    }
  }

  /** Takes fresh cells from the cache and fetches the rest in one request. */
  private async fetchCells(keys: string[]): Promise<void> {
    const { cellSizeDeg, maxAgeDays } = this.config.cells;
    const queryOf = (key: string) => this.overpass.query(cellBBox(key, cellSizeDeg));
    const stale: string[] = [];
    for (const key of keys) {
      const cached = await this.cache.get(key);
      if (cached && cached.query === queryOf(key) && this.clock.now() - cached.fetchedAt < maxAgeDays * 86_400_000) {
        this.cells.set(key, cached.ways);
      } else {
        stale.push(key);
      }
    }
    if (stale.length === 0) return;

    const ways = await this.overpass.fetchRoads(cellsBBox(stale, cellSizeDeg));
    const fetchedAt = this.clock.now();
    for (const key of stale) {
      const box = cellBBox(key, cellSizeDeg);
      const inCell = ways.filter((w) => overlapsBBox(w.geometry, box));
      this.cells.set(key, inCell);
      await this.cache.put({ key, query: queryOf(key), fetchedAt, ways: inCell });
    }
  }

  private async rebuild(): Promise<void> {
    const generation = ++this.rebuilds;
    const graph = buildRoadGraph([...this.cells.values()].flat(), this.config.graph);
    await this.terrain.load(graph.edges.flatMap((e) => e.points));
    // A later rebuild (with more cells) may have finished first.
    if (generation !== this.rebuilds) return;
    const heightAt = (q: LatLon) => this.terrain.heightAt(q);
    const profiles = graph.edges.map((edge) => profileEdge(edge, heightAt, this.config.profile));
    this.update({ graph, profiles });
  }

  private begin(mode: 'foreground' | 'background'): void {
    if (mode === 'foreground') this.foreground++;
    else this.backgroundLoads++;
    this.update(this.status({ error: mode === 'foreground' ? null : this.snapshot.error }));
  }

  private end(mode: 'foreground' | 'background', error: string | null): void {
    if (mode === 'foreground') this.foreground--;
    else this.backgroundLoads--;
    if (mode === 'foreground') this.foregroundFailed = error !== null;
    // A successful load clears an older error: the background area includes the start area.
    this.update(this.status({ error }));
  }

  private status(patch: Partial<RoadNetworkSnapshot>): Partial<RoadNetworkSnapshot> {
    const status = this.foreground > 0 ? 'loading' : this.foregroundFailed ? 'error' : this.cells.size > 0 ? 'ready' : 'empty';
    return { ...patch, status, background: this.backgroundLoads > 0 };
  }

  private update(patch: Partial<RoadNetworkSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    this.changes.emit(this.snapshot);
  }
}
