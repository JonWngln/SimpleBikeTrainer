import { useCallback, useSyncExternalStore } from 'react';
import type { ExploreRides } from '../../app/explore';
import { exploreConfig } from '../../config';
import type { ExploreRide, ExploreRideSnapshot } from '../../core/explore/exploreRide';
import { useStore } from '../hooks';

const EMPTY: ExploreRideSnapshot = { upcoming: null, trail: [], ahead: [] };

/** The current Explore ride's junction / track state, or an empty one. */
export function useExploreRide(rides: ExploreRides): { ride: ExploreRide | null; state: ExploreRideSnapshot } {
  const ride = useStore(rides);
  const subscribe = useCallback((onChange: () => void) => (ride ? ride.subscribe(onChange) : () => {}), [ride]);
  const state = useSyncExternalStore(subscribe, () => (ride ? ride.getSnapshot() : EMPTY));
  return { ride, state };
}

/**
 * Junction overlay (SPEC §7.1): shown before a junction, one arrow per way out, relative to the
 * current heading. The preselected default is taken unless the rider picks another one with
 * ←/→ or a click.
 */
export function JunctionOverlay({ rides, speedMps, riding }: { rides: ExploreRides; speedMps: number; riding: boolean }) {
  const { ride, state } = useExploreRide(rides);
  const upcoming = state.upcoming;
  const promptM = Math.max(exploreConfig.riding.junctionPromptMinM, speedMps * exploreConfig.riding.junctionPromptS);
  if (!ride || !riding || !upcoming || upcoming.distanceM > promptM) return null;
  const { junction, selected, distanceM } = upcoming;

  return (
    <section className="junction-overlay glass" aria-label="Junction ahead">
      <div className="junction-overlay__head">
        <span className="metric__label">Junction in {Math.max(0, Math.round(distanceM / 10) * 10)} m</span>
        <span className="junction-overlay__keys">← → to choose</span>
      </div>
      <div className="junction-overlay__options">
        {junction.options.map((option, i) => (
          <button
            key={`${option.steps.at(-1)!.edgeId}:${String(option.steps.at(-1)!.forward)}`}
            type="button"
            className={`junction-option${i === selected ? ' junction-option--selected' : ''}`}
            aria-pressed={i === selected}
            onClick={() => ride.choose(i)}
            title={option.name ?? 'Unnamed road'}
          >
            <svg viewBox="-12 -12 24 24" width="34" height="34" aria-hidden="true" style={{ transform: `rotate(${option.turnDeg}deg)` }}>
              <path d="M0 -10 L7 -1 L2.5 -1 L2.5 10 L-2.5 10 L-2.5 -1 L-7 -1 Z" />
            </svg>
            <span className="junction-option__name">{option.name ?? 'Unnamed road'}</span>
            {i === junction.defaultIndex && <span className="junction-option__default">default</span>}
          </button>
        ))}
      </div>
    </section>
  );
}
