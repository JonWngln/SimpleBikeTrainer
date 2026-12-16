import { bearingDeg, type LatLon } from '../route/geo';
import { elevationAt, type EdgeProfile } from './edgeProfile';
import { edgeOf, endNode, junctionAt, pointOnStep, type Junction, type JunctionConfig, type Step } from './junctions';
import { nodeKind, type RoadGraph } from './roadGraph';

export interface NavigatorConfig extends JunctionConfig {
  /** Heading is the bearing to the point this far ahead (as on routes). */
  headingLookaheadM: number;
  /** The path is planned at most this far ahead when no junction comes first. */
  planAheadM: number;
}

export interface ExplorePosition extends LatLon {
  elevationM: number;
  /** Grade in the direction of travel. */
  gradePct: number;
  headingDeg: number;
}

export interface UpcomingJunction {
  junction: Junction;
  /** Distance from the rider to the junction. */
  distanceM: number;
  /** Index of the option that will be taken: the rider's choice, else the default. */
  selected: number;
}

/**
 * Rides the road graph (SPEC §7.1 "Riding"): follows the road through nodes without a choice,
 * turns around at dead ends and, at junctions, takes the chosen or the default way. Pure:
 * driven by `advance`.
 */
export class ExploreNavigator {
  private step: Step;
  /** Distance along the current step, in the direction of travel. */
  private offsetM: number;
  /** Steps after the current one, up to the next junction. */
  private ahead: Step[] = [];
  /** The junction at the end of `ahead`, if one was reached while planning. */
  private next: Junction | null = null;
  private choice: number | null = null;

  constructor(
    private readonly graph: RoadGraph,
    private readonly profiles: EdgeProfile[],
    private readonly config: NavigatorConfig,
    start: Step,
    /** Distance along the start edge in its point order. */
    startOffsetM: number,
  ) {
    const length = edgeOf(graph, start).lengthM;
    this.step = start;
    this.offsetM = Math.min(length, Math.max(0, start.forward ? startOffsetM : length - startOffsetM));
    this.plan();
  }

  get currentStep(): Step {
    return this.step;
  }

  position(): ExplorePosition {
    const edge = edgeOf(this.graph, this.step);
    const here = pointOnStep(this.graph, this.step, this.offsetM);
    const edgeOffset = this.step.forward ? this.offsetM : edge.lengthM - this.offsetM;
    const profile = this.profiles[edge.id];
    return {
      lat: here.lat,
      lon: here.lon,
      elevationM: profile ? elevationAt(profile, edgeOffset) : 0,
      gradePct: profile ? gradeAt(profile, edgeOffset, this.step.forward) : 0,
      headingDeg: this.heading(here),
    };
  }

  /** Moves `meters` along the planned path, planning further as junctions are passed. */
  advance(meters: number): void {
    let remaining = Math.max(0, meters);
    for (let guard = 0; guard < 10_000; guard++) {
      const length = edgeOf(this.graph, this.step).lengthM;
      if (this.offsetM + remaining < length) {
        this.offsetM += remaining;
        return;
      }
      remaining -= length - this.offsetM;
      this.enterNext();
    }
  }

  /** The next junction ahead, with the option that will be taken. */
  upcoming(): UpcomingJunction | null {
    if (!this.next || this.next.options.length === 0) return null;
    const distanceM = edgeOf(this.graph, this.step).lengthM - this.offsetM + this.ahead.reduce((sum, s) => sum + edgeOf(this.graph, s).lengthM, 0);
    return { junction: this.next, distanceM, selected: this.choice ?? this.next.defaultIndex };
  }

  /** Chooses an option of the upcoming junction (an index into its options). */
  choose(index: number): void {
    if (this.next && index >= 0 && index < this.next.options.length) this.choice = index;
  }

  /** Moves the choice one option to the left (−1) or right (+1). */
  steer(delta: number): void {
    const upcoming = this.upcoming();
    if (upcoming) this.choose(Math.min(upcoming.junction.options.length - 1, Math.max(0, upcoming.selected + delta)));
  }

