import type { LapStats, LapTracker } from '../../core/recording/lapTracker';
import { formatDuration } from '../format';
import { useStore } from '../hooks';

const watts = (lap: LapStats) => (lap.avgPowerW === null ? '–' : Math.round(lap.avgPowerW).toString());
const bpm = (lap: LapStats) => (lap.avgHeartRateBpm === null ? '–' : Math.round(lap.avgHeartRateBpm).toString());

/**
 * Lap overlay under the effort panel (SPEC §4): the current lap large, the finished laps below it,
 * newest first, each with moving time, average power and average heart rate. Shown from the first
 * lap mark; the caller hides it while a workout runs.
 */
export function LapPanel({ laps }: { laps: LapTracker }) {
  const { current, completed } = useStore(laps);
  if (!current || completed.length === 0) return null;

  return (
    <section className="hud-panel lap-panel" aria-label="Laps">
      <header className="lap-panel__head">
        <span className="lap-panel__title">Laps</span>
      </header>
      <div className="lap-current">
        <span className="metric__label lap-current__label">Lap {current.lap}</span>
        <span className="lap-current__time">{formatDuration(current.movingTimeS)}</span>
        <span className="lap-current__meta">
          <span>
            {watts(current)}
            <small>W</small>
          </span>
          <span>
            {bpm(current)}
            <small>bpm</small>
          </span>
        </span>
      </div>
      <div className="lap-row lap-row--head" aria-hidden="true">
        <span>#</span>
        <span>Time</span>
        <span>W</span>
        <span>bpm</span>
      </div>
      <ol className="lap-list">
        {completed.map((lap) => (
          <li key={lap.lap} className="lap-row">
            <span className="lap-row__number">{lap.lap}</span>
            <span>{formatDuration(lap.movingTimeS)}</span>
            <span>{watts(lap)}</span>
            <span>{bpm(lap)}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
