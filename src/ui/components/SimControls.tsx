import { useState } from 'react';
import type { SimController } from '../../core/devices/sim/simController';
import type { SimTrainer } from '../../core/devices/sim/simTrainer';
import type { ControllerButton } from '../../core/devices/types';

const BUTTONS: ControllerButton[] = ['plus', 'b', 'a', 'y', 'z'];

// Stable React keys per trainer instance, so the sliders reset when the trainer is swapped.
const instanceIds = new WeakMap<object, number>();
let nextInstanceId = 0;
export function simInstanceKey(object: object): string {
  let id = instanceIds.get(object);
  if (id === undefined) instanceIds.set(object, (id = nextInstanceId++));
  return String(id);
}

/** Simulated controller buttons, shown in the controller's popover. */
export function SimButtons({ controller }: { controller: SimController }) {
  return (
    <div className="sim-buttons">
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
  );
}

/**
 * Plays the rider on the simulated trainer, shown in the trainer's popover. While riding, the
 * trainer is in ERG (virtual shifting or watt lock), so power follows the target and cadence is
 * what you control.
 */
export function SimRider({ trainer }: { trainer: SimTrainer }) {
  const [riderPower, setRiderPower] = useState(trainer.riderPower);
  const [cadence, setCadence] = useState(trainer.cadence);
  return (
    <div className="sim-rider">
      <label>
        Rider power (outside a ride) <strong>{riderPower} W</strong>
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
    </div>
  );
}
