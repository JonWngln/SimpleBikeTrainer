import type { VirtualShifting } from '../../core/control/virtualShifting';
import type { WattLock } from '../../core/control/wattLock';
import { useStore } from '../hooks';

/**
 * On-screen resistance controls over the map: watt lock toggle with ±5/±50 W, or gear
 * buttons while virtual shifting. The Click and keyboard get the same actions in milestone 5.
 */
export function WattLockControls({ wattLock, shifting }: { wattLock: WattLock; shifting: VirtualShifting }) {
  const { enabled, targetW } = useStore(wattLock);
  const gear = useStore(shifting);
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
        <>
          <button type="button" onClick={() => shifting.shiftMany(-1)} aria-label="Shift several gears easier">
            «
          </button>
          <button type="button" onClick={() => shifting.shift(-1)} aria-label="Shift easier">
            −
          </button>
          <span className="watt-lock__target" title={`Gear ${gear.gearIndex + 1} of ${gear.gearCount}`}>
            {gear.label}
          </span>
          <button type="button" onClick={() => shifting.shift(1)} aria-label="Shift harder">
            +
          </button>
          <button type="button" onClick={() => shifting.shiftMany(1)} aria-label="Shift several gears harder">
            »
          </button>
        </>
      )}
    </div>
  );
}
