import { useCallback, useSyncExternalStore } from 'react';
import type { ConnectionState, Device } from '../core/devices/types';
import type { RideEngine, RideSnapshot } from '../core/engine/rideEngine';

export function useRide(engine: RideEngine): RideSnapshot {
  return useSyncExternalStore(engine.subscribe, engine.getSnapshot);
}

export function useConnectionState(device: Device): ConnectionState {
  const subscribe = useCallback((onChange: () => void) => device.onStateChange(onChange), [device]);
  return useSyncExternalStore(subscribe, () => device.state);
}
