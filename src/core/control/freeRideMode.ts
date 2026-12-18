import type { ShiftingMode } from '../settings/riderSettings';
import type { Unsubscribe } from '../util/emitter';
import type { WattLock } from './wattLock';

/** The three free-ride modes of the bottom overlay and button A (SPEC §3.1). */
export type FreeRideMode = ShiftingMode | 'wattLock';

export const FREE_RIDE_MODES: readonly FreeRideMode[] = ['virtual', 'manual', 'wattLock'];

export interface ShiftingModeSetting {
  subscribe(listener: () => void): Unsubscribe;
  get(): ShiftingMode;
  set(mode: ShiftingMode): void;
}

/**
 * Combines the watt lock (per ride) and the remembered shifting mode (rider setting) into one
 * free-ride mode. Button A cycles Virtual → Manual → Watt lock → Virtual.
 */
export class FreeRideModes {
  constructor(
    private readonly wattLock: Pick<WattLock, 'enable' | 'disable' | 'getSnapshot' | 'subscribe'>,
    private readonly shiftingMode: ShiftingModeSetting,
  ) {}

  subscribe = (listener: () => void): Unsubscribe => {
    const unsubscribes = [this.wattLock.subscribe(listener), this.shiftingMode.subscribe(listener)];
    return () => unsubscribes.forEach((unsubscribe) => unsubscribe());
  };

  getSnapshot = (): FreeRideMode => (this.wattLock.getSnapshot().enabled ? 'wattLock' : this.shiftingMode.get());

  /** Switches to `mode`; the watt lock takes over the current power. */
  select(mode: FreeRideMode): void {
    if (mode === this.getSnapshot()) return;
    if (mode === 'wattLock') {
      this.wattLock.enable();
      return;
    }
    this.shiftingMode.set(mode);
    this.wattLock.disable();
  }

  cycle(): void {
    const current = FREE_RIDE_MODES.indexOf(this.getSnapshot());
    this.select(FREE_RIDE_MODES[(current + 1) % FREE_RIDE_MODES.length]!);
  }
}
