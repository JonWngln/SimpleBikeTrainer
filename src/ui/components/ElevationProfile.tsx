import { useMemo } from 'react';
import type { RouteProgress } from '../../core/engine/rideEngine';
import type { Route } from '../../core/route/route';
import { matchRanges } from '../../core/strava/segmentMatch';
import type { RouteSegment } from '../../core/strava/segmentsOnRoute';
import { formatKm } from '../format';

const WIDTH = 1000;
const HEIGHT = 100;
const MAX_POINTS = 600;

/** Whole-route elevation profile with the rider's position and the Strava segments on the route. */
export function ElevationProfile({ route, progress, segments }: { route: Route; progress: RouteProgress | null; segments: RouteSegment[] }) {
  const { area, line, minEle, maxEle } = useMemo(() => {
    const step = Math.max(1, Math.ceil(route.points.length / MAX_POINTS));
    const pts = route.points.filter((_, i) => i % step === 0 || i === route.points.length - 1);
    const eles = pts.map((p) => p.elevationM);
    const min = Math.min(...eles);
    const max = Math.max(...eles);
    // Keep at least 20 m of vertical range so flat routes don't look mountainous.
    const range = Math.max(20, max - min);
    const base = min - (range - (max - min)) / 2;
    const x = (d: number) => (d / route.totalDistanceM) * WIDTH;
    const y = (e: number) => HEIGHT - ((e - base) / range) * (HEIGHT - 8) - 4;
    const linePath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(p.distanceM).toFixed(1)},${y(p.elevationM).toFixed(1)}`).join('');
    return { line: linePath, area: `${linePath}L${WIDTH},${HEIGHT}L0,${HEIGHT}Z`, minEle: min, maxEle: max };
  }, [route]);

  const position = progress ? (progress.distanceM / route.totalDistanceM) * 100 : null;

  return (
    <div className="profile">
      {segments.flatMap((m) =>
        matchRanges(route, m).map(([from, to], i) => (
          <div
            key={`${m.segmentId}-${m.startDistM}-${i}`}
            className={`profile__segment${m.direction === 'reverse' ? ' profile__segment--reverse' : ''}`}
            style={{ left: `${(from / route.totalDistanceM) * 100}%`, width: `${((to - from) / route.totalDistanceM) * 100}%` }}
            title={`${m.segment.name}${m.direction === 'reverse' ? ' (on the way back)' : ''}`}
          >
            {i === 0 && <span className="profile__segment-name">{m.segment.name}</span>}
          </div>
        )),
      )}
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" aria-label="Elevation profile">
        <path d={area} className="profile__area" />
        <path d={line} className="profile__line" vectorEffect="non-scaling-stroke" />
      </svg>
      {position !== null && progress && (
        <div className="profile__marker" style={{ left: `${position}%` }}>
          <span className="profile__arrow">{progress.direction === 'forward' ? '▶' : '◀'}</span>
        </div>
      )}
      <div className="profile__labels">
        <span>
          {route.name} · {formatKm(route.totalDistanceM)} km · {Math.round(route.elevationGainM)} m ↑ · {route.isLoop ? 'loop' : 'out & back'}
        </span>
        <span>
          {Math.round(minEle)}–{Math.round(maxEle)} m
          {progress && ` · lap ${progress.lap}${progress.direction === 'reverse' ? ' (return)' : ''} · ${formatKm(progress.distanceM)} km`}
        </span>
      </div>
    </div>
  );
}
