import type { Device } from '../core/devices/types';
import { Emitter, type Unsubscribe } from '../core/util/emitter';

export type DeviceSource = 'sim' | 'bluetooth';

export interface SlotSnapshot<T extends Device> {
  source: DeviceSource;
  device: T;
}

/**
 * Holds the active device for one role (trainer, heart rate) and swaps between the
 * simulator and a Bluetooth device. Listeners re-wire engine and watt lock on swaps.
 */
export class DeviceSlot<T extends Device> {
  private snapshot: SlotSnapshot<T>;
  private readonly changes = new Emitter<SlotSnapshot<T>>();

  constructor(
    private readonly factories: Record<DeviceSource, () => T>,
    initial: DeviceSource = 'sim',
  ) {
    this.snapshot = { source: initial, device: factories[initial]() };
  }

  subscribe = (listener: () => void): Unsubscribe => this.changes.on(listener);

  getSnapshot = (): SlotSnapshot<T> => this.snapshot;

  get device(): T {
    return this.snapshot.device;
  }

  /** Switches source. Switching to Bluetooth creates a fresh device (new chooser on connect). */
  use(source: DeviceSource): T {
    if (source === this.snapshot.source) return this.snapshot.device;
    const previous = this.snapshot.device;
    void previous.disconnect();
    if ('dispose' in previous && typeof previous.dispose === 'function') previous.dispose();
    this.snapshot = { source, device: this.factories[source]() };
    this.changes.emit(this.snapshot);
    return this.snapshot.device;
  }
}
