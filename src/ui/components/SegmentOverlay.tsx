import type { ActiveEffort, FinishedEffort, SegmentInfo, SegmentTracker, UpcomingSegment } from '../../core/strava/segmentTracker';
import { formatDuration, formatGap, formatKm } from '../format';
import { useStore } from '../hooks';

/**
 * Strava segment panel beside the elevation profile (SPEC §9 milestone 12): before, during and after
 * a segment. It is as high as the profile, so each state has room for four short lines.
 */
export function SegmentOverlay({ tracker }: { tracker: SegmentTracker }) {
  const { upcoming, active, result } = useStore(tracker);
  const effort = active[0];
  if (effort) return <Active effort={effort} more={active.length - 1} />;
  if (result) return <Result result={result} />;
  if (upcoming) return <Upcoming segment={upcoming} />;
  return null;
}

function Header({ segment, note }: { segment: SegmentInfo; note?: string }) {
  return (
    <div className="segment-overlay__head">
      <strong className="segment-overlay__name" title={segment.name}>
        {segment.name}
      </strong>
      {note && <span className="segment-overlay__facts">{note}</span>}
      <span className="segment-overlay__facts">
        {formatKm(segment.distanceM)} km · {segment.averageGradePct.toFixed(1)} %
      </span>
    </div>
  );
}

function Targets({ segment }: { segment: SegmentInfo }) {
  return (
    <div className="segment-overlay__targets">
      <span>
        <small>KOM</small> {segment.komS === null ? '–' : formatDuration(segment.komS)}
      </span>
      <span>
        <small>PR</small> {segment.prS === null ? '–' : formatDuration(segment.prS)}
        {segment.prWatts !== null && (
          <>
            {' '}
            · {Math.round(segment.prWatts)} W{segment.prDeviceWatts === false ? '*' : ''}
          </>
        )}
      </span>
    </div>
  );
}

function Upcoming({ segment }: { segment: UpcomingSegment }) {
  return (
    <section className="segment-overlay glass" role="status" aria-label="Upcoming Strava segment">
      <span className="metric__label">Segment in {Math.max(0, Math.round(segment.inM / 10) * 10)} m</span>
      <Header segment={segment} />
      <Targets segment={segment} />
    </section>
  );
}

function gapClass(gap: number | null): string {
  if (gap === null) return '';
  return gap <= 0 ? ' segment-overlay__gap--ahead' : ' segment-overlay__gap--behind';
}

function Active({ effort, more }: { effort: ActiveEffort; more: number }) {
  const progress = effort.distanceM > 0 ? (effort.doneM / effort.distanceM) * 100 : 0;
  return (
    <section className="segment-overlay segment-overlay--active glass" aria-label="Strava segment in progress">
      <Header segment={effort} {...(more > 0 && { note: `+${more}` })} />
      <div className="segment-overlay__live">
        <span className="segment-overlay__time">{formatDuration(effort.elapsedS)}</span>
        {effort.prGapS !== null && <span className={`segment-overlay__gap${gapClass(effort.prGapS)}`}>{formatGap(effort.prGapS)} PR</span>}
      </div>
      <div className="segment-overlay__bar" aria-hidden="true">
        <div style={{ width: `${progress}%` }} />
      </div>
      <div className="segment-overlay__targets">
        <span>
          <small>To go</small> {formatKm(effort.distanceM - effort.doneM)} km
        </span>
        <span>
          <small>Avg</small> {Math.round(effort.avgPowerW)} W
          {effort.prWatts !== null && <small> / PR {Math.round(effort.prWatts)} W</small>}
        </span>
      </div>
      <Targets segment={effort} />
    </section>
  );
}

function Result({ result }: { result: FinishedEffort }) {
  return (
    <section className="segment-overlay segment-overlay--result glass" role="status" aria-label="Strava segment result">
      <Header segment={result} />
      <div className="segment-overlay__live">
        <span className="segment-overlay__time">{formatDuration(result.elapsedS)}</span>
        <span className="segment-overlay__power">{Math.round(result.avgPowerW)} W</span>
      </div>
      <div className="segment-overlay__targets">
        <span className={`segment-overlay__gap${gapClass(result.prGapS)}`}>
          <small>PR</small> {result.prGapS === null ? '–' : formatGap(result.prGapS)}
        </span>
        <span className={`segment-overlay__gap${gapClass(result.komGapS)}`}>
          <small>KOM</small> {result.komGapS === null ? '–' : formatGap(result.komGapS)}
        </span>
      </div>
      <p className="segment-overlay__note">Done · virtual time, for comparison only</p>
    </section>
  );
}
