import type { Route } from '../route/route';
import type { StoredSegment } from '../storage/db';
import { Emitter, type Unsubscribe } from '../util/emitter';
import { matchSegments, type SegmentMatchConfig, type SegmentOnRoute } from './segmentMatch';
import type { SegmentSync } from './segmentSync';

export interface RouteSegment extends SegmentOnRoute {
  segment: StoredSegment;
}

export interface SegmentsOnRouteState {
  /** The route the matches belong to. */
  route: Route | null;
  /** Ordered by where they start on the route. */
  matches: RouteSegment[];
}

interface RouteSource {
  getRoute(): Route | null;
  subscribe(listener: () => void): Unsubscribe;
}

/** The synced starred segments that lie on the selected route, recomputed when either changes. */
export class SegmentsOnRoute {
  private state: SegmentsOnRouteState = { route: null, matches: [] };
  private readonly changes = new Emitter<SegmentsOnRouteState>();
  private segments: StoredSegment[] = [];
  private syncKey = '';
  private generation = 0;

  constructor(
    private readonly sync: SegmentSync,
    private readonly routes: RouteSource,
    private readonly config: SegmentMatchConfig,
  ) {}

  subscribe = (listener: () => void): Unsubscribe => this.changes.on(listener);

  getSnapshot = (): SegmentsOnRouteState => this.state;

  /** Starts following route and sync changes. */
  start(): Unsubscribe {
    const offRoute = this.routes.subscribe(() => {
      if (this.routes.getRoute() !== this.state.route) this.recompute();
    });
    const offSync = this.sync.subscribe(() => {
      const s = this.sync.getSnapshot();
      const key = `${s.loaded}:${s.running}:${s.starred}:${s.complete}:${s.done}`;
      if (key === this.syncKey) return;
      this.syncKey = key;
      void this.reloadSegments();
    });
    void this.reloadSegments();
    return () => {
      offRoute();
      offSync();
    };
  }

  private async reloadSegments(): Promise<void> {
    const generation = ++this.generation;
    const segments = await this.sync.segments();
    if (generation !== this.generation) return;
    this.segments = segments;
    this.recompute();
  }

  private recompute(): void {
    const route = this.routes.getRoute();
    const byId = new Map(this.segments.map((s) => [s.id, s]));
    const matches = route
      ? matchSegments(route, this.segments, this.config).map((m) => ({ ...m, segment: byId.get(m.segmentId)! }))
      : [];
    this.state = { route, matches };
    this.changes.emit(this.state);
  }
}
