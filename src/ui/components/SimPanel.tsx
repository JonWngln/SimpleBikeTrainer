import { useState } from 'react';
import type { SimController } from '../../core/devices/sim/simController';
import type { SimTrainer } from '../../core/devices/sim/simTrainer';
import type { ControllerButton } from '../../core/devices/types';

const BUTTONS: ControllerButton[] = ['plus', 'b', 'a', 'y', 'z'];

/** Dev panel to play the rider: power, cadence, ERG target and controller buttons. */
export function SimPanel({ trainer, controller }: { trainer: SimTrainer; controller: SimController }) {
  const [riderPower, setRiderPower] = useState(trainer.riderPower);
  const [cadence, setCadence] = useState(trainer.cadence);
  const [ergInput, setErgInput] = useState('200');
  const [ergTarget, setErgTarget] = useState(trainer.ergTarget);

  const applyErg = (watts: number | null) => {
    void trainer.setErgTarget(watts);
    setErgTarget(watts);
  };

  return (
    <aside className="sim-panel">
      <h2>Simulator</h2>
      <label>
        Rider power <strong>{riderPower} W</strong>
        <input
          type="range"
          min={0}
          max={600}
          step={5}
          value={riderPower}
          onChange={(e) => {
            const value = Number(e.target.value);
            setRiderPower(value);
            trainer.setRiderPower(value);
          }}
        />
      </label>
      <label>
        Cadence <strong>{cadence} rpm</strong>
        <input
          type="range"
          min={0}
          max={130}
          step={1}
          value={cadence}
          onChange={(e) => {
            const value = Number(e.target.value);
            setCadence(value);
            trainer.setCadence(value);
          }}
        />
      </label>
      <div className="sim-panel__erg">
        <span>ERG target: {ergTarget === null ? 'off' : `${ergTarget} W`}</span>
        <input type="number" min={0} max={1500} value={ergInput} onChange={(e) => setErgInput(e.target.value)} />
        <button type="button" onClick={() => applyErg(Number(ergInput))}>
          Set
        </button>
        <button type="button" onClick={() => applyErg(null)} disabled={ergTarget === null}>
          Release
        </button>
      </div>
      <div className="sim-panel__buttons">
        {BUTTONS.map((button) => (
          <button
            key={button}
            type="button"
            onPointerDown={() => controller.press(button)}
            onPointerUp={() => controller.release(button)}
            onPointerLeave={(e) => e.buttons > 0 && controller.release(button)}
          >
            {button === 'plus' ? '+' : button.toUpperCase()}
          </button>
        ))}
      </div>
    </aside>
  );
}
