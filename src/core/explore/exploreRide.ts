import type { RideWorld, RouteProgress } from '../engine/rideEngine';
import { haversineM, type LatLon } from '../route/geo';
import { Emitter, type Unsubscribe } from '../util/emitter';
import { ExploreNavigator, type NavigatorConfig, type UpcomingJunction } from './navigator';
import { snapToRoad, type RoadGraph } from './roadGraph';
import type { RoadNetwork } from './roadNetwork';
import { angleBetween, type ExploreStart } from './startPicker';

export interface ExploreRideConfig extends NavigatorConfig {
  /** A point is added to the ridden track every this many meters. */
  trailSpacingM: number;
  /** How far from its last position the rider may be found again on a reloaded road graph. */
  relocateMaxM: number;
}

export interface ExploreRideSnapshot {
  upcoming: UpcomingJunction | null;
  /** Where the rider has been. */
  trail: LatLon[];
  /** The road ahead to the next junction and along the selected way out of it. */
  ahead: LatLon[];
}

/**
 * An Explore ride for the ride engine (SPEC §7.1): positions come from the navigator on the
 * loaded road graph; the UI reads the upcoming junction and steers through `steer` / `choose`.
 */
export class ExploreRide implements RideWorld {
  private navigator: ExploreNavigator | null = null;
  private graph: RoadGraph | null = null;
  private distanceM = 0;
  private trail: LatLon[] = [];
  private snapshot: ExploreRideSnapshot = { upcoming: null, trail: [], ahead: [] };
  private readonly changes = new Emitter<ExploreRideSnapshot>();
  private readonly unsubscribeNetwork: Unsubscribe;

  constructor(
    private readonly network: RoadNetwork,
    private readonly startAt: ExploreStart,
    private readonly config: ExploreRideConfig,
  ) {
    // Roads loaded in the background renumber the edges: find the rider on the new graph.
    this.unsubscribeNetwork = network.subscribe(() => this.adopt());
  }

  subscribe = (listener: () => void): Unsubscribe => this.changes.on(listener);

  getSnapshot = (): ExploreRideSnapshot => this.snapshot;

  start(): RouteProgress {
    this.distanceM = 0;
    this.trail = [];
    this.navigator = this.locate(this.startAt, this.startAt.headingDeg, null);
    if (!this.navigator) throw new Error('No road at the Explore start');
    return this.progress();
  }

  advance(meters: number): RouteProgress {
    this.navigator?.advance(meters);
    this.distanceM += meters;
    return this.progress();
  }

  /** Moves the junction choice left (−1) or right (+1). */
  steer(delta: number): void {
    this.navigator?.steer(delta);
    this.publish();
  }

  /** Picks an option of the upcoming junction. */
  choose(index: number): void {
    this.navigator?.choose(index);
    this.publish();
  }

  dispose(): void {
    this.unsubscribeNetwork();
  }

  private progress(): RouteProgress {
    const position = this.navigator!.position();
    const last = this.trail.at(-1);
    if (!last || haversineM(last, position) >= this.config.trailSpacingM) this.trail.push({ lat: position.lat, lon: position.lon });
    this.publish();
    return { ...position, distanceM: this.distanceM, direction: 'forward', lap: 1 };
  }

  private publish(): void {
    const navigator = this.navigator;
    const here = navigator?.position();
    this.snapshot = {
      upcoming: navigator?.upcoming() ?? null,
      trail: here ? [...this.trail, { lat: here.lat, lon: here.lon }] : [...this.trail],
      ahead: navigator?.aheadLine() ?? [],
    };
    this.changes.emit(this.snapshot);
  }

  private adopt(): void {
    const { graph } = this.network.getSnapshot();
    if (!this.navigator || !graph || graph === this.graph) return;
    const here = this.navigator.position();
    const wayId = this.graph?.edges[this.navigator.currentStep.edgeId]?.wayId ?? null;
    const moved = this.locate(here, here.headingDeg, wayId);
    // Keep riding the old graph if the rider can't be found on the new one.
    if (moved) {
      this.navigator = moved;
      this.publish();
    }
  }

  /** A navigator at the road nearest to `p` (on way `wayId` if given), heading as close to `headingDeg` as the road allows. */
  private locate(p: LatLon, headingDeg: number, wayId: number | null): ExploreNavigator | null {
    const { graph, profiles } = this.network.getSnapshot();
    if (!graph) return null;
    const candidates = wayId === null ? graph : { ...graph, edges: graph.edges.filter((e) => e.wayId === wayId) };
    const snap = snapToRoad(candidates, p, this.config.relocateMaxM) ?? (wayId === null ? null : snapToRoad(graph, p, this.config.relocateMaxM));
    if (!snap) return null;
    this.graph = graph;
    const forward = angleBetween(snap.bearingDeg, headingDeg) <= 90;
    return new ExploreNavigator(graph, profiles, this.config, { edgeId: snap.edgeId, forward }, snap.offsetM);
  }
}
