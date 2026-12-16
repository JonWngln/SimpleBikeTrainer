import type { LatLon } from '../route/geo';
import type { EdgeProfile } from './edgeProfile';
import { pointOnEdge, type RoadGraph } from './roadGraph';

/** A stretch of road whose steepness falls into one grade class, for drawing. */
export interface RoadLine {
  points: LatLon[];
  /** Index into `upperBounds` (or its length for steeper roads). */
  gradeClass: number;
}

/**
 * Cuts every edge into runs of similar steepness (absolute grade), so the start map can
 * colour roads by grade. `upperBounds` are ascending class limits in percent.
 */
export function roadLinesByGrade(graph: RoadGraph, profiles: EdgeProfile[], upperBounds: number[]): RoadLine[] {
  const classOf = (grade: number) => {
    const i = upperBounds.findIndex((b) => Math.abs(grade) < b);
    return i === -1 ? upperBounds.length : i;
  };
  const lines: RoadLine[] = [];
  for (const edge of graph.edges) {
    const profile = profiles[edge.id];
    if (!profile) continue;
    const { distanceM, gradePct } = profile;
    let current: RoadLine | null = null;
    for (let i = 0; i < distanceM.length - 1; i++) {
      const gradeClass = classOf(gradePct[i]!);
      const end = pointOnEdge(edge, distanceM[i + 1]!);
      if (current && current.gradeClass === gradeClass) {
        current.points.push(end);
      } else {
        current = { gradeClass, points: [pointOnEdge(edge, distanceM[i]!), end] };
        lines.push(current);
      }
    }
  }
  return lines;
}
