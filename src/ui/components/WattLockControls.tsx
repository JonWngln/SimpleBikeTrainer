import type { VirtualShifting } from '../../core/control/virtualShifting';
import type { WattLock } from '../../core/control/wattLock';
import { useStore } from '../hooks';
import { GearSelector } from './GearSelector';

/**
 * On-screen resistance controls over the map: watt lock toggle with ±5/±50 W, or the gear
 * selector while virtual shifting.
 */
export function WattLockControls({ wattLock, shifting }: { wattLock: WattLock; shifting: VirtualShifting }) {
  const { enabled, targetW } = useStore(wattLock);
  return (
    <div className={`watt-lock${enabled ? ' watt-lock--on' : ''}`}>
      <button type="button" className={enabled ? 'primary' : undefined} onClick={() => wattLock.toggle()} aria-pressed={enabled}>
        Watt lock {enabled ? 'on' : 'off'}
      </button>
      {enabled ? (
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
      ) : (
        <GearSelector shifting={shifting} />
      )}
    </div>
  );
}
