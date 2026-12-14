import type { WattLock } from '../../core/control/wattLock';
import { useWattLock } from '../hooks';

/** On-screen watt lock controls (the Click and keyboard get the same actions in milestone 5). */
export function WattLockControls({ wattLock }: { wattLock: WattLock }) {
  const { enabled, targetW } = useWattLock(wattLock);
  return (
    <div className={`watt-lock${enabled ? ' watt-lock--on' : ''}`}>
      <button type="button" className={enabled ? 'primary' : undefined} onClick={() => wattLock.toggle()} aria-pressed={enabled}>
        Watt lock {enabled ? 'on' : 'off'}
      </button>
      {enabled && (
        <>
          <button type="button" onClick={() => wattLock.largeStep(-1)} aria-label="Minus 50 watts">
            −50
          </button>
          <button type="button" onClick={() => wattLock.step(-1)} aria-label="Minus 5 watts">
            −5
          </button>
          <span className="watt-lock__target">{targetW} W</span>
          <button type="button" onClick={() => wattLock.step(1)} aria-label="Plus 5 watts">
            +5
          </button>
          <button type="button" onClick={() => wattLock.largeStep(1)} aria-label="Plus 50 watts">
            +50
          </button>
        </>
      )}
    </div>
  );
}
