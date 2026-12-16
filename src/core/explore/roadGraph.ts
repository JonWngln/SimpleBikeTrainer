import { bearingDeg, haversineM, lerpLatLon, type LatLon } from '../route/geo';
import type { OsmWay, RoadTags } from './osm';

export interface RoadGraphConfig {
  /** Junctions joined by a road shorter than this count as one junction (dual carriageways, offset side roads). */
  junctionMergeM: number;
}

export interface GraphNode extends LatLon {
  /** OSM node id. */
  id: number;
  /** Ids of the edges ending here. */
  edges: number[];
}

/** A piece of road between two graph nodes, with no junction in between. */
export interface GraphEdge {
  id: number;
  wayId: number;
  /** Node id at `points[0]`. */
  from: number;
  /** Node id at the last point. */
  to: number;
  points: LatLon[];
  /** Distance from `points[0]` to each point. */
  cumulativeM: number[];
  lengthM: number;
  tags: RoadTags;
}

export type NodeKind = 'deadEnd' | 'through' | 'junction';

export interface RoadGraph {
  nodes: Map<number, GraphNode>;
  /** Indexed by edge id. */
  edges: GraphEdge[];
  /**
   * For every junction node, the junction it belongs to: nodes merged by
   * `junctionMergeM` share one id (the smallest node id in the group).
   */
  junctions: Map<number, number>;
}

/** Splits roads at every shared node into edges (SPEC §7.1 road graph). Ways are deduplicated by id. */
export function buildRoadGraph(ways: OsmWay[], config: RoadGraphConfig): RoadGraph {
  const unique = [...new Map(ways.map((w) => [w.id, dedupeNodes(w)])).values()].filter((w) => w.nodes.length >= 2);

  // A node used more than once (by several ways, or twice by a closed way) splits the road.
  const uses = new Map<number, number>();
  for (const way of unique) for (const n of way.nodes) uses.set(n, (uses.get(n) ?? 0) + 1);

  const nodes = new Map<number, GraphNode>();
  const edges: GraphEdge[] = [];
  const addNode = (id: number, at: LatLon) => {
    if (!nodes.has(id)) nodes.set(id, { id, lat: at.lat, lon: at.lon, edges: [] });
  };
  const addEdge = (way: OsmWay, startIdx: number, endIdx: number) => {
    const points = way.geometry.slice(startIdx, endIdx + 1);
    const cumulativeM = cumulative(points);
    const edge: GraphEdge = {
      id: edges.length,
      wayId: way.id,
      from: way.nodes[startIdx]!,
      to: way.nodes[endIdx]!,
      points,
      cumulativeM,
      lengthM: cumulativeM.at(-1)!,
      tags: way.tags,
    };
    edges.push(edge);
    addNode(edge.from, points[0]!);
    addNode(edge.to, points.at(-1)!);
    nodes.get(edge.from)!.edges.push(edge.id);
    nodes.get(edge.to)!.edges.push(edge.id);
  };

  for (const way of unique) {
    const last = way.nodes.length - 1;
    const cuts = [0];
    for (let i = 1; i < last; i++) if ((uses.get(way.nodes[i]!) ?? 0) > 1) cuts.push(i);
    cuts.push(last);
    for (let k = 0; k < cuts.length - 1; k++) {
      const a = cuts[k]!;
      const b = cuts[k + 1]!;
      // A closed way with no other cut would become an edge from a node to itself: split it in half.
      if (way.nodes[a] === way.nodes[b] && b - a >= 2) {
        const mid = Math.floor((a + b) / 2);
        addEdge(way, a, mid);
        addEdge(way, mid, b);
      } else {
        addEdge(way, a, b);
      }
    }
  }

  return { nodes, edges, junctions: mergeJunctions(nodes, edges, config.junctionMergeM) };
}

/** Number of edge ends at the node (a road ending twice here counts twice). */
export function nodeDegree(node: GraphNode): number {
  return node.edges.length;
}

export function nodeKind(node: GraphNode): NodeKind {
  const degree = nodeDegree(node);
  return degree <= 1 ? 'deadEnd' : degree === 2 ? 'through' : 'junction';
}

