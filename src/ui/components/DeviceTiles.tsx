import { useEffect, useState, type ReactNode } from 'react';
import type { ButtonEvent, Controller, Device } from '../../core/devices/types';
import { useConnectionState } from '../hooks';

function DeviceTile({ label, device, children }: { label: string; device: Device; children?: ReactNode }) {
  const state = useConnectionState(device);
  const connected = state === 'connected';
  return (
    <section className={`tile tile--${state}`}>
      <header>
        <h3>{label}</h3>
        <span className="tile__state">{state}</span>
      </header>
      <p className="tile__name">{device.name}</p>
      {children}
      <button
        type="button"
        disabled={state === 'connecting'}
        onClick={() => void (connected ? device.disconnect() : device.connect())}
      >
        {connected ? 'Disconnect' : 'Connect'}
      </button>
    </section>
  );
}

function LastButton({ controller }: { controller: Controller }) {
  const [last, setLast] = useState<ButtonEvent | null>(null);
  useEffect(() => controller.onButton((event) => event.pressed && setLast(event)), [controller]);
  return <p className="tile__detail">Last button: {last ? last.button.toUpperCase() : '–'}</p>;
}

export function DeviceTiles({ trainer, heartRate, controller }: { trainer: Device; heartRate: Device; controller: Controller }) {
  return (
    <div className="tiles">
      <DeviceTile label="Trainer" device={trainer} />
      <DeviceTile label="Heart rate" device={heartRate} />
      <DeviceTile label="Controller" device={controller}>
        <LastButton controller={controller} />
      </DeviceTile>
    </div>
  );
}
