import { describe, expect, it } from 'vitest';
import { haversineM } from './geo';
import type { GpxTrack } from './gpx';
import { buildRoute, positionOnRoute, RouteError, type RouteConfig } from './route';
import { syntheticLoop } from './synthetic';

const config: RouteConfig = {
  resampleSpacingM: 10,
  elevationSmoothingWindowM: 0,
  maxGradePct: 20,
  loopThresholdM: 50,
  headingLookaheadM: 30,
  minPointSpacingM: 0.5,
};

const M_PER_DEG_LAT = 111_195; // matches the haversine earth radius

/** Straight line due north, `lengthM` long, elevation from `ele(distance)`. */
function northLine(lengthM: number, stepM: number, ele: (d: number) => number | null): GpxTrack {
  const points = [];
  for (let d = 0; d <= lengthM + 1e-9; d += stepM) points.push({ lat: d / M_PER_DEG_LAT, lon: 0, ele: ele(d) });
  return { name: 'line', points };
}

describe('buildRoute', () => {
  it('never produces a tiny final segment', () => {
    for (const length of [1000, 1000.01, 1002, 1009.99]) {
      const route = buildRoute(northLine(length, 10, (d) => d * 0.05), config);
      const n = route.points.length;
      expect(route.points[n - 1]!.distanceM - route.points[n - 2]!.distanceM).toBeGreaterThan(2);
    }
  });

  it('resamples at fixed spacing and measures distance', () => {
    const route = buildRoute(northLine(1000, 37, () => 100), config);
    expect(route.isLoop).toBe(false);
    expect(route.totalDistanceM).toBeCloseTo(999, 0);
    expect(route.points[1]!.distanceM).toBeCloseTo(10);
    expect(route.points.at(-1)!.distanceM).toBeCloseTo(route.totalDistanceM);
    expect(route.elevationGainM).toBe(0);
  });

  it('computes grade and elevation gain', () => {
    const route = buildRoute(northLine(1000, 50, (d) => d * 0.05), config); // 5 %
    for (const p of route.points.slice(0, -1)) expect(p.gradePct).toBeCloseTo(5, 5);
    expect(route.elevationGainM).toBeCloseTo(50, 0);
  });

  it('clamps unrealistic grades', () => {
    const route = buildRoute(northLine(200, 10, (d) => (d === 100 ? 50 : 0)), config);
    expect(Math.max(...route.points.map((p) => p.gradePct))).toBe(20);
    expect(Math.min(...route.points.map((p) => p.gradePct))).toBe(-20);
  });

  it('smooths elevation noise', () => {
    const noisy = northLine(2000, 10, (d) => 100 + (Math.round(d / 10) % 2 === 0 ? 3 : -3));
    const raw = buildRoute(noisy, config);
    const smoothed = buildRoute(noisy, { ...config, elevationSmoothingWindowM: 100 });
    const maxAbsGrade = (r: typeof raw) => Math.max(...r.points.map((p) => Math.abs(p.gradePct)));
    expect(maxAbsGrade(raw)).toBe(20);
    expect(maxAbsGrade(smoothed)).toBeLessThan(10);
    expect(smoothed.elevationGainM).toBeLessThan(raw.elevationGainM / 5);
  });

  it('fills missing elevation by interpolation', () => {
    const route = buildRoute(northLine(100, 10, (d) => (d === 0 ? 0 : d === 100 ? 10 : null)), config);
    expect(route.points[5]!.elevationM).toBeCloseTo(5, 1);
    expect(buildRoute(northLine(100, 10, () => null), config).elevationGainM).toBe(0);
  });

  it('detects loops and closes the gap', () => {
    const loop = syntheticLoop({ center: { lat: 48, lon: 11 }, radiusM: 1000, pointCount: 200, hills: 2, hillHeightM: 40, baseElevationM: 500 });
    const route = buildRoute(loop, config);
    expect(route.isLoop).toBe(true);
    // A 200-gon is slightly shorter than the circle.
    expect(Math.abs(route.totalDistanceM - 2 * Math.PI * 1000)).toBeLessThan(15);
    expect(haversineM(route.points[0]!, route.points.at(-1)!)).toBeLessThan(1);
    expect(route.elevationGainM).toBeCloseTo(80, -1);
  });

  it('rejects degenerate tracks', () => {
    expect(() => buildRoute({ name: null, points: [{ lat: 1, lon: 1, ele: 0 }, { lat: 1, lon: 1, ele: 0 }] }, config)).toThrow(RouteError);
  });

  it('uses the fallback name', () => {
    expect(buildRoute({ ...northLine(100, 10, () => 0), name: null }, config, 'file.gpx').name).toBe('file.gpx');
  });
});

describe('positionOnRoute', () => {
  const line = buildRoute(northLine(1000, 50, (d) => d * 0.05), config);

  it('interpolates position and elevation', () => {
    const pos = positionOnRoute(line, 255);
    expect(pos.lat * M_PER_DEG_LAT).toBeCloseTo(255, 0);
    expect(pos.elevationM).toBeCloseTo(12.75, 1);
    expect(pos.gradePct).toBeCloseTo(5);
    expect(pos.headingDeg).toBeCloseTo(0, 3);
  });

  it('clamps distance and looks backwards for heading at the end of an open route', () => {
    const end = positionOnRoute(line, 5000);
    expect(end.distanceM).toBeCloseTo(line.totalDistanceM);
    expect(end.headingDeg).toBeCloseTo(0, 3);
    expect(positionOnRoute(line, -5).distanceM).toBe(0);
  });

  it('reverses heading and grade when riding backwards', () => {
    const pos = positionOnRoute(line, 255, 'reverse');
    expect(pos.direction).toBe('reverse');
    expect(pos.lat * M_PER_DEG_LAT).toBeCloseTo(255, 0);
    expect(pos.gradePct).toBeCloseTo(-5);
    expect(pos.headingDeg).toBeCloseTo(180, 3);
  });

  it('uses the segment behind when reversing from an exact point boundary', () => {
    // Steep first 100 m, flat afterwards: reversing at exactly 100 m is on the steep segment.
    const route = buildRoute(northLine(300, 10, (d) => (d <= 100 ? d * 0.1 : 10)), config);
    expect(positionOnRoute(route, 100, 'forward').gradePct).toBeCloseTo(0);
    expect(positionOnRoute(route, 100, 'reverse').gradePct).toBeCloseTo(-10);
  });

  it('keeps heading sensible near the start when reversing', () => {
    expect(positionOnRoute(line, 5, 'reverse').headingDeg).toBeCloseTo(180, 3);
    expect(Object.is(positionOnRoute(buildRoute(northLine(100, 10, () => 0), config), 50, 'reverse').gradePct, 0)).toBe(true);
  });

  it('looks ahead across the seam of a loop', () => {
    const loop = buildRoute(syntheticLoop({ center: { lat: 0, lon: 0 }, radiusM: 500, pointCount: 100, hills: 1, hillHeightM: 0, baseElevationM: 0 }), config);
    // The synthetic loop starts due north of the centre and runs clockwise, so heading at the seam is ~east.
    expect(positionOnRoute(loop, loop.totalDistanceM - 5).headingDeg).toBeCloseTo(90, -1);
    expect(positionOnRoute(loop, 0).headingDeg).toBeCloseTo(90, -1);
  });
});
