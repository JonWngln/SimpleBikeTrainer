import { describe, expect, it } from 'vitest';
import { roadKit } from '../../../test/roadKit';
import { buildRoadGraph } from './roadGraph';
import { roadLinesByGrade } from './roadLines';

describe('roadLinesByGrade', () => {
  it('splits edges where the grade class changes', () => {
    const kit = roadKit({ 1: [0, 0], 2: [100, 0] });
    const graph = buildRoadGraph([kit.way(1, [1, 2])], { junctionMergeM: 15 });
    const profile = {
      distanceM: [0, 25, 50, 75, graph.edges[0]!.lengthM],
      elevationM: [0, 0, 0, 0, 0],
      gradePct: [1, -1.5, 5, -12, -12],
    };
    const lines = roadLinesByGrade(graph, [profile], [2, 6, 10]);
    expect(lines.map((l) => l.gradeClass)).toEqual([0, 1, 3]);
    expect(lines.map((l) => l.points.length)).toEqual([3, 2, 2]);
    // Runs join up without gaps.
    expect(lines[1]!.points[0]).toEqual(lines[0]!.points.at(-1));
  });
});
