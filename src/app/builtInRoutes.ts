import type { GpxTrack } from '../core/route/gpx';
import { syntheticLoop } from '../core/route/synthetic';

/**
 * Routes added on first start so there is always something to ride.
 * Real sample routes (self-made GPX files) can be added here later.
 */
export const builtInRoutes: GpxTrack[] = [
  syntheticLoop(
    { center: { lat: 46.8, lon: 8.2 }, radiusM: 1300, pointCount: 360, hills: 3, hillHeightM: 60, baseElevationM: 600 },
    'Synthetic test loop (not on roads)',
  ),
];
