import { useRef, useState } from 'react';
import { formatDuration } from '../format';
import type { WorkoutsState } from '../useWorkouts';
import { WorkoutChart } from './WorkoutChart';

/**
 * Workout list with `.zwo` import (file picker or drag & drop) and a preview of the selected
 * one. In the start dialog it offers "No workout"; the Workouts tab (`inRide`) does not.
 */
export function WorkoutLibraryPanel({ state, title = 'Workout', hint = 'Optional. Drop .zwo files here.', offerNone = true }: { state: WorkoutsState; title?: string; hint?: string; offerNone?: boolean }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  return (
    <section
      className={`routes workouts${dragging ? ' routes--drop' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        if (e.dataTransfer.files.length > 0) void state.importFiles(e.dataTransfer.files);
      }}
    >
      <header>
        <h2>{title}</h2>
        <button type="button" onClick={() => inputRef.current?.click()}>
          Import .zwo
        </button>
        <input
          ref={inputRef}
          type="file"
          accept=".zwo"
          multiple
          hidden
          onChange={(e) => {
            if (e.target.files) void state.importFiles(e.target.files);
            e.target.value = '';
          }}
        />
      </header>
      <p className="routes__hint">{hint}</p>
      {state.error && (
        <div className="routes__error" role="alert">
          <pre>{state.error}</pre>
          <button type="button" onClick={state.dismissError}>
            Dismiss
          </button>
        </div>
      )}
      <ul className="routes__list">
        {offerNone && (
          <li className={`route-item${state.selectedId === null ? ' route-item--selected' : ''}`}>
            <button type="button" className="route-item__main" aria-pressed={state.selectedId === null} onClick={() => void state.select(null)}>
              <span className="route-item__text">
                <strong>No workout</strong>
                <small>Free Roam: shift or use the watt lock</small>
              </span>
            </button>
          </li>
        )}
        {state.workouts.map((workout) => {
          const selected = workout.id === state.selectedId;
          return (
            <li key={workout.id} className={`route-item${selected ? ' route-item--selected' : ''}`}>
              <button type="button" className="route-item__main" aria-pressed={selected} onClick={() => void state.select(workout.id)}>
                <span className="route-item__text">
                  <strong>{workout.name}</strong>
                  <small>
                    {formatDuration(workout.totalDurationS)}
                    {workout.builtIn ? ' · sample' : ''}
                  </small>
                </span>
              </button>
              <button
                type="button"
                className="route-item__delete"
                title="Delete workout"
                aria-label={`Delete ${workout.name}`}
                onClick={() => {
                  if (window.confirm(`Delete "${workout.name}"? This cannot be undone.`)) void state.remove(workout.id);
                }}
              >
                ×
              </button>
            </li>
          );
        })}
      </ul>
      {state.selected && (
        <div className="workouts__preview">
          <WorkoutChart workout={state.selected} />
          {state.selected.description && <p className="routes__hint">{state.selected.description}</p>}
        </div>
      )}
    </section>
  );
}
