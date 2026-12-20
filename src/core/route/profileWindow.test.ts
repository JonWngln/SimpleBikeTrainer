import { describe, expect, it } from 'vitest';
import type { GpxTrack } from './gpx';
import { placeAlongTravel, profileWindow, windowRanges } from './profileWindow';
import { buildRoute, type RouteConfig } from './route';
import { syntheticLoop } from './synthetic';

const config: RouteConfig = {
  resampleSpacingM: 10,
  elevationSmoothingWindowM: 0,
  maxGradePct: 20,
  loopThresholdM: 50,
  headingLookaheadM: 30,
  minPointSpacingM: 0.5,
};

const M_PER_DEG_LAT = 111_195;

/** Straight out-and-back line due north, 1000 m long, elevation = distance / 10 (a steady 10 % climb). */
function northLine(): GpxTrack {
  const points = [];
  for (let d = 0; d <= 1000; d += 10) points.push({ lat: d / M_PER_DEG_LAT, lon: 0, ele: d / 10 });
  return { name: 'line', points };
}

const line = buildRoute(northLine(), config);

function expectPlace(actual: { distanceM: number; direction: string }, distanceM: number, direction: string) {
  expect(actual.direction).toBe(direction);
  expect(actual.distanceM).toBeCloseTo(distanceM, 1);
}

function expectRanges(actual: [number, number][], expected: [number, number][]) {
  expect(actual).toHaveLength(expected.length);
  actual.forEach(([from, to], i) => {
    expect(from).toBeCloseTo(expected[i]![0], 1);
    expect(to).toBeCloseTo(expected[i]![1], 1);
  });
}
const loop = buildRoute(
  syntheticLoop({ center: { lat: 0, lon: 0 }, radiusM: 500, pointCount: 200, hills: 1, hillHeightM: 50, baseElevationM: 100 }),
  config,
);

describe('placeAlongTravel', () => {
  it('moves along an out-and-back route in the direction of travel', () => {
    expectPlace(placeAlongTravel(line, { distanceM: 300, direction: 'forward' }, 200), 500, 'forward');
    expectPlace(placeAlongTravel(line, { distanceM: 300, direction: 'reverse' }, 200), 100, 'reverse');
    expectPlace(placeAlongTravel(line, { distanceM: 300, direction: 'forward' }, -200), 100, 'forward');
  });

  it('turns around at the far end of an out-and-back route', () => {
    expectPlace(placeAlongTravel(line, { distanceM: 900, direction: 'forward' }, 300), 800, 'reverse');
  });

  it('turns around at the start when coming back', () => {
    expectPlace(placeAlongTravel(line, { distanceM: 100, direction: 'reverse' }, 300), 200, 'forward');
  });

  it('looks behind across a turnaround', () => {
    // Just turned at the far end: 200 m behind is still on the way out.
    expectPlace(placeAlongTravel(line, { distanceM: 900, direction: 'reverse' }, -200), 900, 'forward');
  });

  it('wraps a loop past its finish into its start, and behind the start into its end', () => {
    const total = loop.totalDistanceM;
    const ahead = placeAlongTravel(loop, { distanceM: total - 100, direction: 'forward' }, 300);
    expect(ahead.direction).toBe('forward');
    expect(ahead.distanceM).toBeCloseTo(200, 6);
    expect(placeAlongTravel(loop, { distanceM: 50, direction: 'forward' }, -200).distanceM).toBeCloseTo(total - 150, 6);
  });
});

