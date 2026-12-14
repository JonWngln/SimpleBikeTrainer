import type { LatLon } from './geo';
import type { GpxTrack } from './gpx';

export interface SyntheticLoopOptions {
  center: LatLon;
  radiusM: number;
  pointCount: number;
  /** Number of climbs around the loop. */
  hills: number;
  hillHeightM: number;
  baseElevationM: number;
}

/**
 * Generates a hilly circular loop. Used for tests and as a built-in dev route;
 * it does not follow real roads.
 */
export function syntheticLoop(options: SyntheticLoopOptions, name = 'Synthetic test loop'): GpxTrack {
  const { center, radiusM, pointCount, hills, hillHeightM, baseElevationM } = options;
  const mPerDegLat = 111_320;
  const mPerDegLon = 111_320 * Math.cos((center.lat * Math.PI) / 180);
  const points = Array.from({ length: pointCount }, (_, i) => {
    const angle = (i / pointCount) * 2 * Math.PI;
    return {
      lat: center.lat + (radiusM * Math.cos(angle)) / mPerDegLat,
      lon: center.lon + (radiusM * Math.sin(angle)) / mPerDegLon,
      ele: baseElevationM + (hillHeightM / 2) * (1 - Math.cos(hills * angle)),
    };
  });
  return { name, points };
}
