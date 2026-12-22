import { describe, expect, it } from 'vitest';
import worldJson from '../../config/world.json';
import routeJson from '../../config/route.json';
import { buildRoute, type Route } from '../route/route';
import { syntheticLoop } from '../route/synthetic';
import { buildPatch } from './patch';
import { RideMotion } from './rideMotion';
import { RoadLine } from './roadLine';
import { hash2, scatterTrees } from './scatter';
import { medianOffset, ShapedTerrain, type HeightFn } from './shapedTerrain';

const M_PER_DEG = 111_195;
const COS = Math.cos((47 * Math.PI) / 180);

/** Route from ground points in meters (east, north, height). */
function routeOf(points: [number, number, number][]): Route {
  return buildRoute({ name: 't', points: points.map(([x, y, ele]) => ({ lat: 47 + y / M_PER_DEG, lon: 8 + x / (M_PER_DEG * COS), ele })) }, routeJson);
}

/** Two hairpins, legs 40 m apart, climbing 8 %. */
function hairpins(noise = 0): Route {
  const raw: [number, number][] = [];
  for (let x = 0; x <= 400; x += 5) raw.push([x, 0]);
  for (let a = -90; a <= 90; a += 10) raw.push([400 + 20 * Math.cos((a * Math.PI) / 180), 20 + 20 * Math.sin((a * Math.PI) / 180)]);
  for (let x = 400; x >= 0; x -= 5) raw.push([x, 40]);
  for (let a = 90; a <= 270; a += 10) raw.push([20 * Math.cos((a * Math.PI) / 180), 60 - 20 * Math.sin((a * Math.PI) / 180)]);
  for (let x = 0; x <= 400; x += 5) raw.push([x, 80]);
  return routeOf(raw.map(([x, y], i) => [x + noise * (hash2(i, 0, 1) - 0.5), y + noise * (hash2(i, 1, 1) - 0.5), 500 + i * 0.4]));
}

const loop = () => buildRoute(syntheticLoop({ center: { lat: 47, lon: 8 }, radiusM: 500, pointCount: 200, hills: 2, hillHeightM: 40, baseElevationM: 600 }), routeJson);

describe('RoadLine', () => {
  it('keeps the route elevation at every distance', () => {
    const route = hairpins();
    const road = new RoadLine(route, worldJson.road);
    for (const p of route.points) expect(road.at(p.distanceM).y).toBeCloseTo(p.elevationM, 1);
    expect(road.totalM).toBe(route.totalDistanceM);
  });

  it('takes out GPS jitter but keeps the bends', () => {
    const clean = new RoadLine(hairpins(), worldJson.road);
    const noisy = new RoadLine(hairpins(4), worldJson.road);
    const wiggle = (road: RoadLine) => {
      let worst = 0;
      // The first straight, away from the ends.
      for (let d = 50; d < 330; d += 2) worst = Math.max(worst, Math.abs(road.at(d).tz));
      return worst;
    };
    expect(wiggle(noisy)).toBeLessThan(0.2);
    // The first bend still reaches (almost) 20 m past the end of the straight.
    const reach = Math.max(...clean.x) - 400;
    expect(reach).toBeGreaterThan(15);
    expect(reach).toBeLessThan(23);
  });

  it('closes loops without a kink', () => {
    const road = new RoadLine(loop(), worldJson.road);
    const before = road.at(road.totalM - 0.5);
    const after = road.at(0.5);
    expect(Math.hypot(after.x - before.x, after.z - before.z)).toBeLessThan(1.2);
    expect(before.tx * after.tx + before.tz * after.tz).toBeGreaterThan(0.99);
    expect(road.at(road.totalM + 10).x).toBeCloseTo(road.at(10).x, 5);
  });
});

