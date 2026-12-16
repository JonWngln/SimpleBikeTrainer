import { describe, expect, it } from 'vitest';
import { roadKit } from '../../../test/roadKit';
import type { LatLon } from '../route/geo';
import { elevationAt, profileEdge, type ProfileConfig } from './edgeProfile';
import { buildRoadGraph } from './roadGraph';

const config: ProfileConfig = { resampleSpacingM: 10, elevationSmoothingWindowM: 0, maxGradePct: 20 };
const kit = roadKit({ 1: [0, 0], 2: [1000, 0], 3: [0, 0], 4: [95, 0] });

/** Height grows 5 m per 100 m east of the origin. */
const slope = (p: LatLon) => (p.lon - 11) * 111_195 * Math.cos((48 * Math.PI) / 180) * 0.05;

function edge(tags = {}, nodes = [1, 2]) {
  return buildRoadGraph([kit.way(1, nodes, tags)], { junctionMergeM: 15 }).edges[0]!;
}

describe('profileEdge', () => {
  it('samples at even spacing and ends exactly at the edge end', () => {
    const e = edge();
    const p = profileEdge(e, slope, config);
    expect(p.distanceM).toHaveLength(101);
    expect(p.distanceM.at(-1)).toBe(e.lengthM);
    expect(p.elevationM[0]).toBeCloseTo(0, 6);
    expect(p.elevationM.at(-1)).toBeCloseTo(50, 1);
    expect(p.gradePct[40]).toBeCloseTo(5, 1);
    expect(p.gradePct).toHaveLength(p.distanceM.length);
  });

  it('never makes a short tail segment', () => {
    const p = profileEdge(edge({}, [3, 4]), slope, config);
    const n = p.distanceM.length;
    expect(p.distanceM[n - 1]! - p.distanceM[n - 2]!).toBeGreaterThan(9);
  });

  it('runs bridges and tunnels straight between their ends', () => {
    // A valley 30 m deep in the middle of the edge.
    const valley = (p: LatLon) => slope(p) - (Math.abs(p.lon - kit.at(2).lon / 2 - 5.5) < 0.002 ? 30 : 0);
    for (const tags of [{ bridge: true }, { tunnel: true }]) {
      const p = profileEdge(edge(tags), valley, config);
      const mid = Math.floor(p.distanceM.length / 2);
      expect(p.elevationM[mid]).toBeCloseTo(25, 0);
    }
    const ground = profileEdge(edge(), valley, config);
    expect(Math.min(...ground.elevationM)).toBeLessThan(0);
  });

  it('smooths noise but keeps the ends, so edges meet at their nodes', () => {
    const noisy = (p: LatLon) => slope(p) + (Math.round(p.lon * 1e5) % 2 === 0 ? 3 : -3);
    const smooth = profileEdge(edge(), noisy, { ...config, elevationSmoothingWindowM: 100 });
    const raw = profileEdge(edge(), noisy, config);
    expect(smooth.elevationM[0]).toBe(raw.elevationM[0]);
    expect(smooth.elevationM.at(-1)).toBe(raw.elevationM.at(-1));
    const roughness = (v: number[]) => v.slice(2).reduce((s, x, i) => s + Math.abs(x - 2 * v[i + 1]! + v[i]!), 0);
    expect(roughness(smooth.elevationM)).toBeLessThan(roughness(raw.elevationM) / 3);
  });

  it('clamps grades', () => {
    const cliff = (p: LatLon) => slope(p) * 10;
    expect(Math.max(...profileEdge(edge(), cliff, config).gradePct)).toBe(20);
  });
});

describe('elevationAt', () => {
  it('interpolates and clamps', () => {
    const p = profileEdge(edge(), slope, config);
    expect(elevationAt(p, 205)).toBeCloseTo(10.25, 1);
    expect(elevationAt(p, -1)).toBe(p.elevationM[0]);
    expect(elevationAt(p, 1e6)).toBe(p.elevationM.at(-1));
  });
});
