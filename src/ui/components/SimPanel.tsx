import { useState } from "react";
import type { SimController } from "../../core/devices/sim/simController";
import type { SimTrainer } from "../../core/devices/sim/simTrainer";
import type { ControllerButton } from "../../core/devices/types";

const BUTTONS: ControllerButton[] = ["plus", "b", "a", "y", "z"];

// Stable React keys per trainer instance, so the sliders reset when the trainer is swapped.
const instanceIds = new WeakMap<object, number>();
let nextInstanceId = 0;
function instanceKey(object: object): string {
  let id = instanceIds.get(object);
  if (id === undefined) instanceIds.set(object, (id = nextInstanceId++));
  return String(id);
}

/**
 * Dev panel to play the rider: power and cadence of the simulated trainer, and the
 * simulated controller's buttons. While riding, the trainer is in ERG (virtual shifting or
 * watt lock), so power follows the target and cadence is what you control.
 */
export function SimPanel({
  trainer,
  controller,
}: {
  trainer: SimTrainer | null;
  controller: SimController | null;
}) {
  return (
    <aside className="sim-panel">
      <h2>Simulator</h2>
      {trainer ? (
        <SimRider key={instanceKey(trainer)} trainer={trainer} />
      ) : (
        <p className="tile__detail">Trainer is on Bluetooth.</p>
      )}
      {controller ? (
        <SimButtons controller={controller} />
      ) : (
        <p className="tile__detail">Controller is on Bluetooth.</p>
      )}
    </aside>
  );
}

function SimButtons({ controller }: { controller: SimController }) {
  return (
    <div className="sim-panel__buttons">
      {BUTTONS.map((button) => (
        <button
          key={button}
          type="button"
          onPointerDown={() => controller.press(button)}
          onPointerUp={() => controller.release(button)}
          onPointerLeave={(e) => e.buttons > 0 && controller.release(button)}
        >
          {button === "plus" ? "+" : button.toUpperCase()}
        </button>
      ))}
    </div>
  );
}

function SimRider({ trainer }: { trainer: SimTrainer }) {
  const [riderPower, setRiderPower] = useState(trainer.riderPower);
  const [cadence, setCadence] = useState(trainer.cadence);
  return (
    <>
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
    </>
  );
}