describe('RideMotion', () => {
  const config = { delayMs: 1200, maxJumpM: 200 };

  it('moves evenly between 1 Hz updates and stops in a pause without overshooting', () => {
    const motion = new RideMotion({ totalM: 1000, isLoop: true }, config);
    expect(motion.sample(0)).toBeNull();
    // Updates arrive a little unevenly but the speed is 10 m/s.
    for (const t of [0, 1010, 1990, 3020]) motion.push(t, t / 100, 'forward');
    for (const t of [2200, 2500, 3190, 3300, 4000]) {
      const s = motion.sample(t)!;
      expect(s.distanceM).toBeCloseTo((t - 1200) / 100, 5);
      expect(s.speedMps).toBeCloseTo(10, 5);
    }
    motion.push(4000, 30.2, 'forward');
    motion.push(5000, 30.2, 'forward');
    expect(motion.sample(5500)).toEqual({ distanceM: expect.closeTo(30.2, 5), direction: 'forward', speedMps: 0 });
    expect(motion.sample(60_000)!.distanceM).toBeCloseTo(30.2, 5);
  });

  it('crosses the line of a loop without a jump', () => {
    const motion = new RideMotion({ totalM: 1000, isLoop: true }, config);
    motion.push(0, 995, 'forward');
    motion.push(1000, 5, 'forward');
    expect(motion.sample(1450)!.distanceM).toBeCloseTo(997.5, 5);
    expect(motion.sample(1950)!.distanceM).toBeCloseTo(2.5, 5);
  });

  it('rides up to both ends of an out-and-back route and turns there', () => {
    const motion = new RideMotion({ totalM: 1000, isLoop: false }, config);
    motion.push(0, 996, 'forward');
    motion.push(1000, 994, 'reverse');
    expect(motion.sample(1500)).toMatchObject({ distanceM: expect.closeTo(999, 5), direction: 'forward' });
    expect(motion.sample(1900)).toMatchObject({ distanceM: expect.closeTo(997, 5), direction: 'reverse' });
    const back = new RideMotion({ totalM: 1000, isLoop: false }, config);
    back.push(0, 4, 'reverse');
    back.push(1000, 6, 'forward');
    expect(back.sample(1700)).toMatchObject({ distanceM: expect.closeTo(1, 5), direction: 'forward' });
  });

  it('jumps straight to a new ride', () => {
    const motion = new RideMotion({ totalM: 10_000, isLoop: true }, config);
    motion.push(0, 5000, 'forward');
    motion.push(1000, 0, 'forward');
    expect(motion.sample(1000)!.distanceM).toBe(0);
  });
});

describe('ShapedTerrain', () => {
  const dem: HeightFn = (x, z) => 480 + 0.25 * x * 0.3 - z * 0.45;

  it('never lets the drawn ground poke through the road, hairpins included', () => {
    const road = new RoadLine(hairpins(3), worldJson.road);
    const terrain = new ShapedTerrain(road, dem, medianOffset(road, dem), worldJson.terrain);
    const s = worldJson.patches.roadSpacingM;
    // Height of the triangle mesh, split as in buildPatch.
    const mesh = (x: number, z: number) => {
      const i = Math.floor(x / s) * s;
      const j = Math.floor(z / s) * s;
      const [u, v] = [(x - i) / s, (z - j) / s];
      const [ne, sw] = [terrain.heightAt(i + s, j), terrain.heightAt(i, j + s)];
      if (u + v <= 1) return terrain.heightAt(i, j) * (1 - u - v) + ne * u + sw * v;
      return terrain.heightAt(i + s, j + s) * (u + v - 1) + ne * (1 - v) + sw * (1 - u);
    };
    let worst = Infinity;
    let deepest = 0;
    for (let d = 0; d <= road.totalM; d += 3) {
      const p = road.at(d);
      for (const side of [-3, 0, 3]) {
        const gap = p.y - mesh(p.x - p.tz * side, p.z + p.tx * side);
        worst = Math.min(worst, gap);
        deepest = Math.max(deepest, gap);
      }
    }
    expect(worst).toBeGreaterThan(0);
    expect(deepest).toBeLessThan(1);
  });

  it('is the shifted elevation model far from the road', () => {
    const road = new RoadLine(hairpins(), worldJson.road);
    const terrain = new ShapedTerrain(road, dem, 12, worldJson.terrain);
    // A sloping plane stays the same plane when cut into facets.
    expect(terrain.heightAt(5000, 5000)).toBeCloseTo(dem(5000, 5000) + 12, 6);
    expect(terrain.roadDistance(5000, 5000)).toBe(Infinity);
  });
});