  /** The road ahead: to the next junction and along the selected option's exit road. */
  aheadLine(): LatLon[] {
    const steps = [...this.ahead];
    const upcoming = this.upcoming();
    if (upcoming) steps.push(...upcoming.junction.options[upcoming.selected]!.steps);
    const points: LatLon[] = [pointOnStep(this.graph, this.step, this.offsetM)];
    const add = (step: Step, from: number) => {
      const edge = edgeOf(this.graph, step);
      const offsets = edge.cumulativeM.map((c) => (step.forward ? c : edge.lengthM - c)).filter((d) => d > from);
      offsets.sort((a, b) => a - b);
      for (const d of offsets) points.push(pointOnStep(this.graph, step, d));
    };
    add(this.step, this.offsetM);
    for (const step of steps) add(step, 0);
    return points;
  }

  private enterNext(): void {
    if (this.ahead.length === 0) {
      if (this.next && this.next.options.length > 0) {
        const option = this.next.options[this.choice ?? this.next.defaultIndex]!;
        this.ahead.push(...option.steps);
      } else {
        // No way on (only possible at the edge of the loaded roads): turn around.
        this.ahead.push({ edgeId: this.step.edgeId, forward: !this.step.forward });
      }
      this.next = null;
      this.choice = null;
    }
    this.step = this.ahead.shift()!;
    this.offsetM = 0;
    this.plan();
  }

  /** Extends `ahead` through nodes without a choice until a junction (or `planAheadM`). */
  private plan(): void {
    if (this.next) return;
    let last = this.ahead.at(-1) ?? this.step;
    let distance = edgeOf(this.graph, this.step).lengthM - this.offsetM + this.ahead.reduce((sum, s) => sum + edgeOf(this.graph, s).lengthM, 0);
    // Always plan at least one step, so a road longer than `planAheadM` doesn't end in nothing.
    while (distance < this.config.planAheadM || this.ahead.length === 0) {
      const node = this.graph.nodes.get(endNode(this.graph, last));
      if (!node) return;
      const kind = nodeKind(node);
      let step: Step;
      if (kind === 'junction') {
        this.next = junctionAt(this.graph, last, this.config);
        return;
      } else if (kind === 'deadEnd') {
        // SPEC §7.1: turn around and ride the same road back.
        step = { edgeId: last.edgeId, forward: !last.forward };
      } else {
        const other = node.edges.find((id) => id !== last.edgeId) ?? last.edgeId;
        const edge = this.graph.edges[other]!;
        step = { edgeId: other, forward: other === last.edgeId ? !last.forward : edge.from === node.id };
      }
      this.ahead.push(step);
      distance += edgeOf(this.graph, step).lengthM;
      last = step;
    }
  }

  /** Bearing to the point `headingLookaheadM` ahead; before a turnaround, from the point behind. */
  private heading(here: LatLon): number {
    const lookahead = this.config.headingLookaheadM;
    let walked = edgeOf(this.graph, this.step).lengthM - this.offsetM;
    if (walked >= lookahead) return bearingDeg(here, pointOnStep(this.graph, this.step, this.offsetM + lookahead));
    let previous = this.step;
    const upcoming = this.upcoming();
    const path = [...this.ahead, ...(upcoming ? upcoming.junction.options[upcoming.selected]!.steps : [])];
    for (const step of path) {
      if (step.edgeId === previous.edgeId && step.forward !== previous.forward) break; // turnaround
      const length = edgeOf(this.graph, step).lengthM;
      if (walked + length >= lookahead) return bearingDeg(here, pointOnStep(this.graph, step, lookahead - walked));
      walked += length;
      previous = step;
    }
    // Not enough road ahead: measure from behind on the current edge.
    const back = Math.max(0, this.offsetM - lookahead);
    if (this.offsetM - back < 1) return bearingDeg(here, pointOnStep(this.graph, this.step, Math.min(edgeOf(this.graph, this.step).lengthM, this.offsetM + 1)));
    return bearingDeg(pointOnStep(this.graph, this.step, back), here);
  }
}

/** Grade at `offsetM` (edge point order) in the direction of travel. */
function gradeAt(profile: EdgeProfile, offsetM: number, forward: boolean): number {
  const { distanceM, gradePct } = profile;
  // Riding backwards, the stretch we're on is the one ending at the offset.
  const d = forward ? offsetM : Math.max(0, offsetM - 1e-6);
  let i = 0;
  while (i < distanceM.length - 2 && distanceM[i + 1]! <= d) i++;
  const grade = gradePct[i]!;
  return forward ? grade : -grade || 0;
}
