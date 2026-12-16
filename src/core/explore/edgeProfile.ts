import type { LatLon } from '../route/geo';
import type { RouteConfig } from '../route/route';
import { pointOnEdge, type GraphEdge } from './roadGraph';

export type ProfileConfig = Pick<RouteConfig, 'resampleSpacingM' | 'elevationSmoothingWindowM' | 'maxGradePct'>;

/** Elevation along one road edge, sampled at even spacing from its first point. */
export interface EdgeProfile {
  /** Distance of each sample from the edge's first point; the last one is the edge length. */
  distanceM: number[];
  elevationM: number[];
  /** Clamped grade of the stretch from each sample to the next (last entry repeats the one before). */
  gradePct: number[];
}

/**
 * Samples the terrain along an edge (SPEC §7.1). Both ends keep the raw terrain height, so
 * edges meeting at a node agree; in between, heights are smoothed like route elevation.
 * Bridges and tunnels run straight between their ends instead of following the terrain.
 */
export function profileEdge(edge: GraphEdge, heightAt: (p: LatLon) => number, config: ProfileConfig): EdgeProfile {
  const segments = Math.max(1, Math.round(edge.lengthM / config.resampleSpacingM));
  const step = edge.lengthM / segments;
  const distanceM = Array.from({ length: segments + 1 }, (_, i) => (i === segments ? edge.lengthM : i * step));

  const start = heightAt(edge.points[0]!);
  const end = heightAt(edge.points.at(-1)!);
  let elevationM: number[];
  if (edge.tags.bridge || edge.tags.tunnel) {
    elevationM = distanceM.map((d) => (edge.lengthM > 0 ? start + ((end - start) * d) / edge.lengthM : start));
  } else {
    const raw = distanceM.map((d, i) => (i === 0 ? start : i === segments ? end : heightAt(pointOnEdge(edge, d))));
    elevationM = smoothInside(raw, Math.round(config.elevationSmoothingWindowM / step / 2));
  }

  const gradePct = distanceM.map((d, i) => {
    const j = Math.min(i, segments - 1);
    const run = distanceM[j + 1]! - distanceM[j]!;
    const grade = run > 0 ? ((elevationM[j + 1]! - elevationM[j]!) / run) * 100 : 0;
    return Math.min(config.maxGradePct, Math.max(-config.maxGradePct, grade));
  });
  return { distanceM, elevationM, gradePct };
}

/** Elevation at `offsetM` along the edge, interpolated between samples. */
export function elevationAt(profile: EdgeProfile, offsetM: number): number {
  const { distanceM, elevationM } = profile;
  const last = distanceM.length - 1;
  if (offsetM <= 0 || last === 0) return elevationM[0]!;
  if (offsetM >= distanceM[last]!) return elevationM[last]!;
  let i = 0;
  while (i < last - 1 && distanceM[i + 1]! < offsetM) i++;
  const t = (offsetM - distanceM[i]!) / (distanceM[i + 1]! - distanceM[i]!);
  return elevationM[i]! + (elevationM[i + 1]! - elevationM[i]!) * t;
}

/** Centered moving average that leaves the first and last value unchanged. */
function smoothInside(values: number[], half: number): number[] {
  if (half <= 0 || values.length <= 2) return values;
  const n = values.length;
  return values.map((v, i) => {
    if (i === 0 || i === n - 1) return v;
    // Shrink the window near the ends so it stays centred on i.
    const h = Math.min(half, i, n - 1 - i);
    let sum = 0;
    for (let k = i - h; k <= i + h; k++) sum += values[k]!;
    return sum / (2 * h + 1);
  });
}