describe('profileWindow', () => {
  it('spans from behind to ahead with points at most one spacing apart', () => {
    const w = profileWindow(line, { distanceM: 300, direction: 'forward' }, 200, 500);
    expect(w.fromOffsetM).toBe(-200);
    expect(w.toOffsetM).toBe(500);
    expect(w.points[0]!.offsetM).toBe(-200);
    expect(w.points.at(-1)!.offsetM).toBe(500);
    for (let i = 1; i < w.points.length; i++) {
      const gap = w.points[i]!.offsetM - w.points[i - 1]!.offsetM;
      expect(gap).toBeGreaterThanOrEqual(0);
      expect(gap).toBeLessThanOrEqual(line.spacingM + 1e-9);
    }
  });

  it('shows the climb ahead going out and the descent ahead coming back', () => {
    const out = profileWindow(line, { distanceM: 300, direction: 'forward' }, 100, 400);
    expect(out.points[0]!.elevationM).toBeCloseTo(20, 3);
    expect(out.points.at(-1)!.elevationM).toBeCloseTo(70, 3);

    const back = profileWindow(line, { distanceM: 300, direction: 'reverse' }, 100, 200);
    expect(back.points[0]!.elevationM).toBeCloseTo(40, 3);
    expect(back.points.at(-1)!.elevationM).toBeCloseTo(10, 3);
  });

  it('peaks at the turnaround instead of jumping', () => {
    const w = profileWindow(line, { distanceM: 800, direction: 'forward' }, 0, 400);
    const top = Math.max(...w.points.map((p) => p.elevationM));
    expect(top).toBeCloseTo(100, 3);
    expectPlace(w.points.at(-1)!, 800, 'reverse');
    // No step bigger than the 10 % grade allows between neighbouring points.
    for (let i = 1; i < w.points.length; i++) {
      expect(Math.abs(w.points[i]!.elevationM - w.points[i - 1]!.elevationM)).toBeLessThanOrEqual(1 + 1e-9);
    }
  });

  it('continues a loop smoothly across the finish', () => {
    const w = profileWindow(loop, { distanceM: loop.totalDistanceM - 50, direction: 'forward' }, 0, 200);
    for (let i = 1; i < w.points.length; i++) {
      expect(Math.abs(w.points[i]!.elevationM - w.points[i - 1]!.elevationM)).toBeLessThan(5);
    }
  });
});

describe('windowRanges', () => {
  it('maps route ranges into window offsets', () => {
    const w = profileWindow(line, { distanceM: 300, direction: 'forward' }, 200, 500);
    expectRanges(windowRanges(w, [[400, 600]]), [[100, 300]]);
  });

  it('clips ranges to the window', () => {
    const w = profileWindow(line, { distanceM: 300, direction: 'forward' }, 200, 500);
    expectRanges(windowRanges(w, [[0, 150]]), [[-200, -150]]);
    expectRanges(windowRanges(w, [[2000, 3000]]), []);
  });

  it('mirrors ranges on the way back', () => {
    const w = profileWindow(line, { distanceM: 600, direction: 'reverse' }, 0, 500);
    expectRanges(windowRanges(w, [[300, 400]]), [[200, 300]]);
  });

  it('shows a range twice when the window passes it out and back', () => {
    const w = profileWindow(line, { distanceM: 700, direction: 'forward' }, 0, 600);
    expectRanges(windowRanges(w, [[850, 900]]), [
      [150, 200],
      [400, 450],
    ]);
  });

  it('keeps only the parts ridden in the given direction', () => {
    const w = profileWindow(line, { distanceM: 700, direction: 'forward' }, 0, 600);
    expectRanges(windowRanges(w, [[850, 900]], 'forward'), [[150, 200]]);
    expectRanges(windowRanges(w, [[850, 900]], 'reverse'), [[400, 450]]);
  });

  it('keeps a segment across a loop finish in one piece', () => {
    const total = loop.totalDistanceM;
    const w = profileWindow(loop, { distanceM: total - 300, direction: 'forward' }, 0, 600);
    expectRanges(windowRanges(w, [[total - 100, total], [0, 50]]), [[200, 350]]);
  });
});

describe('profileWindow turn points', () => {
  it('has a point exactly at the turnaround of an out-and-back route', () => {
    const w = profileWindow(line, { distanceM: 905, direction: 'forward' }, 0, 200);
    const turn = w.points.find((p) => p.distanceM === line.totalDistanceM);
    expect(turn?.offsetM).toBeCloseTo(line.totalDistanceM - 905, 6);
  });

  it('has an end and a start point at the finish of a loop', () => {
    const total = loop.totalDistanceM;
    const w = profileWindow(loop, { distanceM: total - 45, direction: 'forward' }, 200, 200);
    const atFinish = w.points.filter((p) => Math.abs(p.offsetM - 45) < 1e-6);
    expect(atFinish.map((p) => p.distanceM)).toEqual([total, 0]);
  });
});
