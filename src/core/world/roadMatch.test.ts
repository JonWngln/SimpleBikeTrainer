import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import routeJson from '../../config/route.json';
import worldJson from '../../config/world.json';
import { buildRoute } from '../route/route';
import { Landscape, type MapRoad } from './landscape';
import { decodeMapTile, tileToLatLon, type RoadKind } from './mapTile';
import { LocalProjection } from './projection';
import { RoadLine } from './roadLine';
import { matchRoad, roadWidths } from './roadMatch';

const ORIGIN = { lat: 47, lon: 8 };
const toLatLon = new LocalProjection(ORIGIN);
const everywhere = { x0: -50_000, z0: -50_000, sizeM: 100_000 };
const config = worldJson.road;

/** Route along ground points; the first one must be 0, 0. */
const roadOf = (points: [number, number][]) => new RoadLine(buildRoute({ name: 't', points: points.map(([x, z]) => ({ ...toLatLon.toLatLon(x, z), ele: 500 })) }, routeJson), config);
const mapRoad = (kind: RoadKind, ...points: [number, number][]): MapRoad => ({ kind, bridge: false, line: points.map(([x, z]) => ({ x, z })) });
const match = (road: RoadLine, roads: MapRoad[], area = everywhere) => {
  const { kinds } = matchRoad(road, roads, area, config.match);
  expect(kinds).toHaveLength(road.nodeCount);
  return kinds;
};
/** Runs of the same kind with the distance where each begins. */
const runs = (road: RoadLine, kinds: RoadKind[]) => kinds.flatMap((kind, n) => (kind === kinds[n - 1] ? [] : [{ kind, fromM: n * road.stepM }]));

describe('matchRoad', () => {
  const straight = roadOf([[0, 0], [1000, 0]]);

  it('follows the road although the track runs beside it', () => {
    expect(new Set(match(straight, [mapRoad('gravel', [-50, 9], [1050, 9])]))).toEqual(new Set(['gravel']));
  });

  it('works in either direction of the mapped line', () => {
    expect(new Set(match(straight, [mapRoad('minor', [1050, 2], [-50, 2])]))).toEqual(new Set(['minor']));
  });

  it('is not distracted by crossing roads or a cycle path alongside', () => {
    const roads = [
      mapRoad('main', [-50, 1], [1050, 1]),
      mapRoad('gravel', [500, -200], [500, 200]),
      mapRoad('gravel', [300, -100], [420, 100]),
      mapRoad('minor', [-50, 7], [1050, 7]),
    ];
    expect(new Set(match(straight, roads))).toEqual(new Set(['main']));
  });

  it('changes once, where the asphalt ends', () => {
    const found = runs(straight, match(straight, [mapRoad('minor', [-50, 0], [400, 0]), mapRoad('gravel', [400, 0], [1050, 0])]));
    expect(found.map((r) => r.kind)).toEqual(['minor', 'gravel']);
    expect(Math.abs(found[1]!.fromM - 400)).toBeLessThan(25);
  });

  it('follows a turn into another road', () => {
    const road = roadOf([[0, 0], [400, 0], [400, 400]]);
    const found = runs(road, match(road, [mapRoad('main', [-100, 0], [900, 0]), mapRoad('gravel', [400, 0], [400, 500])]));
    expect(found.map((r) => r.kind)).toEqual(['main', 'gravel']);
    expect(Math.abs(found[1]!.fromM - 400)).toBeLessThan(25);
  });

  it('draws the usual road where the map has none, and outside the square', () => {
    expect(new Set(match(straight, []))).toEqual(new Set(['main']));
    expect(new Set(match(straight, [mapRoad('gravel', [-50, 60], [1050, 60])]))).toEqual(new Set(['main']));
    const half = match(straight, [mapRoad('gravel', [-50, 0], [1050, 0])], { x0: -10, z0: -100, sizeM: 510 });
    expect(runs(straight, half)).toEqual([{ kind: 'gravel', fromM: 0 }, { kind: 'main', fromM: expect.closeTo(501, -1) }]);
  });

  it('recognises the pass road in a real tile', async () => {
    const TILE = { z: 14, x: 8571, y: 5791 };
    const bytes = new Uint8Array(readFileSync('test/fixtures/openmaptiles-grimsel-14-8571-5791.pbf')).buffer;
    const longest = (kind: RoadKind) =>
      decodeMapTile(bytes).roads.filter((r) => r.kind === kind).sort((a, b) => b.line.length - a.line.length)[0]!.line;
    for (const kind of ['main', 'gravel'] as const) {
      const points = longest(kind).map((p) => ({ ...tileToLatLon(TILE.x + p.x, TILE.y + p.y, TILE.z), ele: 2100 }));
      const road = new RoadLine(buildRoute({ name: 't', points }, routeJson), config);
      const land = new Landscape(async (_z, x, y) => (x === TILE.x && y === TILE.y ? bytes : new ArrayBuffer(0)), road.projection, worldJson.landscape, worldJson.buildings);
      const area = { x0: -3000, z0: -3000, sizeM: 6000 };
      await land.load(area, { ...area, sizeM: 1 }, { ...area, sizeM: 1 });
      const kinds = match(road, land.roads(), area);
      expect(kinds.filter((k) => k === kind).length / kinds.length).toBeGreaterThan(0.95);
    }
  });
});

describe('roadWidths', () => {
  it('blends from one width to the next', () => {
    const kinds = [...new Array<RoadKind>(50).fill('main'), ...new Array<RoadKind>(50).fill('gravel')];
    const widths = roadWidths(kinds, { stepM: 2 }, config);
    expect(widths[0]).toBe(config.widthM.main);
    expect(widths[99]).toBe(config.widthM.gravel);
    for (let n = 1; n < widths.length; n++) expect(Math.abs(widths[n]! - widths[n - 1]!)).toBeLessThan(0.3);
  });
});
