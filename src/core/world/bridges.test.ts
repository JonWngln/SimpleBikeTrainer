import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import routeJson from '../../config/route.json';
import worldJson from '../../config/world.json';
import { buildRoute } from '../route/route';
import { bridgeRanges, bridgeShares, buildBridge, changedRanges, uniteRanges, type NodeRange } from './bridges';
import type { Rgb } from './buildings';
import { Landscape, type MapRoad } from './landscape';
import { decodeMapTile, tileToLatLon } from './mapTile';
import { LocalProjection } from './projection';
import { RoadLine } from './roadLine';
import { matchRoad } from './roadMatch';
import { ShapedTerrain, type HeightFn } from './shapedTerrain';

const everywhere = { x0: -50_000, z0: -50_000, sizeM: 100_000 };
const config = worldJson.bridges;
const projection = new LocalProjection({ lat: 47, lon: 8 });

/** Straight road eastwards at the given heights. */
const roadOf = (height: (x: number) => number, lengthM = 1000) => {
  const points = Array.from({ length: lengthM / 5 + 1 }, (_, i) => ({ ...projection.toLatLon(i * 5, 0), ele: height(i * 5) }));
  return new RoadLine(buildRoute({ name: 't', points }, { ...routeJson, elevationSmoothingWindowM: 0, maxGradePct: 100 }), worldJson.road);
};
const nodeAt = (road: RoadLine, x: number) => Math.round(x / road.stepM);
/** A valley 40 m deep between x = 440 and 560. */
const valley: HeightFn = (x) => 500 - 40 * Math.max(0, Math.min(1, (60 - Math.abs(x - 500)) / 20));

const find = (road: RoadLine, roads: MapRoad[]) => bridgeRanges(matchRoad(road, roads, everywhere, worldJson.road.match).onBridge, road.stepM, config);
const mapRoad = (bridge: boolean, ...points: [number, number][]): MapRoad => ({ kind: 'main', bridge, line: points.map(([x, z]) => ({ x, z })) });

describe('finding bridges', () => {
  const road = roadOf(() => 500);

  it('finds a bridge at its place, also with the track beside it', () => {
    for (const z of [0, 8]) {
      const [bridge, ...others] = find(road, [mapRoad(false, [-50, z], [440, z]), mapRoad(true, [440, z], [560, z]), mapRoad(false, [560, z], [1050, z])]);
      expect(others).toEqual([]);
      expect(Math.abs(bridge!.from * road.stepM - 440)).toBeLessThan(5);
      expect(Math.abs(bridge!.to * road.stepM - 560)).toBeLessThan(5);
    }
  });

  it('ignores bridges that cross the route, and culverts', () => {
    expect(find(road, [mapRoad(false, [-50, 0], [1050, 0]), mapRoad(true, [500, -100], [500, 100])])).toEqual([]);
    expect(find(road, [mapRoad(false, [-50, 0], [497, 0]), mapRoad(true, [497, 0], [503, 0]), mapRoad(false, [503, 0], [1050, 0])])).toEqual([]);
  });

  it('joins pieces and keeps what was found before', () => {
    const on = Array.from({ length: 100 }, (_, n) => (n >= 10 && n <= 20) || (n >= 23 && n <= 30) || n === 60);
    expect(bridgeRanges(on, 2, config)).toEqual([{ from: 10, to: 30 }]);
    const known: NodeRange[] = [{ from: 10, to: 20 }, { from: 50, to: 60 }];
    const all = uniteRanges(known, [{ from: 15, to: 30 }]);
    expect(all).toEqual([{ from: 10, to: 30 }, { from: 50, to: 60 }]);
    expect(changedRanges(known, all)).toEqual([{ from: 10, to: 20 }, { from: 10, to: 30 }]);
    expect(changedRanges(all, uniteRanges(all, known))).toEqual([]);
  });

  it('recognises both bridges of the pass road in a real tile', async () => {
    const TILE = { z: 14, x: 8571, y: 5791 };
    const bytes = new Uint8Array(readFileSync('test/fixtures/openmaptiles-grimsel-14-8571-5791.pbf')).buffer;
    const bridges = decodeMapTile(bytes).roads.filter((r) => r.bridge && r.kind === 'main');
    expect(bridges).toHaveLength(2);
    for (const { line } of bridges) {
      // Straight on for 100 m at either end.
      const extend = (from: { x: number; y: number }, to: { x: number; y: number }) => {
        const k = 100 / 1680 / Math.hypot(to.x - from.x, to.y - from.y);
        return { x: to.x + (to.x - from.x) * k, y: to.y + (to.y - from.y) * k };
      };
      const track = [extend(line[1]!, line[0]!), ...line, extend(line.at(-2)!, line.at(-1)!)];
      const points = track.map((p) => ({ ...tileToLatLon(TILE.x + p.x, TILE.y + p.y, TILE.z), ele: 2100 }));
      const road = new RoadLine(buildRoute({ name: 't', points }, routeJson), worldJson.road);
      const land = new Landscape(async (_z, x, y) => (x === TILE.x && y === TILE.y ? bytes : new ArrayBuffer(0)), road.projection, worldJson.landscape, worldJson.buildings);
      const small = { x0: -400, z0: -400, sizeM: 800 };
      await land.load(small, small, small);
      const found = find(road, land.roads());
      expect(found).toHaveLength(1);
      // The made-up approach leaves the real road at an angle, which blurs the ends a little.
      expect(Math.abs(found[0]!.from * road.stepM - 100)).toBeLessThan(12);
    }
  });
});

