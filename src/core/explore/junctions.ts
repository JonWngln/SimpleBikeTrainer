import { bearingDeg, type LatLon } from '../route/geo';
import { pointOnEdge, type GraphEdge, type RoadGraph } from './roadGraph';

/** Riding one edge, along its point order (`forward`) or against it. */
export interface Step {
  edgeId: number;
  forward: boolean;
}

export interface JunctionConfig {
  /** Junctions joined by an edge shorter than this are one junction (same as the graph's `junctionMergeM`). */
  junctionMergeM: number;
  /** Bearings are measured over this distance, so small bends at the junction don't count. */
  bearingSampleM: number;
  /** A road within this angle of straight on counts as "straight on"; with none, the junction is a T. */
  straightMaxDeg: number;
  /** Roads whose turn angles differ by less than this tie; the tie goes to the same name, then the bigger road. */
  tieDeg: number;
  /** Exits sharper than this are U-turns (e.g. onto the other carriageway) and not offered, unless nothing else is. */
  uTurnMinDeg: number;
}

/** One way out of a junction. */
export interface JunctionOption {
  /** Edges to ride: through the junction (merged junctions) and onto the exit road. */
  steps: Step[];
  /** Turn relative to the arrival heading: negative left, positive right, 0 straight on. */
  turnDeg: number;
  bearingDeg: number;
  name: string | null;
  highway: string;
}

export interface Junction {
  /** Node where the rider arrives. */
  nodeId: number;
  /** Sorted from the sharpest left to the sharpest right turn. */
  options: JunctionOption[];
  /** The option taken if the rider chooses nothing (SPEC §7.1 default). */
  defaultIndex: number;
}

const ROAD_RANK: Record<string, number> = {
  trunk: 6,
  primary: 5,
  secondary: 4,
  tertiary: 3,
  unclassified: 2,
  residential: 1,
  living_street: 0,
};

/** Bigger roads rank higher; a link ranks just below its road. */
export function roadRank(highway: string): number {
  const base = highway.replace(/_link$/, '');
  return (ROAD_RANK[base] ?? 0) - (base === highway ? 0 : 0.5);
}

export function edgeOf(graph: RoadGraph, step: Step): GraphEdge {
  const edge = graph.edges[step.edgeId];
  if (!edge) throw new Error(`Unknown edge ${step.edgeId}`);
  return edge;
}

export function startNode(graph: RoadGraph, step: Step): number {
  const edge = edgeOf(graph, step);
  return step.forward ? edge.from : edge.to;
}

export function endNode(graph: RoadGraph, step: Step): number {
  const edge = edgeOf(graph, step);
  return step.forward ? edge.to : edge.from;
}

/** Point `distanceM` into the step, measured in the direction of travel. */
export function pointOnStep(graph: RoadGraph, step: Step, distanceM: number): LatLon {
  const edge = edgeOf(graph, step);
  return pointOnEdge(edge, step.forward ? distanceM : edge.lengthM - distanceM);
}

/** Heading when leaving the start of a step, measured over `sampleM`. */
export function leavingBearing(graph: RoadGraph, step: Step, sampleM: number): number {
  const length = edgeOf(graph, step).lengthM;
  return bearingDeg(pointOnStep(graph, step, 0), pointOnStep(graph, step, Math.min(sampleM, length)));
}

/** Heading when arriving at the end of a step, measured over `sampleM`. */
export function arrivingBearing(graph: RoadGraph, step: Step, sampleM: number): number {
  const length = edgeOf(graph, step).lengthM;
  return bearingDeg(pointOnStep(graph, step, Math.max(0, length - sampleM)), pointOnStep(graph, step, length));
}

/** Signed turn from heading `from` to heading `to`, in (−180, 180]; positive = right. */
export function turnAngle(from: number, to: number): number {
  const d = (((to - from) % 360) + 360) % 360;
  return d > 180 ? d - 360 : d;
}

/**
 * The ways out of the junction the rider reaches at the end of `arrival` (SPEC §7.1). Merged
 * junctions (joined by roads shorter than `junctionMergeM`) are crossed as one: each option
 * includes the short connecting roads. The arrival road itself is never an option.
 */
export function junctionAt(graph: RoadGraph, arrival: Step, config: JunctionConfig): Junction {
  const entry = endNode(graph, arrival);
  const cluster = graph.junctions.get(entry);
  const inCluster = (node: number) => node === entry || (cluster !== undefined && graph.junctions.get(node) === cluster);
  const internal = (edge: GraphEdge) => edge.lengthM < config.junctionMergeM && inCluster(edge.from) && inCluster(edge.to);

  // Shortest way (in edges) from the entry node to every node of the junction.
  const paths = new Map<number, Step[]>([[entry, []]]);
  const queue = [entry];
  while (queue.length > 0) {
    const node = queue.shift()!;
    for (const edgeId of graph.nodes.get(node)?.edges ?? []) {
      const edge = graph.edges[edgeId]!;
      if (edgeId === arrival.edgeId || !internal(edge)) continue;
      const forward = edge.from === node;
      const next = forward ? edge.to : edge.from;
      if (paths.has(next)) continue;
      paths.set(next, [...paths.get(node)!, { edgeId, forward }]);
      queue.push(next);
    }
  }

  const heading = arrivingBearing(graph, arrival, config.bearingSampleM);
  const options: JunctionOption[] = [];
  const seen = new Set<string>();
  for (const [node, path] of paths) {
    for (const edgeId of graph.nodes.get(node)?.edges ?? []) {
      const edge = graph.edges[edgeId]!;
      if (edgeId === arrival.edgeId || internal(edge)) continue;
      // A road leaving and coming back to the junction can be left both ways.
      for (const forward of edge.from === edge.to ? [true, false] : [edge.from === node]) {
        const key = `${edgeId}:${forward}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const exit = { edgeId, forward };
        const bearing = leavingBearing(graph, exit, config.bearingSampleM);
        options.push({
          steps: [...path, exit],
          turnDeg: turnAngle(heading, bearing),
          bearingDeg: bearing,
          name: edge.tags.name ?? edge.tags.ref ?? null,
          highway: edge.tags.highway,
        });
      }
    }
  }

  const usable = options.filter((o) => Math.abs(o.turnDeg) <= config.uTurnMinDeg);
  const offered = (usable.length > 0 ? usable : options).sort((a, b) => a.turnDeg - b.turnDeg);
  const arrivalEdge = edgeOf(graph, arrival);
  return { nodeId: entry, options: offered, defaultIndex: defaultOption(offered, arrivalEdge.tags.name ?? null, config) };
}

/**
 * Straight on if a road goes (nearly) straight on; ties and T-junctions go to the road with the
 * same name, then to the bigger road, then to the smaller turn (SPEC §7.1).
 */
function defaultOption(options: JunctionOption[], arrivalName: string | null, config: JunctionConfig): number {
  if (options.length === 0) return -1;
  const best = Math.min(...options.map((o) => Math.abs(o.turnDeg)));
  const candidates = options
    .map((option, index) => ({ option, index }))
    .filter(({ option }) => best > config.straightMaxDeg || Math.abs(option.turnDeg) <= best + config.tieDeg);
  candidates.sort(
    (a, b) =>
      Number(b.option.name !== null && b.option.name === arrivalName) - Number(a.option.name !== null && a.option.name === arrivalName) ||
      roadRank(b.option.highway) - roadRank(a.option.highway) ||
      Math.abs(a.option.turnDeg) - Math.abs(b.option.turnDeg),
  );
  return candidates[0]!.index;
}
