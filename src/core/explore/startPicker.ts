import type { LatLon } from '../route/geo';
import { Emitter, type Unsubscribe } from '../util/emitter';
import type { RoadNetwork } from './roadNetwork';
import { snapToRoad, type RoadSnap } from './roadGraph';

/** Where an Explore ride starts: a point on a road and the direction of travel (persisted). */
export interface ExploreStart extends LatLon {
  headingDeg: number;
}

export interface StartStore {
  load(): Promise<ExploreStart | null>;
  save(start: ExploreStart): Promise<void>;
}

export interface SnappedStart extends RoadSnap {
  /** Travel along the edge's point order ('forward') or against it. */
  direction: 'forward' | 'reverse';
  headingDeg: number;
  roadName: string | null;
}

export interface StartPickerSnapshot {
  /** The chosen start, also before the roads around it are loaded. */
  start: ExploreStart | null;
  /** The start on the loaded road graph; null until loaded or if no road is near. */
  snapped: SnappedStart | null;
  error: string | null;
}

export interface StartPickerConfig {
  /** A click farther than this from any road is rejected. */
  snapMaxM: number;
}

/**
 * Explore start point (SPEC §7.1 "Start"): a map click snaps to the nearest loaded road, the
 * direction can be reversed, and the choice is remembered for the next ride.
 */
export class StartPicker {
  private snapshot: StartPickerSnapshot = { start: null, snapped: null, error: null };
  private readonly changes = new Emitter<StartPickerSnapshot>();
  private lastGraph: unknown = null;

  constructor(
    private readonly network: RoadNetwork,
    private readonly store: StartStore,
    private readonly config: StartPickerConfig,
  ) {
    // Edges are renumbered whenever the graph grows: snap again.
    network.subscribe(() => {
      const { graph } = network.getSnapshot();
      if (graph === this.lastGraph) return;
      this.lastGraph = graph;
      if (this.snapshot.start) this.update({ snapped: this.snap(this.snapshot.start, this.snapshot.start.headingDeg) });
    });
  }

  subscribe = (listener: () => void): Unsubscribe => this.changes.on(listener);

  getSnapshot = (): StartPickerSnapshot => this.snapshot;

  /** Restores the last start (without loading roads). */
  async init(): Promise<void> {
    const saved = await this.store.load();
    if (saved && !this.snapshot.start) this.update({ start: saved });
  }

  /** Loads the roads around the current start and snaps it. */
  async activate(): Promise<void> {
    const { start } = this.snapshot;
    if (start) await this.loadAndSnap(start, start.headingDeg);
  }

  /** Starts at the road nearest to `p`, keeping the previous heading where the road allows. */
  async pick(p: LatLon): Promise<void> {
    await this.loadAndSnap(p, this.snapshot.start?.headingDeg ?? null);
  }

  /** Turns the start direction around. */
  reverse(): void {
    const { snapped } = this.snapshot;
    if (!snapped) return;
    const direction = snapped.direction === 'forward' ? 'reverse' : 'forward';
    const headingDeg = (snapped.bearingDeg + (direction === 'forward' ? 0 : 180)) % 360;
    this.commit({ ...snapped, direction, headingDeg });
  }

  private async loadAndSnap(p: LatLon, headingDeg: number | null): Promise<void> {
    this.update({ error: null });
    let loadError: string | null = null;
    try {
      await this.network.loadAround(p);
    } catch (error) {
      // Roads that did load (or were cached) can still be used.
      loadError = error instanceof Error ? error.message : String(error);
    }
    const snapped = this.snap(p, headingDeg);
    if (!snapped) {
      this.update({ error: loadError ?? 'No road here. Click closer to a road.' });
      return;
    }
    this.commit(snapped);
    if (loadError) this.update({ error: `Some roads nearby are missing. ${loadError}` });
  }

  private snap(p: LatLon, headingDeg: number | null): SnappedStart | null {
    const graph = this.network.getSnapshot().graph;
    const road = graph ? snapToRoad(graph, p, this.config.snapMaxM) : null;
    if (!graph || !road) return null;
    const edge = graph.edges[road.edgeId]!;
    const reverse = headingDeg !== null && angleBetween(headingDeg, road.bearingDeg) > 90;
    return {
      ...road,
      direction: reverse ? 'reverse' : 'forward',
      headingDeg: reverse ? (road.bearingDeg + 180) % 360 : road.bearingDeg,
      roadName: edge.tags.name ?? edge.tags.ref ?? null,
    };
  }

  private commit(snapped: SnappedStart): void {
    const start: ExploreStart = { lat: snapped.lat, lon: snapped.lon, headingDeg: snapped.headingDeg };
    this.update({ start, snapped, error: null });
    void this.store.save(start).catch((error: unknown) => console.warn('Failed to save the Explore start', error));
  }

  private update(patch: Partial<StartPickerSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    this.changes.emit(this.snapshot);
  }
}

/** Smallest angle between two bearings, 0..180. */
export function angleBetween(a: number, b: number): number {
  const d = Math.abs(((a - b) % 360) + 360) % 360;
  return d > 180 ? 360 - d : d;
}
