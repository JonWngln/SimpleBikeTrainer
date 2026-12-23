import { useCallback, useSyncExternalStore } from 'react';
import type { DeviceSlot, SlotSnapshot } from '../app/deviceSlot';
import type { ConnectionState, Device } from '../core/devices/types';
import type { RideEngine, RideSnapshot } from '../core/engine/rideEngine';
import type { Unsubscribe } from '../core/util/emitter';

interface Store<T> {
  subscribe(listener: () => void): Unsubscribe;
  getSnapshot(): T;
}

/** Any framework-free store with subscribe/getSnapshot. */
export function useStore<T>(store: Store<T>): T {
  return useSyncExternalStore(store.subscribe, store.getSnapshot);
}

export function useRide(engine: RideEngine): RideSnapshot {
  return useSyncExternalStore(engine.subscribe, engine.getSnapshot);
}

export function useSlot<T extends Device>(slot: DeviceSlot<T>): SlotSnapshot<T> {
  return useSyncExternalStore(slot.subscribe, slot.getSnapshot);
}

export function useConnectionState(device: Device): ConnectionState {
  const subscribe = useCallback((onChange: () => void) => device.onStateChange(onChange), [device]);
  return useSyncExternalStore(subscribe, () => device.state);
}

interface ErrorSource {
  lastError: string | null;
  onError(listener: (message: string | null) => void): Unsubscribe;
}

function hasErrors(device: Device): device is Device & ErrorSource {
  return 'onError' in device && typeof (device as Partial<ErrorSource>).onError === 'function';
}

interface Reselectable extends ErrorSource {
  readonly reconnecting: boolean;
  readonly needsReselect: boolean;
  reselect(): Promise<void>;
}

function canReselect(device: Device): device is Device & Reselectable {
  return 'reselect' in device && hasErrors(device);
}

/** Restoring a lost link; `reselect` is set when the user should choose the device again. Never for simulators. */
export function useReconnect(device: Device): { reconnecting: boolean; reselect: (() => void) | null } {
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (!canReselect(device)) return () => {};
      const offState = device.onStateChange(onChange);
      const offError = device.onError(onChange);
      return () => {
        offState();
        offError();
      };
    },
    [device],
  );
  const reconnecting = useSyncExternalStore(subscribe, () => canReselect(device) && device.reconnecting);
  const needed = useSyncExternalStore(subscribe, () => canReselect(device) && device.needsReselect);
  return { reconnecting, reselect: needed && canReselect(device) ? () => void device.reselect() : null };
}

/** Last error of a Bluetooth device; always null for simulated devices. */
export function useDeviceError(device: Device): string | null {
  const subscribe = useCallback((onChange: () => void) => (hasErrors(device) ? device.onError(onChange) : () => {}), [device]);
  return useSyncExternalStore(subscribe, () => (hasErrors(device) ? device.lastError : null));
}
