import { describe, expect, it } from 'vitest';
import { roadKit } from '../../../test/roadKit';
import { profileEdge } from './edgeProfile';
import { endNode, type Step } from './junctions';
import { ExploreNavigator, type NavigatorConfig } from './navigator';
import { buildRoadGraph, type RoadGraph } from './roadGraph';
import type { OsmWay } from './osm';

const config: NavigatorConfig = {
  junctionMergeM: 15,
  bearingSampleM: 30,
  straightMaxDeg: 45,
  tieDeg: 20,
  uTurnMinDeg: 150,
  headingLookaheadM: 40,
  planAheadM: 2000,
};

//              3
//              |
//  1 --- 2 --- 4 --- 5        2 is a bend (two ways meet), 4 a junction, 5 and 3 dead ends
//              |
//              6
const kit = roadKit({ 1: [0, 0], 2: [100, 0], 4: [300, 0], 5: [500, 0], 3: [300, 200], 6: [300, -200] });

/** Height rises 1 m per 10 m east: a 10 % climb eastbound. */
const heightAt = (p: { lon: number }) => (p.lon - 11) * 111_195 * Math.cos((48 * Math.PI) / 180) * 0.1;

function setup(ways: OsmWay[] = [kit.way(1, [1, 2]), kit.way(2, [2, 4, 5]), kit.way(3, [3, 4, 6])]) {
  const graph = buildRoadGraph(ways, { junctionMergeM: 15 });
  const profiles = graph.edges.map((e) => profileEdge(e, heightAt, { resampleSpacingM: 10, elevationSmoothingWindowM: 0, maxGradePct: 20 }));
  return { graph, profiles };
}

function stepFrom(graph: RoadGraph, a: number, b: number): Step {
  const edge = graph.edges.find((e) => (e.from === a && e.to === b) || (e.from === b && e.to === a))!;
  return { edgeId: edge.id, forward: edge.from === a };
}

/** Node at the end of the current step. */
const heading = (graph: RoadGraph, nav: ExploreNavigator) => endNode(graph, nav.currentStep);

describe('ExploreNavigator', () => {
  it('reports position, grade and heading in the direction of travel', () => {
    const { graph, profiles } = setup();
    const nav = new ExploreNavigator(graph, profiles, config, stepFrom(graph, 1, 2), 50);
    const p = nav.position();
    expect(p.lon).toBeCloseTo(kit.point(50, 0).lon, 6);
    expect(p.gradePct).toBeCloseTo(10, 0);
    expect(p.elevationM).toBeCloseTo(5, 0);
    expect(p.headingDeg).toBeCloseTo(90, 0);

    const back = new ExploreNavigator(graph, profiles, config, stepFrom(graph, 2, 1), 50);
    expect(back.position().gradePct).toBeCloseTo(-10, 0);
    expect(back.position().headingDeg).toBeCloseTo(270, 0);
  });

  it('rides through a bend without stopping and announces the junction', () => {
    const { graph, profiles } = setup();
    const nav = new ExploreNavigator(graph, profiles, config, stepFrom(graph, 1, 2), 0);
    const upcoming = nav.upcoming()!;
    expect(upcoming.junction.nodeId).toBe(4);
    expect(upcoming.distanceM).toBeCloseTo(300, 0);
    expect(upcoming.junction.options).toHaveLength(3);
    nav.advance(150);
    expect(nav.position().lon).toBeCloseTo(kit.point(150, 0).lon, 6);
    expect(nav.upcoming()!.distanceM).toBeCloseTo(150, 0);
  });

  it('goes straight on at a junction by default', () => {
    const { graph, profiles } = setup();
    const nav = new ExploreNavigator(graph, profiles, config, stepFrom(graph, 1, 2), 0);
    nav.advance(350);
    expect(heading(graph, nav)).toBe(5);
    expect(nav.position().lon).toBeCloseTo(kit.point(350, 0).lon, 6);
  });

  it('takes the chosen turn and lets the choice be steered', () => {
    const { graph, profiles } = setup();
    const nav = new ExploreNavigator(graph, profiles, config, stepFrom(graph, 1, 2), 0);
    nav.steer(-1); // from straight on to the left (north)
    expect(nav.upcoming()!.selected).toBe(0);
    nav.steer(-1); // already the leftmost
    expect(nav.upcoming()!.selected).toBe(0);
    nav.advance(350);
    expect(heading(graph, nav)).toBe(3);
    expect(nav.position().lat).toBeCloseTo(kit.point(300, 50).lat, 6);
    expect(nav.position().headingDeg).toBeCloseTo(0, 0);
  });

  it('turns around at a dead end and comes back on the same road', () => {
    const { graph, profiles } = setup();
    const nav = new ExploreNavigator(graph, profiles, config, stepFrom(graph, 4, 5), 0);
    // Heading east just before the end: heading still east.
    nav.advance(190);
    expect(nav.position().headingDeg).toBeCloseTo(90, 0);
    nav.advance(20); // 10 m past the end → 10 m back towards 4
    expect(nav.position().lon).toBeCloseTo(kit.point(490, 0).lon, 6);
    expect(nav.position().headingDeg).toBeCloseTo(270, 0);
    expect(nav.position().gradePct).toBeCloseTo(-10, 0);
    // Back at the junction, the way out offers the other roads.
    expect(nav.upcoming()!.junction.nodeId).toBe(4);
  });

  it('keeps going on a road longer than the planning distance', () => {
    const long = roadKit({ 1: [0, 0], 2: [5000, 0], 3: [5000, 100], 4: [5100, 0], 5: [5000, -100] });
    const graph = buildRoadGraph([long.way(1, [1, 2, 4]), long.way(2, [3, 2, 5])], { junctionMergeM: 15 });
    const profiles = graph.edges.map((e) => profileEdge(e, () => 0, { resampleSpacingM: 10, elevationSmoothingWindowM: 0, maxGradePct: 20 }));
    const nav = new ExploreNavigator(graph, profiles, config, stepFrom(graph, 1, 2), 0);
    nav.advance(4000);
    nav.advance(1050);
    expect(nav.position().lon).toBeCloseTo(long.point(5050, 0).lon, 6);
  });

  it('draws the road ahead along the selected option', () => {
    const { graph, profiles } = setup();
    const nav = new ExploreNavigator(graph, profiles, config, stepFrom(graph, 1, 2), 0);
    nav.steer(1); // right, south to 6
    const line = nav.aheadLine();
    expect(line[0]!.lon).toBeCloseTo(kit.point(0, 0).lon, 6);
    expect(line.at(-1)!.lat).toBeCloseTo(kit.point(300, -200).lat, 6);
  });

  it('starts at an offset given in the edge point order, also when riding against it', () => {
    const { graph, profiles } = setup();
    const s = stepFrom(graph, 2, 1);
    const edge = graph.edges[s.edgeId]!;
    const offsetInPointOrder = edge.from === 1 ? 30 : edge.lengthM - 30;
    const nav = new ExploreNavigator(graph, profiles, config, s, offsetInPointOrder);
    expect(nav.position().lon).toBeCloseTo(kit.point(30, 0).lon, 6);
  });
});
