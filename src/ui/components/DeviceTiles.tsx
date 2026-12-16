import { useEffect, useState, type ReactNode } from 'react';
import type { DeviceSlot } from '../../app/deviceSlot';
import { isWebBluetoothAvailable } from '../../core/ble/webBluetooth';
import type { ButtonEvent, Controller, Device } from '../../core/devices/types';
import { useConnectionState, useDeviceError, useSlot } from '../hooks';

const STATE_LABEL = { disconnected: 'disconnected', connecting: 'connecting…', connected: 'connected' } as const;

function DeviceTile({
  label,
  device,
  sourcePicker,
  children,
}: {
  label: string;
  device: Device;
  sourcePicker?: ReactNode;
  children?: ReactNode;
}) {
  const state = useConnectionState(device);
  const error = useDeviceError(device);
  return (
    <section className={`tile tile--${state}`}>
      <header>
        <h3>{label}</h3>
        <span className="tile__state">{STATE_LABEL[state]}</span>
      </header>
      {sourcePicker}
      <p className="tile__name">{device.name}</p>
      {error && <p className="tile__error">{error}</p>}
      {children}
      <button
        type="button"
        onClick={() => void (state === 'disconnected' ? device.connect() : device.disconnect())}
      >
        {state === 'disconnected' ? 'Connect' : state === 'connecting' ? 'Cancel' : 'Disconnect'}
      </button>
    </section>
  );
}

/** Simulator / Bluetooth switch. Choosing Bluetooth opens the browser's device chooser right away. */
function SourcePicker<T extends Device>({ slot, locked }: { slot: DeviceSlot<T>; locked: boolean }) {
  const { source } = useSlot(slot);
  const bluetooth = isWebBluetoothAvailable();
  return (
    <div className="source-picker" role="group" aria-label="Device source">
      <button type="button" aria-pressed={source === 'sim'} disabled={locked} onClick={() => slot.use('sim')}>
        Simulator
      </button>
      <button
        type="button"
        aria-pressed={source === 'bluetooth'}
        disabled={locked || !bluetooth}
        title={bluetooth ? undefined : 'Web Bluetooth needs Chrome or Edge'}
        onClick={() => void slot.use('bluetooth').connect()}
      >
        Bluetooth
      </button>
    </div>
  );
}

function LastButton({ controller }: { controller: Controller }) {
  const [last, setLast] = useState<ButtonEvent | null>(null);
  useEffect(() => controller.onButton((event) => event.pressed && setLast(event)), [controller]);
  return <p className="tile__detail">Last button: {last ? last.button.toUpperCase() : '–'}</p>;
}

function SlotTile<T extends Device>({
  label,
  slot,
  locked,
  children,
}: {
  label: string;
  slot: DeviceSlot<T>;
  locked: boolean;
  children?: (device: T) => ReactNode;
}) {
  const { device } = useSlot(slot);
  return (
    <DeviceTile label={label} device={device} sourcePicker={<SourcePicker slot={slot} locked={locked} />}>
      {children?.(device)}
    </DeviceTile>
  );
}

export function DeviceTiles<TT extends Device, TH extends Device>({
  trainerSlot,
  heartRateSlot,
  controllerSlot,
  locked,
}: {
  trainerSlot: DeviceSlot<TT>;
  heartRateSlot: DeviceSlot<TH>;
  controllerSlot: DeviceSlot<Controller>;
  /** While riding, the trainer can't be swapped (a brief reconnect is handled automatically). */
  locked: boolean;
}) {
  return (
    <div className="tiles">
      <SlotTile label="Trainer" slot={trainerSlot} locked={locked} />
      <SlotTile label="Heart rate" slot={heartRateSlot} locked={false} />
      <SlotTile label="Controller" slot={controllerSlot} locked={false}>
        {(controller) => (
          <>
            <LastButton controller={controller} />
            <p className="tile__detail">Keys: ↑/↓ = + / B · W = watt lock · Space = pause</p>
          </>
        )}
      </SlotTile>
    </div>
  );
}
