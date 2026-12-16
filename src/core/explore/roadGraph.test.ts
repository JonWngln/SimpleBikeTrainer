import { describe, expect, it } from 'vitest';
import { buildRoadGraph, nodeKind, pointOnEdge, snapToRoad, type RoadGraph } from './roadGraph';
import { roadKit } from '../../../test/roadKit';

const config = { junctionMergeM: 15 };

//           4
//           |
//  1 ------ 2 ------ 3 ---- 5      (1-2-3 is one way, 3-5 another)
//           |
//           6 ---- 7               (6 is a bend where two ways meet)
const kit = roadKit({
  1: [0, 0],
  2: [100, 0],
  3: [200, 0],
  4: [100, 100],
  5: [300, 0],
  6: [100, -100],
  7: [200, -100],
});

function edgeBetween(graph: RoadGraph, a: number, b: number) {
  return graph.edges.find((e) => (e.from === a && e.to === b) || (e.from === b && e.to === a));
}

describe('buildRoadGraph', () => {
  const graph = buildRoadGraph(
    [
      kit.way(1, [1, 2, 3], { name: 'Main Street' }),
      kit.way(2, [3, 5], { name: 'Main Street' }),
      kit.way(3, [2, 4]),
      kit.way(4, [2, 6]),
      kit.way(5, [6, 7]),
    ],
    config,
  );

  it('splits ways at shared nodes', () => {
    expect(graph.edges).toHaveLength(6);
    for (const [a, b] of [
      [1, 2],
      [2, 3],
      [3, 5],
      [2, 4],
      [2, 6],
      [6, 7],
    ] as const) {
      expect(edgeBetween(graph, a, b), `edge ${a}-${b}`).toBeDefined();
    }
    expect(edgeBetween(graph, 1, 2)!.lengthM).toBeCloseTo(100, 0);
    expect(edgeBetween(graph, 1, 2)!.tags.name).toBe('Main Street');
  });

  it('classifies junctions, dead ends and through nodes', () => {
    const kind = (id: number) => nodeKind(graph.nodes.get(id)!);
    expect(kind(2)).toBe('junction');
    expect(kind(1)).toBe('deadEnd');
    expect(kind(4)).toBe('deadEnd');
    expect(kind(3)).toBe('through');
    expect(kind(6)).toBe('through');
    expect([...graph.junctions.keys()]).toEqual([2]);
  });

  it('deduplicates ways loaded twice (neighbouring cells)', () => {
    const twice = buildRoadGraph([kit.way(1, [1, 2, 3]), kit.way(1, [1, 2, 3])], config);
    expect(twice.edges).toHaveLength(1);
  });

  it('drops repeated consecutive nodes', () => {
    const g = buildRoadGraph([kit.way(1, [1, 2, 2, 3])], config);
    expect(g.edges[0]!.points).toHaveLength(3);
  });

  it('splits a closed way into two edges instead of a loop onto itself', () => {
    const ring = roadKit({ 1: [0, 0], 2: [100, 0], 3: [100, 100], 4: [0, 100] });
    const g = buildRoadGraph([ring.way(1, [1, 2, 3, 4, 1])], config);
    expect(g.edges).toHaveLength(2);
    expect(g.edges.every((e) => e.from !== e.to)).toBe(true);
    expect(g.edges[0]!.lengthM + g.edges[1]!.lengthM).toBeCloseTo(400, 0);
  });

  it('splits a closed way where another road joins it', () => {
    const ring = roadKit({ 1: [0, 0], 2: [100, 0], 3: [100, 100], 4: [0, 100], 5: [200, 0] });
    const g = buildRoadGraph([ring.way(1, [1, 2, 3, 4, 1]), ring.way(2, [2, 5])], config);
    // 1→2, 2→…→1 (ring split at 2), 2→5
    expect(g.edges).toHaveLength(3);
    expect(nodeKind(g.nodes.get(2)!)).toBe('junction');
  });
});

describe('junction merging', () => {
  // Two side roads joining a main road 10 m apart, and a third one 60 m further.
  const k = roadKit({ 1: [0, 0], 2: [100, 0], 3: [110, 0], 4: [170, 0], 5: [300, 0], 6: [100, 100], 7: [110, -100], 8: [170, 100] });
  const graph = buildRoadGraph(
    [k.way(1, [1, 2, 3, 4, 5]), k.way(2, [2, 6]), k.way(3, [3, 7]), k.way(4, [4, 8])],
    config,
  );

  it('treats junctions joined by a very short road as one', () => {
    expect(graph.junctions.get(2)).toBe(2);
    expect(graph.junctions.get(3)).toBe(2);
    expect(graph.junctions.get(4)).toBe(4);
  });
});

describe('snapToRoad', () => {
  const graph = buildRoadGraph([kit.way(1, [1, 2, 3]), kit.way(3, [2, 4])], config);

  it('finds the closest point on the closest road', () => {
    const snap = snapToRoad(graph, kit.point(150, 20), 100)!;
    const edge = graph.edges[snap.edgeId]!;
    expect([edge.from, edge.to].sort()).toEqual([2, 3]);
    expect(snap.distanceM).toBeCloseTo(20, 0);
    expect(snap.offsetM).toBeCloseTo(50, 0);
    expect(snap.bearingDeg).toBeCloseTo(90, 0);
  });

  it('prefers the nearer of two roads', () => {
    const snap = snapToRoad(graph, kit.point(95, 60), 100)!;
    const edge = graph.edges[snap.edgeId]!;
    expect([edge.from, edge.to].sort()).toEqual([2, 4]);
    expect(snap.distanceM).toBeCloseTo(5, 0);
  });

  it('returns null when no road is close enough', () => {
    expect(snapToRoad(graph, kit.point(150, 500), 100)).toBeNull();
  });
});

describe('pointOnEdge', () => {
  it('interpolates and clamps to the edge', () => {
    const graph = buildRoadGraph([kit.way(1, [1, 2, 3])], config);
    const edge = graph.edges[0]!;
    expect(pointOnEdge(edge, 150).lon).toBeCloseTo(kit.point(150, 0).lon, 7);
    expect(pointOnEdge(edge, 1e6).offsetM).toBeCloseTo(edge.lengthM);
    expect(pointOnEdge(edge, -5).offsetM).toBe(0);
  });
});
