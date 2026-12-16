import { describe, expect, it } from 'vitest';
import { roadKit } from '../../../test/roadKit';
import { junctionAt, roadRank, turnAngle, type JunctionConfig, type Step } from './junctions';
import { buildRoadGraph, type RoadGraph } from './roadGraph';

const config: JunctionConfig = { junctionMergeM: 15, bearingSampleM: 30, straightMaxDeg: 45, tieDeg: 20, uTurnMinDeg: 150 };

/** The step that rides from node `a` to node `b`. */
function step(graph: RoadGraph, a: number, b: number): Step {
  const edge = graph.edges.find((e) => (e.from === a && e.to === b) || (e.from === b && e.to === a));
  if (!edge) throw new Error(`no edge ${a}-${b}`);
  return { edgeId: edge.id, forward: edge.from === a };
}

/** Node the option leads to (end of its last step). */
function target(graph: RoadGraph, option: { steps: Step[] }): number {
  const last = option.steps.at(-1)!;
  const edge = graph.edges[last.edgeId]!;
  return last.forward ? edge.to : edge.from;
}

describe('turnAngle', () => {
  it('is signed, right positive', () => {
    expect(turnAngle(0, 90)).toBe(90);
    expect(turnAngle(0, 270)).toBe(-90);
    expect(turnAngle(350, 10)).toBe(20);
    expect(turnAngle(10, 350)).toBe(-20);
  });
});

describe('roadRank', () => {
  it('ranks bigger roads higher and links just below their road', () => {
    expect(roadRank('primary')).toBeGreaterThan(roadRank('primary_link'));
    expect(roadRank('primary_link')).toBeGreaterThan(roadRank('secondary'));
    expect(roadRank('residential')).toBeGreaterThan(roadRank('living_street'));
  });
});

describe('junctionAt', () => {
  //        3
  //        |
  //  1 --- 2 --- 4     arriving from 1, heading east
  //        |
  //        5
  const kit = roadKit({ 1: [0, 0], 2: [100, 0], 3: [100, 100], 4: [200, 0], 5: [100, -100], 7: [200, -30] });

  it('lists the exits left to right and goes straight on by default', () => {
    const graph = buildRoadGraph([kit.way(1, [1, 2, 4]), kit.way(2, [3, 2, 5])], { junctionMergeM: 15 });
    const j = junctionAt(graph, step(graph, 1, 2), config);
    expect(j.nodeId).toBe(2);
    expect(j.options.map((o) => target(graph, o))).toEqual([3, 4, 5]);
    expect(j.options.map((o) => Math.round(o.turnDeg))).toEqual([-90, 0, 90]);
    expect(target(graph, j.options[j.defaultIndex]!)).toBe(4);
  });

  it('follows the road with the same name when the turns are close', () => {
    // Straight on is a side street; the main street bends 17° right.
    const graph = buildRoadGraph(
      [kit.way(1, [1, 2], { name: 'Main' }), kit.way(2, [2, 4], { name: 'Side' }), kit.way(3, [2, 7], { name: 'Main' })],
      { junctionMergeM: 15 },
    );
    const j = junctionAt(graph, step(graph, 1, 2), config);
    expect(target(graph, j.options[j.defaultIndex]!)).toBe(7);
  });

  it('goes straight on when the same-named road turns sharply', () => {
    const graph = buildRoadGraph(
      [kit.way(1, [1, 2], { name: 'Main' }), kit.way(2, [2, 4], { name: 'Side' }), kit.way(3, [2, 3], { name: 'Main' })],
      { junctionMergeM: 15 },
    );
    const j = junctionAt(graph, step(graph, 1, 2), config);
    expect(target(graph, j.options[j.defaultIndex]!)).toBe(4);
  });

  it('takes the same name at a T-junction, else the bigger road', () => {
    const named = buildRoadGraph(
      [kit.way(1, [1, 2], { name: 'Main' }), kit.way(2, [2, 3], { name: 'Main', highway: 'residential' }), kit.way(3, [2, 5], { highway: 'primary' })],
      { junctionMergeM: 15 },
    );
    let j = junctionAt(named, step(named, 1, 2), config);
    expect(target(named, j.options[j.defaultIndex]!)).toBe(3);

    const unnamed = buildRoadGraph([kit.way(1, [1, 2]), kit.way(2, [2, 3]), kit.way(3, [2, 5], { highway: 'secondary' })], { junctionMergeM: 15 });
    j = junctionAt(unnamed, step(unnamed, 1, 2), config);
    expect(target(unnamed, j.options[j.defaultIndex]!)).toBe(5);
  });

  it('crosses merged junctions as one, through the short connecting road', () => {
    // Side roads join 10 m apart: 2 → 3 north, 8 → 5 south.
    const k = roadKit({ 1: [0, 0], 2: [100, 0], 8: [110, 0], 4: [200, 0], 3: [100, 100], 5: [110, -100] });
    const graph = buildRoadGraph([k.way(1, [1, 2, 8, 4]), k.way(2, [2, 3]), k.way(3, [8, 5])], { junctionMergeM: 15 });
    const j = junctionAt(graph, step(graph, 1, 2), config);
    expect(j.options.map((o) => target(graph, o))).toEqual([3, 4, 5]);
    const south = j.options[2]!;
    expect(south.steps).toHaveLength(2);
    expect(south.steps[0]).toEqual(step(graph, 2, 8));
  });

  it('does not offer U-turns onto the other carriageway', () => {
    // A dual carriageway: arriving westbound on 1→2, the eastbound lane 9→… leaves almost backwards.
    const k = roadKit({ 1: [0, 0], 2: [100, 0], 3: [100, 100], 4: [200, 0], 9: [0, -8] });
    const graph = buildRoadGraph([k.way(1, [1, 2, 4]), k.way(2, [2, 3]), k.way(3, [2, 9])], { junctionMergeM: 15 });
    const j = junctionAt(graph, step(graph, 1, 2), config);
    expect(j.options.map((o) => target(graph, o))).toEqual([3, 4]);
  });
});