describe('facets', () => {
  it('are flat inside and match the corners of the elevation model', () => {
    const road = new RoadLine(hairpins(), worldJson.road);
    const bumpy: HeightFn = (x, z) => 500 + 40 * Math.sin(x / 50) * Math.cos(z / 70);
    const terrain = new ShapedTerrain(road, bumpy, 0, worldJson.terrain);
    const f = worldJson.terrain.facetM;
    const [x, z] = [100 * f, 90 * f];
    expect(terrain.heightAt(x, z)).toBeCloseTo(bumpy(x, z), 6);
    // Points on a line inside one facet lie on a line.
    const [a, m, b] = [0.1, 0.25, 0.4].map((t) => terrain.heightAt(x + t * f, z + t * f));
    expect(m!).toBeCloseTo((a! + b!) / 2, 6);
    // Both halves of a cell are facets of their own.
    expect(terrain.facetAt(x + 0.1 * f, z + 0.2 * f)).toEqual(terrain.facetAt(x + 0.6 * f, z + 0.3 * f));
    expect(terrain.facetAt(x + 0.1 * f, z + 0.2 * f)).not.toEqual(terrain.facetAt(x + 0.9 * f, z + 0.9 * f));
    const facet = terrain.facetAt(x + 0.1 * f, z + 0.2 * f);
    expect(terrain.heightAt(facet.x, facet.z)).toBeCloseTo(facet.height, 6);
  });
});

describe('buildPatch', () => {
  const run = <T>(generator: Generator<void, T>): T => {
    for (;;) {
      const step = generator.next();
      if (step.done) return step.value;
    }
  };
  const base = { height: (x: number, z: number) => x + z, color: () => {}, skirtM: 10 };

  it('gives neighbouring tiles the same edge', () => {
    const a = run(buildPatch({ ...base, x0: 0, z0: 0, sizeM: 32, spacingM: 8 }));
    const b = run(buildPatch({ ...base, x0: 32, z0: 0, sizeM: 32, spacingM: 8 }));
    const edge = (positions: Float32Array, x: number) => {
      const top = new Map<number, number>();
      for (let k = 0; k < positions.length; k += 3) {
        if (positions[k] === x) top.set(positions[k + 2]!, Math.max(top.get(positions[k + 2]!) ?? -Infinity, positions[k + 1]!));
      }
      return top;
    };
    expect(edge(a.positions, 32).size).toBe(5);
    expect(edge(a.positions, 32)).toEqual(new Map([...edge(b.positions, 0)]));
  });

  it('leaves out the hole and hangs skirts on every edge', () => {
    const patch = run(buildPatch({ ...base, x0: 0, z0: 0, sizeM: 32, spacingM: 8, hole: { x0: 8, z0: 8, sizeM: 16 } }));
    // 16 cells − 4 in the hole, plus 16 outer and 8 inner skirts, two triangles each.
    expect(patch.positions.length).toBe((12 + 24) * 2 * 9);
    expect(patch.colors.length).toBe(patch.positions.length);
  });
});

describe('scatterTrees', () => {
  it('is repeatable, independent of tile order, and keeps the road clear', () => {
    const road = new RoadLine(hairpins(), worldJson.road);
    const terrain = new ShapedTerrain(road, () => 500, 0, worldJson.terrain);
    const config = { ...worldJson.trees, forestThreshold: 0 };
    const run = (x0: number, z0: number) => {
      const g = scatterTrees({ x0, z0, sizeM: 256 }, terrain, 0, config);
      for (;;) {
        const step = g.next();
        if (step.done) return step.value;
      }
    };
    const first = run(0, -256);
    run(256, -256);
    expect(run(0, -256)).toEqual(first);
    expect(first.length).toBeGreaterThan(100);
    for (const t of first) expect(terrain.roadDistance(t.x, t.z)).toBeGreaterThanOrEqual(config.roadClearanceM);
  });
});
