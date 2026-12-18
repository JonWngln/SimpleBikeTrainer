import type { FreeRideMode, FreeRideModes } from '../../core/control/freeRideMode';
import type { TrainerControl } from '../../core/control/trainerControl';
import type { VirtualShifting } from '../../core/control/virtualShifting';
import type { WattLock } from '../../core/control/wattLock';
import type { RiderSettingsStore } from '../../core/settings/riderSettings';
import { useStore } from '../hooks';
import { GearSelector } from './GearSelector';

const LABELS: Record<FreeRideMode, string> = { wattLock: 'Watt lock', virtual: 'Virtual', manual: 'Manual' };
/** Display order of the switch (SPEC §4); button A cycles Virtual → Manual → Watt lock. */
const ORDER: readonly FreeRideMode[] = ['wattLock', 'virtual', 'manual'];

/**
 * On-screen resistance controls over the map (SPEC §4): a three-way switch Watt lock | Virtual |
 * Manual, then the ±5/±50 W buttons, the gear selector, or the simulated grade.
 */
export function FreeRideControls({
  freeRide,
  wattLock,
  shifting,
  trainerControl,
  settings,
}: {
  freeRide: FreeRideModes;
  wattLock: WattLock;
  shifting: VirtualShifting;
  trainerControl: TrainerControl;
  settings: RiderSettingsStore;
}) {
  const mode = useStore(freeRide);
  return (
    <div className={`free-ride free-ride--${mode}`}>
      <div className="free-ride__modes" role="group" aria-label="Free-ride mode">
        {ORDER.map((option) => (
          <button key={option} type="button" aria-pressed={mode === option} onClick={() => freeRide.select(option)}>
            {LABELS[option]}
          </button>
        ))}
      </div>
      {mode === 'wattLock' && <WattLockButtons wattLock={wattLock} />}
      {mode === 'virtual' && <GearSelector shifting={shifting} />}
      {mode === 'manual' && <ManualStatus trainerControl={trainerControl} settings={settings} />}
    </div>
  );
}

function WattLockButtons({ wattLock }: { wattLock: WattLock }) {
  const { targetW } = useStore(wattLock);
  return (
    <>
      <button type="button" onClick={() => wattLock.largeStep(-1)} aria-label="Minus 50 watts">
        −50
      </button>
      <button type="button" onClick={() => wattLock.step(-1)} aria-label="Minus 5 watts">
        −5
      </button>
      <span className="free-ride__value">{targetW} W</span>
      <button type="button" onClick={() => wattLock.step(1)} aria-label="Plus 5 watts">
        +5
      </button>
      <button type="button" onClick={() => wattLock.largeStep(1)} aria-label="Plus 50 watts">
        +50
      </button>
    </>
  );
}

/** Manual shifting: the rider shifts on the bike; show what the trainer simulates. */
function ManualStatus({ trainerControl, settings }: { trainerControl: TrainerControl; settings: RiderSettingsStore }) {
  const { mode, gradePct } = useStore(trainerControl);
  const { manualDifficultyPct } = useStore(settings);
  const grade = mode === 'manual' && gradePct !== null ? `${gradePct.toFixed(1)} %` : '–';
  return (
    <>
      <span className="free-ride__value" title="Grade sent to the trainer">
        Sim {grade}
      </span>
      <span className="free-ride__note">Difficulty {manualDifficultyPct} %</span>
    </>
  );
}