export interface EdgePoint extends LatLon {
  edgeId: number;
  /** Distance from the edge's first point. */
  offsetM: number;
  /** Bearing of the road at this point, in the edge's point order. */
  bearingDeg: number;
}

/** Position and bearing at `offsetM` along the edge (clamped to the edge). */
export function pointOnEdge(edge: GraphEdge, offsetM: number): EdgePoint {
  const d = Math.min(edge.lengthM, Math.max(0, offsetM));
  const { cumulativeM, points } = edge;
  let i = 0;
  while (i < points.length - 2 && cumulativeM[i + 1]! < d) i++;
  const a = points[i]!;
  const b = points[i + 1]!;
  const span = cumulativeM[i + 1]! - cumulativeM[i]!;
  const t = span > 0 ? (d - cumulativeM[i]!) / span : 0;
  return { ...lerpLatLon(a, b, t), edgeId: edge.id, offsetM: d, bearingDeg: bearingDeg(a, b) };
}

export interface RoadSnap extends EdgePoint {
  /** Distance from the requested point to the road. */
  distanceM: number;
}

/** The closest point on any road within `maxDistanceM`, or null. */
export function snapToRoad(graph: RoadGraph, at: LatLon, maxDistanceM: number): RoadSnap | null {
  const mPerDegLat = 111_195;
  const mPerDegLon = mPerDegLat * Math.cos((at.lat * Math.PI) / 180);
  const xy = (p: LatLon) => ({ x: (p.lon - at.lon) * mPerDegLon, y: (p.lat - at.lat) * mPerDegLat });

  let best: { edge: GraphEdge; offsetM: number; distanceM: number } | null = null;
  for (const edge of graph.edges) {
    for (let i = 0; i < edge.points.length - 1; i++) {
      const a = xy(edge.points[i]!);
      const b = xy(edge.points[i + 1]!);
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len2 = dx * dx + dy * dy;
      const t = len2 > 0 ? Math.min(1, Math.max(0, -(a.x * dx + a.y * dy) / len2)) : 0;
      const distanceM = Math.hypot(a.x + dx * t, a.y + dy * t);
      if (distanceM > maxDistanceM || (best && distanceM >= best.distanceM)) continue;
      const span = edge.cumulativeM[i + 1]! - edge.cumulativeM[i]!;
      best = { edge, offsetM: edge.cumulativeM[i]! + span * t, distanceM };
    }
  }
  return best ? { ...pointOnEdge(best.edge, best.offsetM), distanceM: best.distanceM } : null;
}

// --- helpers ---------------------------------------------------------------------

function dedupeNodes(way: OsmWay): OsmWay {
  const nodes: number[] = [];
  const geometry: LatLon[] = [];
  way.nodes.forEach((n, i) => {
    if (nodes.at(-1) === n) return;
    nodes.push(n);
    geometry.push(way.geometry[i]!);
  });
  return { ...way, nodes, geometry };
}

function cumulative(points: LatLon[]): number[] {
  const result = [0];
  for (let i = 1; i < points.length; i++) result.push(result[i - 1]! + haversineM(points[i - 1]!, points[i]!));
  return result;
}

function mergeJunctions(nodes: Map<number, GraphNode>, edges: GraphEdge[], mergeM: number): Map<number, number> {
  const parent = new Map<number, number>();
  for (const node of nodes.values()) if (nodeKind(node) === 'junction') parent.set(node.id, node.id);
  const find = (id: number): number => {
    let root = id;
    while (parent.get(root) !== root) root = parent.get(root)!;
    parent.set(id, root);
    return root;
  };
  for (const edge of edges) {
    if (edge.lengthM >= mergeM || edge.from === edge.to || !parent.has(edge.from) || !parent.has(edge.to)) continue;
    const a = find(edge.from);
    const b = find(edge.to);
    if (a !== b) parent.set(Math.max(a, b), Math.min(a, b));
  }
  const junctions = new Map<number, number>();
  for (const id of parent.keys()) junctions.set(id, find(id));
  return junctions;
}
