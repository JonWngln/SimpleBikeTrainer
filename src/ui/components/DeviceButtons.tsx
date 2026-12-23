import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { DeviceSlot } from '../../app/deviceSlot';
import { isWebBluetoothAvailable } from '../../core/ble/webBluetooth';
import { SimController } from '../../core/devices/sim/simController';
import { SimTrainer } from '../../core/devices/sim/simTrainer';
import type { ButtonEvent, ConnectionState, Controller, Device } from '../../core/devices/types';
import { useConnectionState, useDeviceError, useReconnect, useSlot } from '../hooks';
import { Icon, type IconName } from './Icon';
import { SimButtons, SimRider, simInstanceKey } from './SimControls';

const STATE_LABEL = { disconnected: 'Disconnected', connecting: 'Connecting…', connected: 'Connected' } as const;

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

/**
 * Both Click pods show up as "Zwift Click" in the chooser, but only the left one works as the
 * connection (SPEC §5.3). Waking only the left pod makes it the only entry.
 */
function ClickPairingSteps() {
  return (
    <div className="pairing-steps">
      <p className="device-pop__detail">How to connect:</p>
      <ol>
        <li>Wake up only the left pod (press one of its buttons).</li>
        <li>Click Connect and choose “Zwift Click”.</li>
        <li>Once connected, wake up the right pod and use its buttons.</li>
      </ol>
    </div>
  );
}

function LastButton({ controller }: { controller: Controller }) {
  const [last, setLast] = useState<ButtonEvent | null>(null);
  useEffect(() => controller.onButton((event) => event.pressed && setLast(event)), [controller]);
  return <p className="device-pop__detail">Last button: {last ? last.button.toUpperCase() : '–'}</p>;
}

/**
 * One device in the top bar: a circle whose ring shows the connection state. Clicking it opens
 * a popover with the source, name, errors, connect button and (for simulators) the sim controls.
 */
function DeviceButton<T extends Device>({
  label,
  icon,
  slot,
  locked,
  simulators,
  open,
  onToggle,
  children,
}: {
  label: string;
  icon: IconName;
  slot: DeviceSlot<T>;
  locked: boolean;
  /** Debug mode: offer the simulator next to Bluetooth (SPEC §2.3). */
  simulators: boolean;
  open: boolean;
  onToggle: () => void;
  children?: (device: T, state: ConnectionState) => ReactNode;
}) {
  const { device } = useSlot(slot);
  const state = useConnectionState(device);
  const error = useDeviceError(device);
  const { reconnecting, reselect } = useReconnect(device);
  const stateLabel = reconnecting ? 'Reconnecting…' : STATE_LABEL[state];
  return (
    <div className="device">
      <button
        type="button"
        className={`device__circle device__circle--${state}${error ? ' device__circle--error' : ''}`}
        aria-label={`${label}: ${stateLabel}`}
        aria-expanded={open}
        title={`${label}: ${stateLabel}`}
        onClick={onToggle}
      >
        <Icon name={icon} />
      </button>
      {reselect && (
        <button type="button" className="device__reconnect" aria-label={`Reconnect ${label.toLowerCase()}`} title={`${label}: choose the device again`} onClick={reselect}>
          Reconnect
        </button>
      )}
      {open && (
        <div className="device-pop" role="dialog" aria-label={label}>
          <header>
            <h3>{label}</h3>
            <span className={`device-pop__state device-pop__state--${state}`}>{stateLabel}</span>
          </header>
          {simulators && <SourcePicker slot={slot} locked={locked} />}
          <p className="device-pop__detail">{device.name}</p>
          {error && <p className="tile__error">{error}</p>}
          {reselect && reconnecting && (
            <p className="device-pop__detail">If it does not come back by itself, click Reconnect and choose the device again.</p>
          )}
          {children?.(device, state)}
          <button type="button" onClick={() => void (state === 'disconnected' ? device.connect() : device.disconnect())}>
            {state === 'disconnected' ? 'Connect' : state === 'connecting' ? 'Cancel' : 'Disconnect'}
          </button>
        </div>
      )}
    </div>
  );
}

type Role = 'trainer' | 'heartRate' | 'controller';

/** The three device circles of the top bar; at most one popover is open at a time. */
export function DeviceButtons<TT extends Device, TH extends Device>({
  trainerSlot,
  heartRateSlot,
  controllerSlot,
  locked,
  simulators,
}: {
  trainerSlot: DeviceSlot<TT>;
  heartRateSlot: DeviceSlot<TH>;
  controllerSlot: DeviceSlot<Controller>;
  /** While riding, the trainer can't be swapped (a brief reconnect is handled automatically). */
  locked: boolean;
  simulators: boolean;
}) {
  const [open, setOpen] = useState<Role | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open === null) return;
    const onPointer = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(null);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(null);
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const toggle = (role: Role) => () => setOpen((current) => (current === role ? null : role));

  return (
    <div className="devices" ref={ref}>
      <DeviceButton label="Trainer" icon="bike" slot={trainerSlot} locked={locked} simulators={simulators} open={open === 'trainer'} onToggle={toggle('trainer')}>
        {(trainer) => trainer instanceof SimTrainer && <SimRider key={simInstanceKey(trainer)} trainer={trainer} />}
      </DeviceButton>
      <DeviceButton label="Heart rate" icon="heart" slot={heartRateSlot} locked={false} simulators={simulators} open={open === 'heartRate'} onToggle={toggle('heartRate')} />
      <DeviceButton
        label="Controller"
        icon="controller"
        slot={controllerSlot}
        locked={false}
        simulators={simulators}
        open={open === 'controller'}
        onToggle={toggle('controller')}
      >
        {(controller, state) => (
          <>
            {controller instanceof SimController && <SimButtons controller={controller} />}
            {!(controller instanceof SimController) && state !== 'connected' && <ClickPairingSteps />}
            <LastButton controller={controller} />
            <p className="device-pop__detail">Keys: ↑/↓ = + / B · W = watt lock · Space = pause</p>
          </>
        )}
      </DeviceButton>
    </div>
  );
}