describe('road and ground at a bridge', () => {
  const setup = (height: (x: number) => number, dem: HeightFn = valley) => {
    const route = roadOf(height);
    const bridge = { from: nodeAt(route, 440), to: nodeAt(route, 560) };
    const road = route.withBridges([bridge]);
    const terrain = new ShapedTerrain(road, dem, 0, worldJson.terrain, { shares: bridgeShares([bridge], road, config.abutmentM), clearanceM: config.clearanceM });
    return { route, road, bridge, terrain };
  };

  it('draws the road straight across although the route dips into the valley', () => {
    const { route, road } = setup((x) => valley(x, 0));
    expect(route.at(500).y).toBeLessThan(465);
    expect(road.at(500).y).toBeCloseTo(500, 0);
    expect(road.at(300).y).toBe(route.at(300).y);
  });

  it('leaves the valley open and carries the road at both ends', () => {
    for (const height of [() => 500, (x: number) => valley(x, 0)]) {
      const { road, terrain } = setup(height);
      expect(terrain.heightAt(500, 0)).toBeLessThan(470);
      expect(terrain.heightAt(500, 15)).toBeLessThan(470);
      for (const x of [200, 430, 570, 800]) expect(road.at(x).y - terrain.heightAt(x, 0)).toBeCloseTo(worldJson.terrain.sinkM, 1);
    }
  });

  it('keeps the ground below the deck even if the elevation model knows no valley', () => {
    const { road, terrain } = setup(() => 500, (_x, z) => 500 - z * 0.4);
    for (let x = 450; x <= 550; x += 2) for (const side of [-4, 0, 4]) expect(road.at(x).y - terrain.heightAt(x, side)).toBeGreaterThan(config.clearanceM);
  });

  it('falls away steeply only below the deck, not beside it', () => {
    const { terrain } = setup(() => 500);
    for (const z of [8, 12, 20, 30]) {
      for (let x = 400; x < 600; x += 0.5) expect(Math.abs(terrain.heightAt(x + 0.5, z) - terrain.heightAt(x, z))).toBeLessThan(2);
    }
  });

  it('builds deck, railings and piers on the ground, and nothing above the road surface but the railings', () => {
    const [deck, rail, pier]: Rgb[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
    const { road, bridge, terrain } = setup(() => 500);
    const widths = new Float32Array(road.nodeCount).fill(6);
    const { positions: p, colors: c } = buildBridge(road, bridge, widths, { x0: 0, z0: 0 }, (x, z) => terrain.heightAt(x, z), { deck: deck!, rail: rail!, pier: pier! }, config);
    expect(p.length).toBe(c.length);
    const of = (channel: number) => Array.from({ length: p.length / 3 }, (_, i) => i).filter((i) => c[3 * i + channel] === 1);
    expect(Math.max(...of(0).map((i) => p[3 * i + 1]!))).toBeLessThan(500);
    for (const i of of(1)) expect(Math.abs(p[3 * i + 2]!)).toBeGreaterThan(3);
    expect(Math.min(...of(2).map((i) => p[3 * i + 1]!))).toBeLessThan(465);
    // The top of the deck faces up, so light and shadow are right.
    let up = 0;
    for (const i of of(0).filter((k) => k % 3 === 0)) {
      const v = (k: number, axis: number) => p[3 * (i + k) + axis]!;
      if (![0, 1, 2].every((k) => v(k, 1) > 499.9)) continue;
      const ny = (v(1, 2) - v(0, 2)) * (v(2, 0) - v(0, 0)) - (v(1, 0) - v(0, 0)) * (v(2, 2) - v(0, 2));
      expect(ny).toBeGreaterThan(0);
      up++;
    }
    expect(up).toBeGreaterThan(50);
  });
});
