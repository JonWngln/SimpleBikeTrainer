import { useEffect, useRef } from 'react';
import type { WorkoutPlayer, WorkoutState } from '../../core/workout/workoutPlayer';
import type { WorkoutStep } from '../../core/workout/zwo';
import { formatDuration } from '../format';
import { useStore } from '../hooks';
import { WorkoutChart, zoneClass } from './WorkoutChart';

const pct = (fraction: number) => `${Math.round(fraction * 100)} %`;

function stepTitle(step: WorkoutStep): string {
  if (step.repeat) return `${step.repeat.part === 'on' ? 'Interval' : 'Recovery'} ${step.repeat.index}/${step.repeat.count}`;
  switch (step.source) {
    case 'warmup':
      return 'Warm-up';
    case 'cooldown':
      return 'Cool-down';
    case 'ramp':
      return 'Ramp';
    case 'maxeffort':
      return 'Max effort';
    case 'freeride':
      return 'Free ride';
    default:
      return 'Steady';
  }
}

function stepTarget(step: WorkoutStep, intensityPct: number): string {
  if (step.startPower === null || step.endPower === null) return 'shift freely';
  const k = intensityPct / 100;
  return step.startPower === step.endPower ? pct(step.startPower * k) : `${pct(step.startPower * k)} → ${pct(step.endPower * k)}`;
}

/**
 * Workout overlay under the effort panel (SPEC §4): interval chart, the current step with target
 * and time left, intensity ±5 %, skip, and the list of all steps.
 */
export function WorkoutPanel({ player }: { player: WorkoutPlayer }) {
  const state = useStore(player);
  const listRef = useRef<HTMLOListElement>(null);

  // Keep the current step in view.
  useEffect(() => {
    const current = listRef.current?.querySelector<HTMLElement>('.workout-step--current');
    current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [state.stepIndex]);

  const workout = state.workout;
  if (!workout || (state.status !== 'running' && state.status !== 'finished')) return null;
  const step = workout.steps[state.stepIndex];
  const done = state.status === 'finished';

  return (
    <section className="hud-panel workout-panel" aria-label="Workout">
      <header className="workout-panel__head">
        <span className="workout-panel__name" title={workout.name}>
          {workout.name}
        </span>
        {!done && (
          <button
            type="button"
            className={`workout-panel__erg${state.ergEnabled ? ' workout-panel__erg--on' : ''}`}
            aria-pressed={state.ergEnabled}
            title={state.ergEnabled ? 'ERG on: the trainer holds the target. Click to shift yourself.' : 'ERG off: you shift. Click to let the trainer hold the target.'}
            onClick={() => player.toggleErg()}
          >
            ERG
          </button>
        )}
      </header>
      <WorkoutChart workout={workout} elapsedS={state.elapsedS} height={44} />
      <span className="workout-panel__time">
        {formatDuration(state.elapsedS)} / {formatDuration(workout.totalDurationS)}
      </span>

      {done ? (
        <p className="workout-panel__done">Workout over. You are in manual shifting now; press A to change the mode.</p>
      ) : (
        step && <CurrentStep state={state} step={step} player={player} />
      )}

      <ol className="workout-steps" ref={listRef}>
        {workout.steps.map((s, i) => {
          const status = done || i < state.stepIndex ? 'done' : i === state.stepIndex ? 'current' : 'next';
          const average = s.startPower === null || s.endPower === null ? null : (s.startPower + s.endPower) / 2;
          return (
            <li key={i} className={`workout-step workout-step--${status}`}>
              <span className={`workout-step__zone ${zoneClass(average)}`} />
              <span className="workout-step__title">{stepTitle(s)}</span>
              <span className="workout-step__target">{stepTarget(s, state.intensityPct)}</span>
              <span className="workout-step__time">{formatDuration(status === 'current' ? state.stepRemainingS : s.durationS)}</span>
              {status === 'current' && (
                <span className="workout-step__progress" style={{ width: `${(state.stepElapsedS / s.durationS) * 100}%` }} />
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function CurrentStep({ state, step, player }: { state: WorkoutState; step: WorkoutStep; player: WorkoutPlayer }) {
  return (
    <div className="workout-current">
      <div className={`workout-current__row${state.ergEnabled ? '' : ' workout-current__row--manual'}`}>
        <span className="workout-current__target">
          {state.targetW === null ? 'Free' : state.targetW}
          {state.targetW !== null && <small>W</small>}
        </span>
        <span className="workout-current__left">
          {formatDuration(state.stepRemainingS)}
          <small>left</small>
        </span>
      </div>
      <div className="workout-current__meta">
        <span>{stepTitle(step)}</span>
        {state.targetFraction !== null && <span>{pct((state.targetFraction * state.intensityPct) / 100)} FTP</span>}
        {state.cadenceRpm !== null && <span>{state.cadenceRpm} rpm</span>}
      </div>
      {!state.ergEnabled && state.targetW !== null && <p className="workout-current__hint">ERG off: shift to match the target.</p>}
      {state.message && <p className="workout-current__message">{state.message}</p>}
      <div className="workout-current__controls">
        <button type="button" aria-label="Intensity minus 5 percent" onClick={() => player.adjustIntensity(-1)}>
          −
        </button>
        <span className="workout-current__intensity" title="Intensity">
          {state.intensityPct} %
        </span>
        <button type="button" aria-label="Intensity plus 5 percent" onClick={() => player.adjustIntensity(1)}>
          +
        </button>
        <button type="button" className="workout-current__skip" title="Skip to the next step (long press Y)" onClick={() => player.skipStep()}>
          Skip
        </button>
      </div>
    </div>
  );
}
