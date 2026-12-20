import { useId, useMemo } from 'react';
import type { RouteProgress } from '../../core/engine/rideEngine';
import { profileWindow, windowRanges, type ProfileWindowConfig } from '../../core/route/profileWindow';
import type { Route } from '../../core/route/route';
import type { ProfileView } from '../../core/settings/riderSettings';
import { matchRanges } from '../../core/strava/segmentMatch';
import type { RouteSegment } from '../../core/strava/segmentsOnRoute';
import { formatKm } from '../format';

const WIDTH = 1000;
const HEIGHT = 100;
const MAX_POINTS = 600;
/** Keep at least this much vertical range so flat stretches don't look mountainous. */
const MIN_RANGE_M = 20;

/** What both views draw: x is a fraction of the width (0–1). */
interface ProfileShape {
  points: { x: number; elevationM: number }[];
  segments: { key: string; from: number; to: number; name: string; title: string; hatched: boolean }[];
  marker: number | null;
  arrow: '▶' | '◀';
  /** Ahead view: everything left of this is already ridden. */
  ridden: number | null;
  ticks: { x: number; label: string }[];
}

/**
 * Elevation profile (SPEC §4.1). A click switches between the stretch ahead of the rider
 * (along the direction of travel) and the whole route.
 */
export function ElevationProfile({
  route,
  progress,
  segments,
  view,
  config,
  onToggle,
}: {
  route: Route;
  progress: RouteProgress | null;
  segments: RouteSegment[];
  view: ProfileView;
  config: ProfileWindowConfig;
  onToggle: () => void;
}) {
  const clipId = useId();
  const whole = useMemo(() => wholeRouteShape(route, segments), [route, segments]);
  const ahead = useMemo(
    () => (view === 'ahead' ? aheadShape(route, progress, segments, config) : null),
    [view, route, progress, segments, config],
  );
  const shape: ProfileShape = ahead ?? { ...whole, ...wholeRouteMarker(route, progress) };

  const { area, line, minEle, maxEle } = useMemo(() => paths(shape.points), [shape.points]);
  const next = view === 'ahead' ? 'whole route' : `next ${shortKm(config.profileAheadM)} km`;

  return (
    <div
      className={`profile profile--${view}`}
      role="button"
      tabIndex={0}
      title={`Click to show the ${next}`}
      aria-label={`Elevation profile. Click to show the ${next}.`}
      onClick={onToggle}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onToggle();
      }}
    >
      {shape.segments.map((s) => (
        <div
          key={s.key}
          className={`profile__segment${s.hatched ? ' profile__segment--reverse' : ''}`}
          style={{ left: `${s.from * 100}%`, width: `${(s.to - s.from) * 100}%` }}
          title={s.title}
        >
          {s.name && <span className="profile__segment-name">{s.name}</span>}
        </div>
      ))}
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" aria-hidden="true">
        {shape.ridden !== null && (
          <defs>
            <clipPath id={clipId}>
              <rect x="0" y="0" width={shape.ridden * WIDTH} height={HEIGHT} />
            </clipPath>
          </defs>
        )}
        <path d={area} className="profile__area" />
        {shape.ridden !== null && <path d={area} className="profile__ridden" clipPath={`url(#${clipId})`} />}
        <path d={line} className="profile__line" vectorEffect="non-scaling-stroke" />
      </svg>
      {shape.marker !== null && (
        <div className="profile__marker" style={{ left: `${shape.marker * 100}%` }}>
          <span className="profile__arrow">{shape.arrow}</span>
        </div>
      )}
      {shape.ticks.length > 0 && (
        <div className="profile__ticks" aria-hidden="true">
          {shape.ticks.map((t) => (
            <span key={t.label} style={{ left: `${t.x * 100}%` }}>
              {t.label}
            </span>
          ))}
        </div>
      )}
      <div className="profile__labels">
        <span>
          {view === 'ahead'
            ? `${route.name} · next ${shortKm(config.profileAheadM)} km`
            : `${route.name} · ${formatKm(route.totalDistanceM)} km · ${Math.round(route.elevationGainM)} m ↑ · ${route.isLoop ? 'loop' : 'out & back'}`}
        </span>
        <span>
          {Math.round(minEle)}–{Math.round(maxEle)} m
          {progress && ` · lap ${progress.lap}${progress.direction === 'reverse' ? ' (return)' : ''} · ${formatKm(progress.distanceM)} km`}
        </span>
      </div>
    </div>
  );
}

