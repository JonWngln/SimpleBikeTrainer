import { useRef, useState } from 'react';
import type { RouteSummary } from '../../core/route/routeLibrary';
import { formatKm } from '../format';
import type { RoutesState } from '../useRoutes';

export function Preview({ points }: { points: RouteSummary['preview'] }) {
  const d = points.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${(x * 36 + 2).toFixed(1)},${(y * 36 + 2).toFixed(1)}`).join('');
  return (
    <svg className="route-item__preview" viewBox="0 0 40 40" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

/** Route list with GPX import (file picker or drag & drop). */
export function RouteLibraryPanel({ state, locked }: { state: RoutesState; locked: boolean }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  return (
    <section
      className={`routes${dragging ? ' routes--drop' : ''}`}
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
        <h2>Routes</h2>
        <button type="button" onClick={() => inputRef.current?.click()}>
          Import GPX
        </button>
        <input
          ref={inputRef}
          type="file"
          accept=".gpx,application/gpx+xml"
          multiple
          hidden
          onChange={(e) => {
            if (e.target.files) void state.importFiles(e.target.files);
            e.target.value = '';
          }}
        />
      </header>
      <p className="routes__hint">Drop .gpx files here.</p>
      {state.error && (
        <div className="routes__error" role="alert">
          <pre>{state.error}</pre>
          <button type="button" onClick={state.dismissError}>
            Dismiss
          </button>
        </div>
      )}
      {state.loading && <p className="routes__hint">Loading…</p>}
      <ul className="routes__list">
        {state.routes.map((route) => {
          const selected = route.id === state.selectedId;
          return (
            <li key={route.id} className={`route-item${selected ? ' route-item--selected' : ''}`}>
              <button
                type="button"
                className="route-item__main"
                disabled={locked && !selected}
                aria-pressed={selected}
                onClick={() => void state.select(route.id)}
              >
                <Preview points={route.preview} />
                <span className="route-item__text">
                  <strong>{route.name}</strong>
                  <small>
                    {formatKm(route.totalDistanceM)} km · {Math.round(route.elevationGainM)} m ↑ · {route.isLoop ? 'loop' : 'out & back'}
                  </small>
                </span>
              </button>
              <button
                type="button"
                className="route-item__delete"
                title="Delete route"
                aria-label={`Delete ${route.name}`}
                disabled={locked && selected}
                onClick={() => {
                  if (window.confirm(`Delete "${route.name}"? This cannot be undone.`)) void state.remove(route.id);
                }}
              >
                ×
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