function wholeRouteShape(route: Route, segments: RouteSegment[]): Omit<ProfileShape, 'marker' | 'arrow'> {
  const total = route.totalDistanceM;
  const step = Math.max(1, Math.ceil(route.points.length / MAX_POINTS));
  const points = route.points
    .filter((_, i) => i % step === 0 || i === route.points.length - 1)
    .map((p) => ({ x: p.distanceM / total, elevationM: p.elevationM }));
  const shapes = segments.flatMap((m) =>
    matchRanges(route, m).map(([from, to], i) => ({
      key: `${m.segmentId}-${m.startDistM}-${i}`,
      from: from / total,
      to: to / total,
      name: i === 0 ? m.segment.name : '',
      title: `${m.segment.name}${m.direction === 'reverse' ? ' (on the way back)' : ''}`,
      hatched: m.direction === 'reverse',
    })),
  );
  return { points, segments: shapes, ridden: null, ticks: [] };
}

function wholeRouteMarker(route: Route, progress: RouteProgress | null): Pick<ProfileShape, 'marker' | 'arrow'> {
  return {
    marker: progress ? progress.distanceM / route.totalDistanceM : null,
    arrow: progress?.direction === 'reverse' ? '◀' : '▶',
  };
}

function aheadShape(route: Route, progress: RouteProgress | null, segments: RouteSegment[], config: ProfileWindowConfig): ProfileShape {
  const { profileBehindM: behind, profileAheadM: ahead } = config;
  const span = behind + ahead;
  const x = (offsetM: number) => (offsetM + behind) / span;
  const rider = progress ?? { distanceM: 0, direction: 'forward' as const };
  const window = profileWindow(route, rider, behind, ahead);
  const shapes = segments.flatMap((m) =>
    windowRanges(window, matchRanges(route, m), m.direction).map(([from, to], i) => ({
      key: `${m.segmentId}-${m.startDistM}-${i}`,
      from: x(from),
      to: x(to),
      name: m.segment.name,
      title: m.segment.name,
      hatched: false,
    })),
  );
  const ticks = [{ x: 0, label: kmLabel(-behind) }, { x: x(0), label: '0' }];
  for (let km = 1000; km <= ahead + 1e-6; km += 1000) ticks.push({ x: x(km), label: kmLabel(km) });
  return {
    points: window.points.map((p) => ({ x: x(p.offsetM), elevationM: p.elevationM })),
    segments: shapes,
    marker: x(0),
    arrow: '▶',
    ridden: progress ? x(0) : null,
    ticks,
  };
}

/** "2", "2.5": kilometres without trailing zeros. */
function shortKm(m: number): string {
  return String(Math.round(m / 100) / 10);
}

function kmLabel(m: number): string {
  const km = Math.round(m / 100) / 10;
  return `${km > 0 ? '+' : km < 0 ? '−' : ''}${Math.abs(km)}`;
}

function paths(points: ProfileShape['points']) {
  const eles = points.map((p) => p.elevationM);
  const min = Math.min(...eles);
  const max = Math.max(...eles);
  const range = Math.max(MIN_RANGE_M, max - min);
  const base = min - (range - (max - min)) / 2;
  const y = (e: number) => HEIGHT - ((e - base) / range) * (HEIGHT - 8) - 4;
  const line = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${(p.x * WIDTH).toFixed(1)},${y(p.elevationM).toFixed(1)}`).join('');
  return { line, area: `${line}L${WIDTH},${HEIGHT}L0,${HEIGHT}Z`, minEle: min, maxEle: max };
}
